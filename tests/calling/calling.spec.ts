import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Exercise the actual stateful client with all network/media calls isolated.
// No account, Supabase project, notification or real call is used.
let javascript = '';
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
});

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
      } else if (url.pathname.endsWith('/push')) result = { configured: false };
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
