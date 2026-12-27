import { expect, test, type Locator, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Render the actual inbox, composer and calling settings. The Android storage,
// network and delivery boundaries are mocked; this suite never contacts Meta.
const line = '00000000-0000-4000-8000-000000000001';
const customer = '15555550199';
const contactId = '00000000-0000-4000-8000-000000000002';
const contact = {
  id: contactId,
  wa_id: customer,
  name: 'Example customer',
  opted_out: false,
  unread: false,
  last_message_at: '2026-12-20T02:00:00Z',
  last_message:
    '[[WA_MEDIA:fixture-document:document]]\nConstruction brochure.pdf',
  last_direction: 'outbound',
  last_status: 'read',
};
const documentMessage = {
  id: '00000000-0000-4000-8000-000000000003',
  provider_id: 'fixture-provider',
  direction: 'outbound',
  type: 'document',
  body: '[[WA_MEDIA:fixture-document:document]]\nConstruction brochure.pdf',
  status: 'read',
  error_code: '',
  occurred_at: '2026-12-20T02:00:00Z',
};
type QueueRow = {
  replyToId?: string;
  id: string;
  provider_id: string;
  direction: string;
  type: string;
  body: string;
  status: string;
  error_code: string;
  occurred_at: string;
};
type Fixture = {
  offline: boolean;
  failedThread: boolean;
  subscribed: boolean;
  registrationPending: boolean;
  loseAck: boolean;
  actions: string[];
  queue: QueueRow[];
  messages: QueueRow[];
  threadReads: number;
  sentPosts: number;
  composers: {
    version: number;
    selected: string;
    rows: Array<Record<string, unknown> & { number: string }>;
  };
};
type FixtureWindow = Window & {
  phoneFixture: Fixture;
  __businessNetwork: (online: boolean) => void;
};
let javascript = '';
const css = [
  'apps/business-app/src/app/dashboard/whatsapp/whatsapp-inbox.css',
  'apps/business-app/src/app/dashboard/whatsapp/call-view.css',
]
  .map((path) => readFileSync(resolve(path), 'utf8'))
  .join('\n');

test.beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `import React from 'react';
import { createRoot } from 'react-dom/client';
import { WhatsAppHub } from './apps/business-app/src/app/dashboard/whatsapp/hub';
createRoot(document.getElementById('root')).render(<WhatsAppHub cacheScope="fixture-account" connections={[{id:${JSON.stringify(line)},name:'Example Homes',phone:'+1 555 555 0100',status:'connected'}]} canManage={true}/>);`,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    alias: { '@': resolve('apps/business-app/src') },
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'isolated-whatsapp-host',
        setup(plugin) {
          plugin.onResolve({ filter: /^next\/link$/ }, () => ({
            path: 'link',
            namespace: 'offline-fixture',
          }));
          plugin.onResolve(
            { filter: /(?:^@\/lib\/realtime-refresh$|\/realtime-refresh$)/ },
            () => ({ path: 'realtime', namespace: 'offline-fixture' }),
          );
          plugin.onResolve(
            { filter: /^\.\/lead-brochure-automation$/ },
            () => ({ path: 'lead-form', namespace: 'offline-fixture' }),
          );
          plugin.onLoad(
            { filter: /.*/, namespace: 'offline-fixture' },
            ({ path }) => ({
              contents:
                path === 'link'
                  ? `import React from 'react'; export default function Link(props) { return <a {...props}/>; }`
                  : path === 'realtime'
                    ? `export function useRealtimeRefresh() {}`
                    : `export function LeadBrochureAutomationPanel() { return null; }`,
              loader: 'tsx',
              resolveDir: process.cwd(),
            }),
          );
        },
      },
    ],
  });
  javascript = result.outputFiles[0]!.text;
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

async function setup(
  page: Page,
  options: {
    offline?: boolean;
    subscribed?: boolean;
    query?: string;
    hiddenFromInbox?: boolean;
    savedThread?: boolean;
  } = {},
) {
  const data = {
    line,
    savedThread: options.savedThread,
    offline: options.offline ?? false,
    subscribed: options.subscribed ?? true,
    contact,
    documentMessage,
    inboxRow: options.hiddenFromInbox
      ? {
          ...contact,
          id: '00000000-0000-4000-8000-000000000004',
          wa_id: '15555550188',
          name: 'Another customer',
        }
      : contact,
  };
  await page.addInitScript({
    content: `(() => {
    const seed = ${JSON.stringify(data)};
    const f = window.phoneFixture = {
      offline:seed.offline, failedThread:false, subscribed:seed.subscribed,
      registrationPending:false, loseAck:false, actions:[], queue:[], messages:[seed.documentMessage],
      threadReads:0, sentPosts:0, composers:{version:0,selected:'',rows:[]}
    };
    const reply = (bridge, request, result) => queueMicrotask(() => bridge.onmessage?.(
      new MessageEvent('message', {data:JSON.stringify({id:request.id,...result})})
    ));
    window.BusinessRecordQueue = {postMessage(){},onmessage:null};
    window.BusinessPhoneQueue = {
      onmessage:null,
      postMessage(raw) {
        const request = JSON.parse(raw);
        if(request.action==='outbox') { reply(this,request,{rows:f.queue}); return; }
        if(request.action==='inbox') {
          const params = new URL(request.url).searchParams;
          const data = params.get('section')==='thread'
            ? {contact:seed.contact,rows:[...f.messages,...f.queue]}
            : {rows:[seed.inboxRow],total:1,unread:0};
          reply(this,request,{status:200,data}); return;
        }
        if(request.action==='document') { f.actions.push('document'); return; }
        const id=request.localId;
        f.queue.push({id,provider_id:'',type:'text',direction:'outbound',replyToId:request.payload.replyToId,body:request.payload.body,status:'queued',error_code:'',occurred_at:new Date().toISOString()});
        if(!f.loseAck) reply(this,request,{queued:true,localId:id});
        queueMicrotask(() => window.dispatchEvent(new Event('business-phone-data-updated')));
      }
    };
    window.BusinessOSAndroid = {
      onmessage:null,
      postMessage(raw) {
        const request=JSON.parse(raw);
        f.actions.push(request.action);
        if(request.action==='composer_read' || request.action==='composer_save') {
          if(request.scope!=='fixture-account'+seed.line) {reply(this,request,{error:'Wrong composer scope'});return;}
          if(request.action==='composer_read') {reply(this,request,{ok:true,state:f.composers});return;}
          if(request.version!==f.composers.version) {reply(this,request,{error:'Stale composer version'});return;}
          if('selected' in request) f.composers.selected=request.selected;
          if('number' in request) {
            f.composers.rows=f.composers.rows.filter(row=>row.number!==request.number);
            const draft=request.draft;
            if(draft.text || draft.quote || draft.attachment || draft.submission)
              f.composers.rows.push({...draft,number:request.number});
          }
          f.composers.version++;
          reply(this,request,{ok:true,version:f.composers.version});return;
        }
        if(request.action==='inbox_read' && request.thread===seed.contact.wa_id && seed.savedThread) {
          reply(this,request,{thread:{contact:seed.contact, rows:[{...seed.documentMessage,type:'text',body:'Saved before refresh'}]}});
          return;
        }
        if(request.action==='inbox_read') {reply(this,request,{preview:{rows:[seed.inboxRow],total:1,unread:0}});return;}
        if(request.action==='inbox_save') {reply(this,request,{});return;}
        if(request.action==='native_call_status') {reply(this,request,{phase:'idle',muted:false,speaker:false});return;}
        if(request.action==='notification_disable') {f.subscribed=false;f.registrationPending=false;}
        if(request.action==='notification_enable') {
          f.registrationPending=f.offline;
          f.subscribed=!f.offline;
        }
        if(!f.offline && f.registrationPending) {f.subscribed=true;f.registrationPending=false;}
        reply(this,request,{configured:true,nativeConfigured:true,subscribed:f.subscribed,registrationPending:f.registrationPending,retryable:f.registrationPending,
          notificationsAllowed:true,fullScreenAllowed:true,callChannelHighImportance:true,callChannelSoundEnabled:true,
          warning:'',notificationSettingsLabel:'Call notification settings'});
      }
    };
  })();
  ${readFileSync(resolve('apps/android-app/hybrid/src/main/assets/offline.js'), 'utf8')}
  window.__businessNetwork(!window.phoneFixture.offline);`,
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const f = await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture,
    );
    let body: Record<string, unknown> = {};
    if (url.pathname === '/api/whatsapp/inbox') {
      if (url.searchParams.get('section') === 'thread') {
        await page.evaluate(
          () => (window as unknown as FixtureWindow).phoneFixture.threadReads++,
        );
        if (f.failedThread) {
          await route.abort();
          return;
        }
        body = {
          contact,
          rows: [...f.messages, ...(f.offline ? f.queue : [])],
        };
      } else body = { rows: [data.inboxRow], total: 1, unread: 0 };
    } else if (url.pathname === '/api/whatsapp/messages') {
      await page.evaluate(
        () => (window as unknown as FixtureWindow).phoneFixture.sentPosts++,
      );
      if (f.offline) {
        await route.abort();
        return;
      }
      body = { sent: true };
    } else if (url.pathname === '/api/whatsapp/calling') {
      body = {
        calling: { status: 'ENABLED' },
        calls: [],
        rows: [],
        agents: [],
        templates: [],
        events: [],
        relayConfigured: true,
        iceServers: [],
      };
    } else if (url.pathname === '/api/whatsapp/calling/android-push') {
      // Native registration is authoritative; this request is deliberately unavailable offline.
      if (f.offline) {
        await route.abort();
        return;
      }
      body = { configured: true };
    } else if (url.pathname === '/api/whatsapp/templates')
      body = { templates: [] };
    else if (url.pathname === '/api/whatsapp/labels')
      body = { labels: [], assignments: {}, counts: {} };
    else if (url.pathname === '/api/whatsapp/quick-replies')
      body = { rows: [] };
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.route('**/dashboard/whatsapp*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial,sans-serif}*{box-sizing:border-box}button,input,textarea,select{font:inherit}button{cursor:pointer}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}.hidden{display:none}.flex{display:flex}.justify-end{justify-content:flex-end}${css}</style></head><body><div id="root"></div><script>${javascript}</script></body></html>`,
    }),
  );
  await page.goto(
    `https://offline.test/dashboard/whatsapp${options.query ?? ''}`,
  );
  await expect(page.locator('.wa-chat-row')).toHaveCount(1);
}

async function network(page: Page, offline: boolean) {
  await page.evaluate((value) => {
    const scope = window as unknown as FixtureWindow;
    scope.phoneFixture.offline = value;
    scope.__businessNetwork(!value);
    window.dispatchEvent(new Event(value ? 'offline' : 'online'));
  }, offline);
}

test('Chats stays in the same web layout with Android online and offline', async ({
  page,
}) => {
  await setup(page);
  await page
    .getByRole('navigation', { name: 'WhatsApp navigation' })
    .getByRole('button', { name: 'Chats', exact: true })
    .click();
  await expect(page.locator('.wa-conversation-panel')).toBeVisible();
  await expect(page.locator('.wa-chat-preview')).toContainText(
    'Document: Construction brochure.pdf',
  );
  await network(page, true);
  await page
    .getByRole('navigation', { name: 'WhatsApp navigation' })
    .getByRole('button', { name: 'Chats', exact: true })
    .click();
  expect(
    await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture.actions,
    ),
  ).not.toContain('open_chats');
  await expect(page.locator('body')).not.toContainText('[[WA_MEDIA:');
  await expect(page.locator('body')).not.toContainText(
    'Waiting for first sync',
  );
});

test('a saved base page opens a notification chat and renders its document offline', async ({
  page,
}) => {
  await setup(page, {
    offline: true,
    query: `?tab=chats&connectionId=${line}&waId=${customer}`,
  });
  await expect(page.locator('.wa-thread-header')).toContainText(
    'Example customer',
  );
  await expect(page.locator('.wa-doc-card')).toContainText(
    'Construction brochure.pdf',
  );
  await expect(page.locator('body')).not.toContainText('[[WA_MEDIA:');
  await page
    .getByRole('button', { name: 'Back to chats', exact: true })
    .click();
  await expect(page.locator('.wa-conversation-panel')).toBeVisible();
  await page.locator('.wa-chat-row').click();
  await expect(page.locator('.wa-doc-card')).toBeVisible();
  await page.screenshot({
    path: 'test-results/whatsapp-offline-thread.png',
    fullPage: true,
  });
});

test('offline text remains queued across chat reopening and reconnects without duplicate delivery', async ({
  page,
}) => {
  await setup(page, { offline: true });
  await page.locator('.wa-chat-row').click();
  await page.getByLabel('Write a WhatsApp reply').fill('Saved on the phone');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(
    page
      .locator('.wa-message-bubble')
      .filter({ hasText: 'Saved on the phone' }),
  ).toHaveCount(1);
  await expect(page.getByLabel('Waiting to send', { exact: true })).toHaveCount(
    1,
  );
  expect(
    await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture.sentPosts,
    ),
  ).toBe(0);
  const nav = page.getByRole('navigation', { name: 'WhatsApp navigation' });
  await nav.getByRole('button', { name: 'Settings', exact: true }).click();
  await nav.getByRole('button', { name: 'Chats', exact: true }).click();
  await expect(page.locator('.wa-thread-header')).toContainText(
    'Example customer',
  );
  await expect(page.getByLabel('Waiting to send', { exact: true })).toHaveCount(
    1,
  );
  await network(page, false);
  await expect(page.getByLabel('Waiting to send', { exact: true })).toHaveCount(
    1,
  );
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).phoneFixture;
    f.messages.push(
      ...f.queue.map((item) => ({
        ...item,
        id: `accepted-${item.id}`,
        status: 'sent',
      })),
    );
    f.queue = [];
    window.dispatchEvent(new Event('business-phone-data-updated'));
  });
  await expect(page.getByLabel('Waiting to send', { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page
      .locator('.wa-message-bubble')
      .filter({ hasText: 'Saved on the phone' }),
  ).toHaveCount(1);
  await expect(
    page
      .locator('.wa-message-bubble')
      .filter({ hasText: 'Saved on the phone' })
      .getByLabel('Sent', { exact: true }),
  ).toBeVisible();
});

test('a failed refresh preserves the current conversation and a later sync refreshes it', async ({
  page,
}) => {
  await setup(page);
  await page.locator('.wa-chat-row').click();
  await expect(page.locator('.wa-doc-card')).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as FixtureWindow).phoneFixture.failedThread = true;
    window.dispatchEvent(new Event('business-phone-data-updated'));
  });
  await network(page, true);
  await expect(page.locator('.wa-doc-card')).toBeVisible();
  await page
    .getByRole('button', { name: 'Back to chats', exact: true })
    .click();
  await page.locator('.wa-chat-row').click();
  await expect(page.locator('.wa-doc-card')).toBeVisible();
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).phoneFixture;
    f.failedThread = false;
    f.messages.push({
      id: 'new-message',
      provider_id: 'new',
      direction: 'inbound',
      type: 'text',
      body: 'Synced after reconnect',
      status: 'received',
      error_code: '',
      occurred_at: new Date().toISOString(),
    });
    window.dispatchEvent(new Event('business-phone-data-updated'));
  });
  await expect(
    page
      .locator('.wa-message-bubble')
      .filter({ hasText: 'Synced after reconnect' }),
  ).toBeVisible();
});

test('offline settings preserve confirmed alerts and defer a new registration until reconnect', async ({
  page,
}) => {
  await setup(page, { offline: true });
  await page
    .getByRole('navigation', { name: 'WhatsApp navigation' })
    .getByRole('button', { name: 'Settings', exact: true })
    .click();
  await expect(
    page.getByText('Enabled on this device', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Disable alerts', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Disable alerts', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Enable alerts', exact: true })
    .click();
  await expect(
    page.getByText('Connecting when online', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(
    'Android alerts were not enabled',
  );
  await network(page, false);
  await expect(
    page.getByText('Enabled on this device', { exact: true }),
  ).toBeVisible();
});

test('native chat events reject another business number and open permitted contacts', async ({
  page,
}) => {
  await setup(page, { offline: true });
  await page.evaluate(
    ({ connectionId, waId }) =>
      window.dispatchEvent(
        new CustomEvent('business-open-chat', {
          detail: { connectionId, waId },
        }),
      ),
    { connectionId: '00000000-0000-4000-8000-000000000099', waId: customer },
  );
  await expect(page.locator('.wa-thread-header')).toHaveCount(0);
  await page.evaluate(
    ({ connectionId, waId }) =>
      window.dispatchEvent(
        new CustomEvent('business-open-chat', {
          detail: { connectionId, waId },
        }),
      ),
    { connectionId: line, waId: customer },
  );
  await expect(page.locator('.wa-thread-header')).toContainText(
    'Example customer',
  );
  await expect(page.locator('.wa-doc-card')).toBeVisible();
});

test('an interrupted delivery stays unconfirmed across reconnect and is never retried by the UI', async ({
  page,
}) => {
  await setup(page, { offline: true });
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).phoneFixture;
    f.queue.push({
      id: 'uncertain-queue-id',
      provider_id: '',
      direction: 'outbound',
      type: 'text',
      body: 'Check this delivery',
      status: 'uncertain',
      error_code: 'DELIVERY_UNCONFIRMED',
      occurred_at: new Date().toISOString(),
    });
  });
  await page.locator('.wa-chat-row').click();
  const message = page
    .locator('.wa-message-bubble')
    .filter({ hasText: 'Check this delivery' });
  await expect(
    message.getByLabel('Delivery unconfirmed', { exact: true }),
  ).toBeVisible();
  await expect(message).toContainText('Check delivery before retrying');
  await expect(message).not.toContainText('Not sent');
  await network(page, false);
  await expect(
    message.getByLabel('Delivery unconfirmed', { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture.sentPosts,
    ),
  ).toBe(0);
  expect(
    await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture.queue.length,
    ),
  ).toBe(1);
});

test('a notification opens its authorized thread even when it is outside the first inbox page', async ({
  page,
}) => {
  await setup(page, {
    offline: true,
    hiddenFromInbox: true,
    query: `?tab=chats&connectionId=${line}&waId=${customer}`,
  });
  await expect(page.locator('.wa-chat-row')).toContainText('Another customer');
  await expect(page.locator('.wa-thread-header')).toContainText(
    'Example customer',
  );
  await expect(page.locator('.wa-doc-card')).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new Event('business-phone-data-updated')),
  );
  await expect(page.locator('.wa-thread-header')).toContainText(
    'Example customer',
  );
});

test('a lost queue acknowledgement keeps one durable message and never reports a confirmed failure', async ({
  page,
}) => {
  await page.clock.install();
  await setup(page, { offline: true });
  await page.evaluate(() => {
    (window as unknown as FixtureWindow).phoneFixture.loseAck = true;
  });
  await page.locator('.wa-chat-row').click();
  await page
    .getByLabel('Write a WhatsApp reply')
    .fill('Saved despite a lost reply');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  const message = page
    .locator('.wa-message-bubble')
    .filter({ hasText: 'Saved despite a lost reply' });
  await expect(message).toHaveCount(1);
  await expect(
    message.getByLabel('Waiting to send', { exact: true }),
  ).toBeVisible();
  await page.clock.fastForward(15001);
  await expect(message).toHaveCount(1);
  await expect(message).not.toContainText('Not sent');
  expect(
    await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture.queue.length,
    ),
  ).toBe(1);
  expect(
    await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture.sentPosts,
    ),
  ).toBe(0);
});

for (const offline of [true, false]) {
  test(
    'incoming rich replies and customer-controlled resend draft ' +
      (offline ? 'offline' : 'online'),
    async ({ page }) => {
      await setup(page, { offline });
      await page.evaluate(() => {
        const f = (window as unknown as FixtureWindow).phoneFixture;
        const base = f.messages[0]!;
        const add = (id: string, type: string, body: string) =>
          f.messages.push({
            ...base,
            id,
            type,
            body,
            direction: 'inbound',
            status: 'received',
          });
        add(
          'permission',
          'interactive',
          '[[WA_JSON:interactive]]\n{"interactive":{"call_permission_reply":{"response":"accept"}}}',
        );
        add(
          'form',
          'interactive',
          '[[WA_JSON:interactive]]\n{"interactive":{"nfm_reply":{"response_json":{"city":"Sample City","flow_token":"not-visible"}}}}',
        );
        add('literal', 'text', '[unsupported message]');
        add(
          'missing',
          'unsupported',
          '[[WA_JSON:unsupported]]\n{"unsupported":{"type":"unknown"},"errors":[{"code":"131051"}]}',
        );
      });
      await page.locator('.wa-chat-row').click();
      await expect(
        page.getByText('Call permission granted', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText('city — Sample City', { exact: true }),
      ).toBeVisible();
      await expect(page.locator('body')).not.toContainText('not-visible');
      await expect(
        page.getByText('[unsupported message]', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText('WhatsApp didn’t include this message'),
      ).toBeVisible();
      await expect(page.locator('.wa-unsupported-message')).not.toContainText(
        '131051',
      );
      const request = page.getByRole('button', { name: 'Ask to resend' });
      const composer = page.getByLabel('Write a WhatsApp reply');
      await request.click();
      await expect(composer).toHaveValue(/please resend/);
      await composer.fill('Unsaved staff note');
      await request.click();
      await expect(composer).toHaveValue('Unsaved staff note');
      expect(
        await page.evaluate(() => {
          const f = (window as unknown as FixtureWindow).phoneFixture;
          return f.sentPosts + f.queue.length;
        }),
      ).toBe(0);
    },
  );
}

for (const offline of [true, false]) {
  test(
    'chat keeps long replies and unavailable items inside a narrow screen ' +
      (offline ? 'offline' : 'online'),
    async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 760 });
      await setup(page, { offline });
      await page.evaluate(() => {
        const f = (window as unknown as FixtureWindow).phoneFixture;
        const base = f.messages[0]!;
        const incoming = (id: string, type: string, body: string) => ({
          ...base,
          id,
          type,
          body,
          direction: 'inbound',
          status: 'received',
        });
        f.messages = [
          incoming(
            'cached',
            'unsupported',
            '[[WA_JSON:unsupported]]\n{"type":"unsupported","errors":[{"code":"131051","title":"Message type unknown","details":"Message type is currently not supported."}],"unsupported":{"raw_type":"unknown"}}',
          ),
          incoming('refreshed', 'unsupported', '[unsupported message]'),
          incoming(
            'card',
            'future_v2',
            '[[WA_JSON:future_v2]]\n' +
              JSON.stringify({
                future_v2: { title: 'Long answer', answer: 'Q'.repeat(320) },
              }),
          ),
          incoming('text', 'text', 'Z'.repeat(320)),
          { ...base, id: 'sent', type: 'text', body: 'Hi' },
        ];
      });
      await page.locator('.wa-chat-row').click();
      const history = page.locator('.wa-message-history');
      await expect(history.locator('.wa-unsupported-message')).toHaveCount(2);
      await expect(
        history.getByRole('button', { name: 'Ask to resend' }),
      ).toHaveCount(2);
      await expect(
        history.locator('.wa-unsupported-message details, pre'),
      ).toHaveCount(0);
      await expect(history).not.toContainText(
        /131051|raw_type|WA_JSON|Message type unknown/,
      );
      await history.locator('.wa-rich-details summary').click();
      await expect(
        history.getByText('answer — ' + 'Q'.repeat(320)),
      ).toBeVisible();
      for (const width of [360, 320, 412]) {
        await page.setViewportSize({ width, height: 760 });
        expect(
          await history.evaluate((node) =>
            [
              node,
              ...node.querySelectorAll(
                // The outgoing bubble has a decorative 8px tail. Measure its
                // contents and the entire scroll area, including that tail.
                '.wa-message-in, .wa-message-out > *, .wa-unsupported-message, .wa-rich-details',
              ),
            ].every((item) => item.scrollWidth <= item.clientWidth + 1),
          ),
        ).toBe(true);
        await expect(history.getByText('Hi', { exact: true })).toBeVisible();
        expect(
          await history.locator('.wa-message-out').evaluate((bubble) => {
            const box = bubble.getBoundingClientRect();
            return (
              box.right <= window.innerWidth && box.left > window.innerWidth / 2
            );
          }),
        ).toBe(true);
      }
    },
  );
}

async function touchMessage(
  target: Locator,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  dx = 0,
  dy = 0,
  fingers = 1,
) {
  await target.evaluate(
    (el, input) => {
      const points = Array.from(
        { length: input.fingers },
        (_, i) =>
          new Touch({
            identifier: i + 1,
            target: el,
            clientX: 40 + input.dx + i * 20,
            clientY: 160 + input.dy,
          }),
      );
      el.dispatchEvent(
        new TouchEvent(input.type, {
          bubbles: true,
          touches:
            input.type === 'touchend' || input.type === 'touchcancel'
              ? []
              : points,
          changedTouches: points,
        }),
      );
    },
    { type, dx, dy, fingers },
  );
}

test('swiping a sent document tracks the finger, cancels safely and leaves taps usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await setup(page, { offline: true });
  await page.locator('.wa-chat-row').click();
  const bubble = page.locator('.wa-message-out');
  const link = bubble.locator('.wa-doc-card');
  const icon = bubble.locator('.wa-reply-action');
  const preview = page.locator('.wa-composer .wa-quote');
  await expect(link).toBeVisible();
  await expect(icon).toHaveCSS('opacity', '0');
  await expect(icon).toHaveCSS('pointer-events', 'none');
  await expect(bubble.locator('.wa-message-meta button')).toHaveCount(0);
  await link.evaluate((el) =>
    el.addEventListener('click', (event) => {
      event.preventDefault();
      el.setAttribute('data-opened', 'true');
    }),
  );
  const left = () => bubble.evaluate((el) => el.getBoundingClientRect().left);
  const start = await left();
  for (const [dx, dy] of [
    [25, 0],
    [-80, 0],
    [90, 110],
  ] as const) {
    await touchMessage(link, 'touchstart');
    await touchMessage(link, 'touchmove', dx, dy);
    await touchMessage(link, 'touchend', dx, dy);
    await expect(preview).toHaveCount(0);
  }
  for (const cancel of ['reverse', 'interrupt', 'pinch']) {
    await touchMessage(link, 'touchstart');
    await touchMessage(link, 'touchmove', 80);
    await expect(bubble).toHaveAttribute('data-reply-swipe', 'ready');
    if (cancel === 'reverse') await touchMessage(link, 'touchmove', 10);
    if (cancel === 'pinch') await touchMessage(link, 'touchstart', 80, 0, 2);
    await touchMessage(
      link,
      cancel === 'interrupt' ? 'touchcancel' : 'touchend',
      cancel === 'reverse' ? 10 : 80,
    );
    await expect(preview).toHaveCount(0);
    await expect(icon).toHaveCSS('opacity', '0');
  }
  await expect.poll(left).toBeCloseTo(start, 0);
  await touchMessage(link, 'touchstart');
  await touchMessage(link, 'touchmove', 32);
  expect(await left()).toBeCloseTo(start + 32, 0);
  await touchMessage(link, 'touchmove', 90);
  expect(await left()).toBeGreaterThan(start + 50);
  await expect(icon).toHaveCSS('opacity', '1');
  await expect(preview).toHaveCount(0);
  await touchMessage(link, 'touchend', 90);
  await link.dispatchEvent('click', { detail: 1 });
  await expect(link).not.toHaveAttribute('data-opened', 'true');
  await expect(preview).toContainText('You');
  await expect(page.getByLabel('Write a WhatsApp reply')).toBeFocused();
  await expect.poll(left).toBeCloseTo(start, 0);
  await expect(icon).toHaveCSS('opacity', '0');
  await touchMessage(link, 'touchstart');
  await touchMessage(link, 'touchend');
  await link.dispatchEvent('click', { detail: 1 });
  await expect(link).toHaveAttribute('data-opened', 'true');
  expect(
    await page.evaluate(
      () => (window as unknown as FixtureWindow).phoneFixture.queue,
    ),
  ).toHaveLength(0);
});

test('a photo swipe keeps the thread anchored when the reply preview and keyboard appear', async ({
  page,
}) => {
  await page.setViewportSize({ width: 384, height: 812 });
  await setup(page, { offline: true });
  await page.evaluate(() => {
    const f = (window as unknown as FixtureWindow).phoneFixture;
    const photo = {
      ...f.messages[0]!,
      direction: 'inbound',
      status: 'received',
      type: 'image',
      body: '[[WA_MEDIA:fixture-image:image]]\nDesign sample',
    };
    f.messages = Array.from({ length: 24 }, (_, i) => ({
      ...photo,
      id: photo.id.slice(0, -3) + String(100 + i),
      type: 'text',
      body: 'Work update ' + i,
    }));
    f.messages.push(photo);
  });
  await page.locator('.wa-chat-row').click();
  const history = page.locator('.wa-message-history');
  const photo = history.getByRole('img', { name: 'Design sample' });
  await expect(photo).toBeVisible();
  const gap = () =>
    history.evaluate(
      (box) => box.scrollHeight - box.scrollTop - box.clientHeight,
    );
  await history.evaluate((box) => {
    box.scrollTop = box.scrollHeight;
  });
  await touchMessage(photo, 'touchstart');
  await touchMessage(photo, 'touchmove', 95);
  await touchMessage(photo, 'touchend', 95);
  await expect(page.locator('.wa-composer .wa-quote')).toContainText(
    'Design sample',
  );
  await expect.poll(gap).toBeLessThan(3);
  await page.setViewportSize({ width: 384, height: 550 });
  await expect.poll(gap).toBeLessThan(3);
  await page.getByRole('button', { name: 'Cancel reply' }).click();
  await history.evaluate((box) => {
    box.scrollTop = 200;
  });
  const older = history.locator('.wa-message-in').nth(4);
  await touchMessage(older, 'touchstart');
  await touchMessage(older, 'touchmove', 85);
  await touchMessage(older, 'touchend', 85);
  await expect(page.locator('.wa-composer .wa-quote')).toContainText(
    'Work update 4',
  );
  await expect(older).toBeInViewport();
  expect(await gap()).toBeGreaterThan(200);
});

test('a mouse can reply on hover without a permanent action in the message', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page, { offline: false });
  await page.locator('.wa-chat-row').click();
  const bubble = page.locator('.wa-message-out');
  const reply = bubble.getByRole('button', { name: 'Reply to this message' });
  await expect(reply).toHaveCSS('opacity', '0');
  await bubble.hover();
  await expect(reply).toHaveCSS('opacity', '1');
  await reply.click();
  await expect(page.locator('.wa-composer .wa-quote')).toContainText('You');
});

for (const offline of [true, false]) {
  test(
    'reply to a business card by swipe or keyboard ' +
      (offline ? 'offline' : 'online'),
    async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 760 });
      await setup(page, { offline });
      const sent: Array<Record<string, unknown>> = [];
      page.on('request', (r) => {
        if (new URL(r.url()).pathname === '/api/whatsapp/messages')
          sent.push(r.postDataJSON());
      });
      await page.evaluate(() => {
        const f = (window as unknown as FixtureWindow).phoneFixture;
        f.messages[0] = {
          ...f.messages[0]!,
          direction: 'inbound',
          status: 'received',
          type: 'template',
          body:
            '[[WA_JSON:template]]\n' +
            JSON.stringify({
              template: {
                components: [
                  { type: 'BODY', text: 'A new candidate is available.' },
                  { type: 'FOOTER', text: 'Recruitment team' },
                  {
                    type: 'BUTTONS',
                    buttons: [
                      {
                        type: 'URL',
                        text: 'View Candidate',
                        url: 'https://example.org/profile',
                      },
                      {
                        type: 'URL',
                        text: 'View Resume',
                        url: 'https://example.org/resume',
                      },
                      {
                        type: 'PHONE_NUMBER',
                        text: 'Call Us',
                        phone_number: '+15555550123',
                      },
                      {
                        type: 'URL',
                        text: 'Bad link',
                        url: 'javascript:alert(1)',
                      },
                      {
                        type: 'URL',
                        text: 'Unfilled link',
                        url: 'https://example.org/{{1}}',
                      },
                    ],
                  },
                ],
              },
            }),
        };
      });
      await page.locator('.wa-chat-row').click();
      const card = page.locator('.wa-business-card');
      await expect(card.getByRole('link')).toHaveCount(3);
      await expect(
        card.getByRole('link', { name: 'View Resume' }),
      ).toHaveAttribute('href', 'https://example.org/resume');
      await expect(
        card.getByRole('link', { name: 'View Candidate' }),
      ).toHaveAttribute('href', 'https://example.org/profile');
      await expect(card.getByRole('link', { name: 'Call Us' })).toHaveAttribute(
        'href',
        'tel:+15555550123',
      );
      const composer = page.getByLabel('Write a WhatsApp reply');
      await composer.fill('Can we talk tomorrow?');
      await page
        .getByRole('button', { name: 'Reply to this message' })
        .press('Enter');
      const preview = page.locator('.wa-composer .wa-quote');
      await expect(preview).toContainText('A new candidate is available.');
      await expect(preview).toContainText('Example customer');
      await page.getByRole('button', { name: 'Cancel reply' }).click();
      await expect(preview).toHaveCount(0);
      await expect(composer).toHaveValue('Can we talk tomorrow?');
      await touchMessage(card, 'touchstart');
      await touchMessage(card, 'touchmove', 85);
      await expect(preview).toHaveCount(0);
      await touchMessage(card, 'touchend', 85);
      await expect(preview).toContainText('A new candidate is available.');
      await expect(preview).toContainText('Example customer');
      await expect(composer).toBeFocused();
      await expect(composer).toHaveValue('Can we talk tomorrow?');
      expect(sent).toHaveLength(0);
      await page
        .getByRole('button', { name: 'Send message', exact: true })
        .click();
      await expect(preview).toHaveCount(0);
      if (offline) {
        await expect(page.locator('.wa-message-out .wa-quote')).toContainText(
          'A new candidate',
        );
        const queue = await page.evaluate(
          () => (window as unknown as FixtureWindow).phoneFixture.queue,
        );
        expect(queue).toHaveLength(1);
        expect(queue[0]?.replyToId).toBe(documentMessage.id);
        expect(sent).toHaveLength(0);
      } else {
        await expect.poll(() => sent.length).toBe(1);
        expect(sent[0]).toMatchObject({
          replyToId: documentMessage.id,
          body: 'Can we talk tomorrow?',
        });
      }
    },
  );
}

test('saved phone messages appear while the live thread is pending and yield to the server', async ({
  page,
}) => {
  await setup(page, { savedThread: true });
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route('**/api/whatsapp/inbox?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('section') === 'thread')
      await gate;
    await route.fallback();
  });
  await page.locator('.wa-chat-row').click();
  try {
    await expect(
      page.getByText('Saved before refresh', { exact: true }),
    ).toBeVisible();
  } finally {
    unblock();
  }
  await expect(
    page.getByText('Saved before refresh', { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.wa-thread-header')).toContainText(
    'Example customer',
  );
});
