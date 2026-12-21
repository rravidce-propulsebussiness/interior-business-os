import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Exercise the actual stateful client with all network/media calls isolated.
// No account, Supabase project, notification or real call is used.
let javascript = '';
let alertsJavascript = '';
const style = readFileSync(
  resolve('apps/business-app/src/app/dashboard/whatsapp/call-view.css'),
  'utf8',
);
const row = {
  id: 'call-row',
  callId: 'mock-call',
  waId: '15555550199',
  customerName: 'Example customer',
  direction: 'USER_INITIATED',
  signaling: 'graph',
  status: 'missed',
  durationSeconds: 0,
  startedAt: '2026-12-19T17:12:50Z',
};

test.beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WhatsAppCalling } from './apps/business-app/src/app/dashboard/whatsapp/calling';
function Harness() {
 const [tab, setTab] = useState('calls');
 const [request, setRequest] = useState(0);
 const [inProgress, setInProgress] = useState(false);
 return <><nav><button onClick={() => {setTab('calls');setRequest(v=>v+1)}}>Call contact</button><button onClick={() => setTab('settings')}>Open settings tab</button><span data-testid="in-progress">{String(inProgress)}</span></nav><WhatsAppCalling connectionId="00000000-0000-4000-8000-000000000001" selectedWaId="15555550199" active={tab==='calls'} settingsActive={tab==='settings'} callRequest={request} canManage={true} onOpenSettings={() => setTab('settings')} onCallActivityChange={setInProgress}/></>;
}
createRoot(document.getElementById('root')).render(<Harness/>);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: { '@': resolve('apps/business-app/src') },
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  javascript = bundle.outputFiles[0]!.text;
  const alertsBundle = await build({
    stdin: {
      contents: `import React from 'react';
import { createRoot } from 'react-dom/client';
import { WhatsAppAlerts } from './apps/business-app/src/app/dashboard/whatsapp-alerts';
createRoot(document.getElementById('root')).render(<WhatsAppAlerts/>);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    alias: { '@': resolve('apps/business-app/src') },
    plugins: [
      {
        name: 'isolated-dashboard-path',
        setup(plugin) {
          plugin.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: 'navigation',
            namespace: 'calling-fixture',
          }));
          plugin.onLoad({ filter: /.*/, namespace: 'calling-fixture' }, () => ({
            contents: `export const usePathname = () => '/dashboard';`,
            loader: 'js',
          }));
        },
      },
    ],
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  alertsJavascript = alertsBundle.outputFiles[0]!.text;
});

type NotificationCapabilities = {
  fullScreenAllowed: boolean;
  callChannelHighImportance: boolean;
  notificationsAllowed: boolean;
  callChannelSoundEnabled: boolean;
  warning: string;
  notificationSettingsLabel: string;
};
type NativeFixture = {
  capabilities: NotificationCapabilities;
  actions: string[];
  registration: Record<string, unknown>;
  offline: boolean;
};
type NativeWindow = Window & {
  notificationFixture: NativeFixture;
};
const readyCapabilities: NotificationCapabilities = {
  fullScreenAllowed: true,
  callChannelHighImportance: true,
  notificationsAllowed: true,
  callChannelSoundEnabled: true,
  warning: '',
  notificationSettingsLabel: 'Call notification settings',
};
const fullScreenWarning =
  'Allow full-screen calls to see incoming calls on the lock screen.';
const fullScreenBlocked: NotificationCapabilities = {
  ...readyCapabilities,
  fullScreenAllowed: false,
  warning: fullScreenWarning,
  notificationSettingsLabel: 'Enable full-screen calls',
};
const channelWarning =
  'Turn on pop-up alerts for Incoming WhatsApp calls in Android settings.';
const channelQuiet: NotificationCapabilities = {
  ...readyCapabilities,
  callChannelHighImportance: false,
  warning: channelWarning,
};

async function mockAndroid(
  page: Page,
  capabilities: NotificationCapabilities,
  registration: Record<string, unknown> = {},
  offline = false,
) {
  await page.addInitScript(
    ({ initialCapabilities, initialRegistration, initialOffline }) => {
      const scope = window as unknown as Window & {
        notificationFixture: {
          capabilities: typeof initialCapabilities;
          actions: string[];
          registration: Record<string, unknown>;
          offline: boolean;
        };
        businessPhoneOffline(): boolean;
        BusinessOSAndroid: {
          postMessage(message: string): void;
          onmessage: ((event: MessageEvent<string>) => void) | null;
        };
      };
      scope.notificationFixture = {
        capabilities: initialCapabilities,
        actions: [],
        registration: initialRegistration,
        offline: initialOffline,
      };
      scope.businessPhoneOffline = () => scope.notificationFixture.offline;
      scope.BusinessOSAndroid = {
        onmessage: null,
        postMessage(message) {
          const request = JSON.parse(message) as { id: string; action: string };
          const fixture = scope.notificationFixture;
          fixture.actions.push(request.action);
          let result: Record<string, unknown>;
          if (request.action === 'notification_capabilities') {
            // Local-only capability refresh must not overwrite subscription state.
            result = { ...fixture.capabilities };
          } else if (
            [
              'notification_status',
              'notification_prepare',
              'notification_enable',
            ].includes(request.action)
          ) {
            result = {
              configured: true,
              subscribed: true,
              ...fixture.registration,
              ...fixture.capabilities,
            };
          } else if (request.action === 'notification_settings') {
            // Opening Android settings does not grant anything.
            result = { opened: true };
          } else if (request.action === 'native_call_status') {
            result = { phase: 'idle', muted: false, speaker: false };
          } else {
            result = {
              error: `Unexpected mock Android action: ${request.action}`,
            };
          }
          queueMicrotask(() =>
            scope.BusinessOSAndroid.onmessage?.(
              new MessageEvent('message', {
                data: JSON.stringify({ id: request.id, ...result }),
              }),
            ),
          );
        },
      };
    },
    {
      initialCapabilities: capabilities,
      initialRegistration: registration,
      initialOffline: offline,
    },
  );
}

async function nativeActionCount(page: Page, action: string) {
  return page.evaluate(
    (expected) =>
      (window as unknown as NativeWindow).notificationFixture.actions.filter(
        (actual) => actual === expected,
      ).length,
    action,
  );
}

async function returnFromNotificationSettings(
  page: Page,
  capabilities?: NotificationCapabilities,
) {
  const previousReads = await nativeActionCount(
    page,
    'notification_capabilities',
  );
  await page.evaluate((next) => {
    if (next)
      (window as unknown as NativeWindow).notificationFixture.capabilities =
        next;
    window.dispatchEvent(new Event('android-notification-settings-returned'));
  }, capabilities);
  await expect
    .poll(() => nativeActionCount(page, 'notification_capabilities'))
    .toBeGreaterThan(previousReads);
}

type MockState = {
  ready: boolean;
  prepares: number;
  connects: number;
  terminations: number;
  permissionReads: number;
  accepts: number;
  incoming: boolean;
  claimGate?: Promise<void>;
  prepareGate?: Promise<void>;
};

async function open(
  page: Page,
  initialReady = true,
  gate?: Promise<void>,
  incoming = false,
  claimGate?: Promise<void>,
  nativeCapabilities?: NotificationCapabilities,
) {
  const state: MockState = {
    ready: initialReady,
    prepares: 0,
    connects: 0,
    terminations: 0,
    permissionReads: 0,
    accepts: 0,
    incoming,
    ...(claimGate ? { claimGate } : {}),
    ...(gate ? { prepareGate: gate } : {}),
  };
  if (nativeCapabilities) await mockAndroid(page, nativeCapabilities);
  await page.addInitScript(() => {
    const scope = window as unknown as {
      mediaRequests: number;
      RTCPeerConnection: unknown;
    };
    scope.mediaRequests = 0;
    const track = { enabled: true, stop() {} };
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          scope.mediaRequests++;
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        },
      },
    });
    scope.RTCPeerConnection = class {
      iceGatheringState = 'complete';
      connectionState = 'new';
      localDescription = {
        type: 'offer',
        sdp: 'v=0\na=candidate:1 1 udp 1 127.0.0.1 9000 typ relay raddr 0.0.0.0 rport 0\n',
      };
      addTrack() {}
      async createOffer() {
        return this.localDescription;
      }
      async createAnswer() {
        return { ...this.localDescription, type: 'answer' };
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      getSenders() {
        return [{ track }];
      }
      close() {}
      addEventListener() {}
      removeEventListener() {}
    };
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'calls.test') return route.abort();
    if (url.pathname === '/fixture.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: javascript,
      });
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}button,input,select{font:inherit}button{cursor:pointer}nav{display:flex;gap:8px;padding:8px}.hidden{display:none}${style}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`,
      });
    let result: unknown = {};
    if (route.request().method() === 'GET') {
      const action = url.searchParams.get('action');
      if (action === 'settings')
        result = {
          calling: { status: 'ENABLED', sip: { status: 'DISABLED' } },
        };
      else if (action === 'ice')
        result = {
          relayConfigured: true,
          iceServers: [{ urls: 'stun:mock.invalid' }],
        };
      else if (action === 'history') result = { rows: [row] };
      else if (action === 'queue') result = { calls: [], agents: [] };
      else if (action === 'events')
        result = {
          events: state.incoming
            ? [
                {
                  id: 'incoming-mock-call',
                  direction: 'USER_INITIATED',
                  from: row.waId,
                  to: '15555550200',
                  event: 'connect',
                  timestamp: Math.floor(Date.now() / 1000),
                  session: { sdp_type: 'offer', sdp: 'v=0' },
                },
              ]
            : [],
        };
      else if (action === 'permission_templates') result = { templates: [] };
      else if (action === 'permissions') {
        state.permissionReads++;
        result = {
          ready: state.ready,
          state: state.ready ? 'ready' : 'permission_pending',
          permission: {},
        };
      } else if (url.pathname.endsWith('/android-push'))
        result = { configured: true };
      else if (url.pathname.endsWith('/push')) result = { configured: false };
    } else {
      const body = route.request().postDataJSON();
      if (body.action === 'prepare') {
        state.prepares++;
        if (state.prepareGate) await state.prepareGate;
        result = {
          state: state.ready ? 'ready' : 'permission_requested',
          ready: state.ready,
          message: state.ready
            ? ''
            : 'Waiting for the customer to allow this call.',
        };
      } else if (body.action === 'connect') {
        state.connects++;
        result = { callId: 'connected-mock-call' };
      } else if (body.action === 'claim' && state.claimGate)
        await state.claimGate;
      else if (body.action === 'accept') state.accepts++;
      else if (body.action === 'terminate') state.terminations++;
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(result),
    });
  });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Recent', exact: true }),
  ).toBeVisible();
  return state;
}

test('Calls contains recent calls, opens details, and keeps setup in Settings', async ({
  page,
}) => {
  await open(page);
  await expect(page.getByText('Call-permission template setup')).toHaveCount(0);
  await expect(page.getByText('SIP/PBX integration')).toHaveCount(0);
  await expect(
    page.getByText('This browser does not support background notifications.'),
  ).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('calls-phone.png') });
  await page
    .getByRole('button', { name: 'Call details for Example customer' })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Call details' }),
  ).toBeVisible();
  await expect(
    page.getByText('Missed voice call', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close call details' }).click();
  await page.getByRole('button', { name: 'Call settings' }).click();
  await expect(page.getByText('Call-permission template setup')).toBeVisible();
});

test('recent calls fit phone and desktop widths', async ({ page }) => {
  await open(page);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(
      page.getByRole('button', { name: 'Call Example customer', exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
});

test('one Call tap prepares then connects once when Meta permits it', async ({
  page,
}) => {
  const state = await open(page);
  await page
    .getByRole('button', { name: 'Call Example customer', exact: true })
    .click();
  await expect(page.getByText('Ringing…', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('ringing-phone.png') });
  expect(state.prepares).toBe(1);
  expect(state.connects).toBe(1);
  expect(
    await page.evaluate(
      () => (window as unknown as { mediaRequests: number }).mediaRequests,
    ),
  ).toBe(1);
  await page.getByRole('button', { name: 'End call', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: 'WhatsApp call', exact: true }),
  ).toHaveCount(0);
  expect(state.terminations).toBe(1);
});

test('approval resumes only the pending user request and polling never sends another request', async ({
  page,
}) => {
  const state = await open(page, false);
  await page.getByRole('button', { name: 'Call contact', exact: true }).click();
  await expect(page.getByText('Waiting for call permission…')).toBeVisible();
  expect(state.connects).toBe(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { mediaRequests: number }).mediaRequests,
    ),
  ).toBe(0);
  state.ready = true;
  await expect(page.getByText('Ringing…', { exact: true })).toBeVisible();
  expect(state.prepares).toBe(1);
  expect(state.connects).toBe(1);
});

test('cancelling stops permission continuation even if Meta later allows it', async ({
  page,
}) => {
  const state = await open(page, false);
  await page.getByRole('button', { name: 'Call contact', exact: true }).click();
  await expect(page.getByText('Waiting for call permission…')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel call request' }).click();
  state.ready = true;
  await page.waitForTimeout(3300);
  expect(state.connects).toBe(0);
  expect(state.prepares).toBe(1);
  expect(
    await page.evaluate(
      () => (window as unknown as { mediaRequests: number }).mediaRequests,
    ),
  ).toBe(0);
});

test('leaving while preparation is in flight prevents a delayed call', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = await open(page, true, gate);
  await page.getByRole('button', { name: 'Call contact', exact: true }).click();
  await expect(page.getByText('Checking call availability…')).toBeVisible();
  await page.getByRole('button', { name: 'Minimize call' }).click();
  await page.getByRole('button', { name: 'Open settings tab' }).click();
  await expect(page.getByTestId('in-progress')).toHaveText('false');
  release();
  await page.waitForTimeout(200);
  expect(state.connects).toBe(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { mediaRequests: number }).mediaRequests,
    ),
  ).toBe(0);
});

test('repeated Call taps coalesce while preparation is pending', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = await open(page, true, gate);
  await page.getByRole('button', { name: 'Call contact', exact: true }).click();
  await expect(page.getByText('Checking call availability…')).toBeVisible();
  await page.getByRole('button', { name: 'Minimize call' }).click();
  await page.getByRole('button', { name: 'Call contact', exact: true }).click();
  release();
  await expect.poll(() => state.connects).toBe(1);
  expect(state.prepares).toBe(1);
});

test('a hidden browser tab cannot auto-connect a permission request', async ({
  page,
}) => {
  const state = await open(page, false);
  await page.getByRole('button', { name: 'Call contact', exact: true }).click();
  await expect(page.getByText('Waiting for call permission…')).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  state.ready = true;
  await expect(page.getByTestId('in-progress')).toHaveText('false');
  await page.waitForTimeout(3300);
  expect(state.connects).toBe(0);
});

for (const direction of ['incoming', 'outgoing', 'blocked']) {
  test('WebRTC route recovery · ' + direction, async ({ page }) => {
    const state = await open(page, true, undefined, direction !== 'outgoing');
    await page.evaluate((blocked) => {
      const scope = window as unknown as {
        attempts: number;
        RTCPeerConnection: typeof RTCPeerConnection;
      };
      scope.attempts = 0;
      const Base = scope.RTCPeerConnection;
      scope.RTCPeerConnection = class extends Base {
        constructor() {
          super();
          scope.attempts++;
          if (blocked || scope.attempts === 1)
            Object.defineProperty(this, 'localDescription', {
              value: {
                type: 'offer',
                sdp: 'v=0\na=candidate:1 1 udp 10 10.0.0.2 50000 typ host\n',
              },
            });
        }
      };
    }, direction === 'blocked');
    const steps: string[] = [];
    page.on('request', (req) => {
      if (
        req.method() === 'POST' &&
        new URL(req.url()).pathname === '/api/whatsapp/calling'
      )
        steps.push(String(req.postDataJSON().action));
    });
    await page
      .getByRole('button', {
        name:
          direction === 'outgoing' ? 'Call Example customer' : 'Answer call',
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        steps.includes(
          direction === 'blocked'
            ? 'release'
            : direction === 'incoming'
              ? 'accept'
              : 'connect',
        ),
      )
      .toBe(true);
    expect(state.accepts).toBe(direction === 'incoming' ? 1 : 0);
    expect(state.connects).toBe(direction === 'outgoing' ? 1 : 0);
    expect(steps.filter((x) => x === 'claim')).toHaveLength(
      direction === 'outgoing' ? 0 : 1,
    );
    expect(steps.filter((x) => x === 'pre_accept')).toHaveLength(
      direction === 'incoming' ? 1 : 0,
    );
    expect(
      await page.evaluate(() => {
        const w = window as unknown as {
          mediaRequests: number;
          attempts: number;
        };
        return [w.mediaRequests, w.attempts];
      }),
    ).toEqual([1, 2]);
  });
}

test('cancelling while an incoming answer is being claimed never accepts a late call', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = await open(page, true, undefined, true, gate);
  await expect(
    page.getByRole('dialog', { name: 'Incoming WhatsApp call', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Answer call', exact: true }).click();
  await expect(page.getByText('Connecting…', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End call', exact: true }).click();
  release();
  await expect(page.getByTestId('in-progress')).toHaveText('false');
  await page.waitForTimeout(200);
  expect(state.accepts).toBe(0);
  expect(
    await page.evaluate(
      () => (window as unknown as { mediaRequests: number }).mediaRequests,
    ),
  ).toBe(0);
});

test('subscribed Android Calls settings retain the full-screen warning until permission is confirmed', async ({
  page,
}) => {
  await open(page, true, undefined, false, undefined, fullScreenBlocked);
  await page.getByRole('button', { name: 'Open settings tab' }).click();
  await expect(
    page.getByText(fullScreenWarning, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Disable alerts', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_settings')).toBe(0);

  await page
    .getByRole('button', { name: 'Enable full-screen calls', exact: true })
    .click();
  expect(await nativeActionCount(page, 'notification_settings')).toBe(1);
  expect(await nativeActionCount(page, 'notification_enable')).toBe(0);
  await expect(
    page.getByText(fullScreenWarning, { exact: true }),
  ).toBeVisible();

  await returnFromNotificationSettings(page);
  await expect(
    page.getByText(fullScreenWarning, { exact: true }),
  ).toBeVisible();
  await returnFromNotificationSettings(page, readyCapabilities);
  await expect(page.getByText(fullScreenWarning, { exact: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('button', { name: 'Disable alerts', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
});

test('Android Calls settings expose a reduced channel importance without re-enabling the subscription', async ({
  page,
}) => {
  await open(page, true, undefined, false, undefined, channelQuiet);
  await page.getByRole('button', { name: 'Open settings tab' }).click();
  await expect(page.getByText(channelWarning, { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enable full-screen calls', exact: true }),
  ).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_settings')).toBe(0);
  await page
    .getByRole('button', { name: 'Call notification settings', exact: true })
    .click();
  expect(await nativeActionCount(page, 'notification_settings')).toBe(1);
  expect(await nativeActionCount(page, 'notification_enable')).toBe(0);
  await expect(page.getByText(channelWarning, { exact: true })).toBeVisible();
  await returnFromNotificationSettings(page, readyCapabilities);
  await expect(page.getByText(channelWarning, { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Disable alerts', exact: true }),
  ).toBeVisible();
});

test('revoking Android notifications changes readiness without discarding the subscription', async ({
  page,
}) => {
  await open(page, true, undefined, false, undefined, readyCapabilities);
  await page.getByRole('button', { name: 'Open settings tab' }).click();
  await expect(
    page.getByText('Enabled on this device', { exact: true }),
  ).toBeVisible();
  const blockedWarning =
    'Allow notifications in Android settings to receive incoming calls.';
  await returnFromNotificationSettings(page, {
    ...readyCapabilities,
    notificationsAllowed: false,
    warning: blockedWarning,
    notificationSettingsLabel: 'Enable notifications',
  });
  await expect(
    page.getByText('Alerts blocked in Android settings', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Enabled on this device', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Disable alerts', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_enable')).toBe(0);
  expect(await nativeActionCount(page, 'notification_settings')).toBe(0);
  await page
    .getByRole('button', { name: 'Enable notifications', exact: true })
    .click();
  expect(await nativeActionCount(page, 'notification_settings')).toBe(1);
  await expect(page.getByText(blockedWarning, { exact: true })).toBeVisible();
  await returnFromNotificationSettings(page, readyCapabilities);
  await expect(
    page.getByText('Enabled on this device', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Alerts blocked in Android settings', { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText(blockedWarning, { exact: true })).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_enable')).toBe(0);
});

test('browser Calls settings retain web notification setup without Android settings actions', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('button', { name: 'Open settings tab' }).click();
  await expect(
    page.getByText('Web Push needs to be configured on the server.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Enable full-screen calls', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', {
      name: 'Call notification settings',
      exact: true,
    }),
  ).toHaveCount(0);
});

async function openAlerts(
  page: Page,
  capabilities?: NotificationCapabilities,
  registration: Record<string, unknown> = {},
  offline = false,
) {
  if (capabilities)
    await mockAndroid(page, capabilities, registration, offline);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          throw new Error('Notification readiness must not request media.');
        },
      },
    });
    Object.defineProperty(window, 'AudioContext', { value: undefined });
    Object.defineProperty(window, 'webkitAudioContext', { value: undefined });
  });
  let incomingChecks = 0;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'calls.test') return route.abort();
    if (url.pathname === '/fixture.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: alertsJavascript,
      });
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
      });
    if (
      url.pathname === '/api/whatsapp/calling/incoming' &&
      route.request().method() === 'GET'
    ) {
      incomingChecks++;
      return route.fulfill({
        contentType: 'application/json',
        body: '{"call":null}',
      });
    }
    return route.abort();
  });
  await page.goto('/');
  await expect.poll(() => incomingChecks).toBeGreaterThan(0);
}

test('dashboard alert targets full-screen settings and only clears after local permission refresh', async ({
  page,
}) => {
  await openAlerts(page, fullScreenBlocked);
  await expect(page.getByRole('status')).toContainText(fullScreenWarning);
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_settings')).toBe(0);
  await page
    .getByRole('button', { name: 'Enable full-screen calls', exact: true })
    .click();
  expect(await nativeActionCount(page, 'notification_settings')).toBe(1);
  expect(await nativeActionCount(page, 'notification_enable')).toBe(0);
  await expect(page.getByRole('status')).toContainText(fullScreenWarning);

  await returnFromNotificationSettings(page);
  await expect(page.getByRole('status')).toContainText(fullScreenWarning);
  await returnFromNotificationSettings(page, readyCapabilities);
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_enable')).toBe(0);
});

test('dashboard android-enabled event rechecks capability warning instead of hiding it', async ({
  page,
}) => {
  await openAlerts(page, channelQuiet);
  await expect(page.getByRole('status')).toContainText(channelWarning);
  await expect(
    page.getByRole('button', {
      name: 'Call notification settings',
      exact: true,
    }),
  ).toBeVisible();
  const previousReads = await nativeActionCount(page, 'notification_status');
  await page.evaluate(() => window.dispatchEvent(new Event('android-enabled')));
  await expect
    .poll(() => nativeActionCount(page, 'notification_status'))
    .toBeGreaterThan(previousReads);
  await expect(page.getByRole('status')).toContainText(channelWarning);
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_settings')).toBe(0);
});

test('dashboard without Android bridge does not display Android readiness warnings', async ({
  page,
}) => {
  await openAlerts(page);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('android-notification-settings-returned'));
    window.dispatchEvent(new Event('android-enabled'));
  });
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Enable full-screen calls', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', {
      name: 'Call notification settings',
      exact: true,
    }),
  ).toHaveCount(0);
});

test('dashboard keeps confirmed alerts quietly pending during an offline interruption', async ({
  page,
}) => {
  await openAlerts(
    page,
    readyCapabilities,
    {
      subscribed: true,
      registrationPending: true,
      retryable: true,
    },
    true,
  );
  await expect
    .poll(() => nativeActionCount(page, 'notification_prepare'))
    .toBe(1);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('business-network-changed', {
        detail: { online: false },
      }),
    ),
  );
  expect(await nativeActionCount(page, 'notification_prepare')).toBe(1);
});

test('first offline alert registration resumes automatically after the phone reconnects', async ({
  page,
}) => {
  await openAlerts(
    page,
    readyCapabilities,
    {
      subscribed: false,
      registrationPending: true,
      retryable: true,
    },
    true,
  );
  await expect
    .poll(() => nativeActionCount(page, 'notification_prepare'))
    .toBe(1);
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.evaluate(() => {
    const fixture = (window as unknown as NativeWindow).notificationFixture;
    fixture.offline = false;
    fixture.registration = { subscribed: true, registrationPending: false };
    window.dispatchEvent(
      new CustomEvent('business-network-changed', { detail: { online: true } }),
    );
  });
  await expect
    .poll(() => nativeActionCount(page, 'notification_prepare'))
    .toBe(2);
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(await nativeActionCount(page, 'notification_enable')).toBe(0);
});

test('offline registration still shows a genuine server authorization failure', async ({
  page,
}) => {
  await openAlerts(
    page,
    readyCapabilities,
    {
      error: 'Sign in again in the Android app (401)',
    },
    true,
  );
  await expect(page.getByRole('status')).toContainText(
    'Sign in again in the Android app (401)',
  );
});

test('pending registration preserves the separate Android permission warning', async ({
  page,
}) => {
  await openAlerts(
    page,
    fullScreenBlocked,
    {
      subscribed: true,
      registrationPending: true,
      retryable: true,
    },
    true,
  );
  await expect(page.getByRole('status')).toContainText(fullScreenWarning);
  await expect(
    page.getByRole('button', { name: 'Enable full-screen calls', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enable alerts', exact: true }),
  ).toHaveCount(0);
});
