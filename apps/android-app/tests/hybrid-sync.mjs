import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  phonePatch,
  queueOnPhone,
  queueOperation,
  saveOnPhone,
} from '../../business-app/src/lib/mobile-form.ts';
import {
  projectAddressFields,
  projectPatch,
} from '../../business-app/src/lib/mobile-address.ts';

const script = readFileSync(
  new URL('../hybrid/src/main/assets/offline.js', import.meta.url),
  'utf8',
);
const record = { id: '214dda3f-28d3-4330-beb8-286276012067', version: 8 };
function android() {
  const listeners = {};
  const sent = [];
  let reloads = 0;
  const document = {
    visibilityState: 'visible',
    querySelector: () => null,
    addEventListener: (name, callback) => (listeners[name] = callback),
  };
  const location = {
    href: 'https://sghomesinterior.in/dashboard/projects/' + record.id,
    pathname: '/dashboard/projects/' + record.id,
    reload: () => reloads++,
  };
  const bridge = {
    postMessage: (data) => sent.push(JSON.parse(data)),
  };
  const window = {
    BusinessRecordQueue: bridge,
    fetch: async () => new Response('{}'),
    dispatchEvent() {},
  };
  window.top = window;
  runInNewContext(script, {
    document,
    window,
    navigator: { onLine: true },
    location,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    URL,
    Response,
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options?.detail;
      }
    },
  });
  globalThis.window = window;
  return {
    window,
    document,
    listeners,
    sent,
    location,
    refresh: () => window.__businessRefresh(location.href),
    reloads: () => reloads,
    reply: (index, fields) =>
      bridge.onmessage({
        data: JSON.stringify({ id: sent[index].id, ...fields }),
      }),
  };
}
test('online web form falls through to the real website', () => {
  const p = android();
  assert.equal(
    saveOnPhone('projects', record, { name: true }, { name: 'Office' }),
    null,
  );
  assert.equal(p.sent.length, 0);
});
test('unvalidated Wi-Fi queues only changed fields with the original version', async () => {
  const p = android();
  p.window.__businessNetwork(false);
  const result = saveOnPhone(
    'projects',
    record,
    { site_address: { city: true }, name: false },
    { name: 'Untouched', site_address: { city: 'Hyderabad' } },
  );
  assert.equal(p.sent.length, 1);
  const { id, ...body } = p.sent[0];
  assert.ok(id);
  assert.deepEqual(body, {
    record: record.id,
    version: 8,
    kind: 'projects',
    patch: { city: 'Hyderabad' },
  });
  p.reply(0, { queued: true });
  assert.match(await result, /Saved on this phone/);
});
test('an existing pending edit or stale version never reports success', async () => {
  const p = android();
  p.window.__businessNetwork(false);
  const edit = () =>
    saveOnPhone('leads', record, { notes: true }, { notes: '' });
  const first = edit();
  const second = edit();
  p.reply(1, { queued: false, reason: 'stale' });
  p.reply(0, { queued: false, reason: 'pending' });
  assert.match(await first, /Pending/);
  assert.match(await second, /Not saved/);
});
test('do not partly save a form, create records, issue invoices or accept foreign fields', async () => {
  const p = android();
  p.window.__businessNetwork(false);
  assert.equal(
    phonePatch(
      'leads',
      { name: true, stage_id: true },
      { name: 'A', stage_id: '2' },
    ),
    null,
  );
  for (const [kind, row] of [
    ['leads', {}],
    ['payments', record],
    ['invoices', record],
  ]) {
    assert.match(
      await saveOnPhone(kind, row, { name: true }, { name: 'A' }),
      /Connect/,
    );
  }
  assert.equal(p.sent.length, 0);
});
test('only an idle document reloads after another user changes shared data', () => {
  const p = android();
  p.window.__businessNetwork(false);
  p.refresh();
  p.window.__businessNetwork(true);
  p.document.visibilityState = 'hidden';
  p.refresh();
  p.document.visibilityState = 'visible';
  p.window.__businessRefresh('https://example.invalid');
  assert.equal(p.reloads(), 0);
  p.refresh();
  assert.equal(p.reloads(), 1);
  p.listeners.input();
  p.refresh();
  assert.equal(p.reloads(), 1);
});
test('project address merge preserves unedited address fields and accepts repeated delivery', () => {
  const site_address = {
    line1: 'Plot 28',
    line2: 'Phase 2',
    city: 'Old city',
    region: 'Telangana',
    country_code: 'IN',
    postal_code: '500001',
  };
  const row = { name: 'Site', notes: 'Test', site_address };
  const change = {
    name: row.name,
    notes: row.notes,
    ...projectAddressFields(site_address),
    city: 'Hyderabad',
  };
  const patch = projectPatch(row, change);
  assert.deepEqual(patch, {
    site_address: { ...site_address, city: 'Hyderabad' },
  });
  assert.deepEqual(projectPatch({ ...row, ...patch }, change), {});
});

test('two phone sessions keep edits isolated and preserve unsaved work on refresh', async () => {
  const a = android();
  const b = android();
  a.window.__businessNetwork(false);
  a.listeners.input();
  b.listeners.input();
  const change = {
    kind: 'leads',
    record: record.id,
    version: record.version,
    patch: { notes: 'Visit completed' },
  };
  const saving = a.window.businessPhoneEdit(change);
  assert.equal(a.sent.length, 1);
  assert.equal(b.sent.length, 0);
  b.window.BusinessRecordQueue.onmessage({
    data: JSON.stringify({ id: a.sent[0].id, queued: true }),
  });
  assert.equal(a.reloads(), 0);
  a.reply(0, { queued: true });
  assert.equal((await saving).queued, true);
  a.window.__businessNetwork(true);
  a.refresh();
  b.refresh();
  assert.equal(a.reloads(), 1);
  assert.equal(b.reloads(), 0);
  assert.equal(b.window.businessPhoneEdit(change), null);
  assert.equal(b.sent.length, 0);
});

test('typing after submit protects the newer changes even after acknowledgement', async () => {
  const p = android();
  p.window.__businessNetwork(false);
  const save = p.window.businessPhoneEdit({
    kind: 'leads',
    record: record.id,
    version: record.version,
    patch: { notes: 'Original' },
  });
  p.listeners.input();
  p.reply(0, { queued: true });
  await save;
  p.window.__businessNetwork(true);
  p.refresh();
  assert.equal(p.reloads(), 0);
});

test('site stock uses the same operation id on delivery and is never auto-issued online', async () => {
  const p = android();
  const input = { kind: 'stock', idempotency_key: record.id };
  assert.equal(queueOnPhone('stock', input, record.id), null);
  p.window.__businessNetwork(false);
  const result = queueOnPhone('stock', input, record.id);
  assert.equal(p.sent[0].record, record.id);
  assert.equal(p.sent[0].kind, 'cmd_stock');
  assert.deepEqual(JSON.parse(p.sent[0].patch.payload), input);
  p.reply(0, { queued: true });
  assert.match(await result, /Pending sync/);
});

test('reject oversized offline commands and unsaved branding images', async () => {
  const p = android();
  p.window.__businessNetwork(false);
  const result = await queueOnPhone('create_lead', { name: 'x'.repeat(11000) });
  assert.match(result, /Connect/);
  assert.equal(p.sent.length, 0);
  const kind = 'organization_quotation_settings';
  assert.deepEqual(
    phonePatch(kind, { validity_days: true }, { validity_days: 12 }),
    { validity_days: '12' },
  );
  assert.equal(
    phonePatch(kind, { branding: true }, { branding: 'image' }),
    null,
  );
});

test('only draft inspection changes can be saved offline', async () => {
  const p = android();
  assert.equal(queueOperation('inspection_save', record), null);
  p.window.__businessNetwork(false);
  const denied = await queueOperation('inspection_approve', record);
  assert.match(denied, /Connect/);
  assert.equal(p.sent.length, 0);
  const saving = queueOperation('inspection_save', record);
  assert.equal(p.sent[0].kind, 'cmd_op_inspection_save');
  assert.deepEqual(JSON.parse(p.sent[0].patch.payload).input, record);
  p.reply(0, { queued: true });
  assert.match(await saving, /Pending sync/);
});

test('release the stock retry key only after a confirmed save', async () => {
  const p = android();
  p.window.__businessNetwork(false);
  let releases = 0;
  for (const queued of [false, true]) {
    const result = queueOnPhone('stock', {}, record.id, () => releases++);
    p.reply(p.sent.length - 1, { queued });
    await result;
    assert.equal(releases, queued ? 1 : 0);
  }
});

test('a code-only deployment refreshes one idle root once, never an edit, call or offline screen', () => {
  const p = android();
  p.document.documentElement = { getAttribute: () => 'business-os-1' };
  const go = (path, build = 'business-os-2') => {
    p.location.pathname = path;
    p.location.href = 'https://sghomesinterior.in' + path;
    p.window.__businessRelease(p.location.href, build);
  };
  go('/dashboard/whatsapp');
  go('/dashboard/quotations/new');
  go('/dashboard', 'business-os-1');
  go('/dashboard', 'https://example.test');
  p.window.__businessNetwork(false);
  go('/dashboard');
  p.window.__businessNetwork(true);
  p.window.businessEditorBusy = true;
  go('/dashboard');
  p.window.businessEditorBusy = false;
  assert.equal(p.reloads(), 0);
  go('/dashboard');
  go('/dashboard');
  assert.equal(p.reloads(), 1);
  const dirty = android();
  dirty.document.documentElement = p.document.documentElement;
  dirty.location.pathname = '/dashboard/execution/boq';
  dirty.listeners.input();
  dirty.window.__businessRelease(dirty.location.href, 'business-os-2');
  assert.equal(dirty.reloads(), 0);
});


test('hydrated Android data refresh retains the document and protects edits', () => {
  const p = android();
  let refreshes = 0;
  p.window.__businessRefreshRoute = () => refreshes++;
  p.refresh();
  assert.equal(refreshes, 1);
  assert.equal(p.reloads(), 0);
  p.window.businessEditorBusy = true;
  p.refresh();
  assert.equal(refreshes, 1);
  assert.equal(p.reloads(), 0);
});
