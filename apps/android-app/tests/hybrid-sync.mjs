import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { phonePatch, saveOnPhone } from '../../business-app/src/lib/mobile-form.ts';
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
  const window = { BusinessRecordQueue: bridge };
  window.top = window;
  runInNewContext(script, {
    document,
    window,
    navigator: { onLine: true },
    location,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
  });
  globalThis.window = window;
  return {
    window,
    document,
    listeners,
    sent,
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
  assert.equal(saveOnPhone('projects', record, { name: true }, { name: 'Office' }), null);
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
  const edit = () => saveOnPhone('leads', record, { notes: true }, { notes: '' });
  const first = edit();
  const second = edit();
  p.reply(1, { queued: false, reason: 'stale' });
  p.reply(0, { queued: false, reason: 'pending' });
  assert.match(await first, /Already pending/);
  assert.match(await second, /Not saved/);
});
test('do not partly save a form, create records, issue invoices or accept foreign fields', async () => {
  const p = android();
  p.window.__businessNetwork(false);
  assert.equal(phonePatch('leads', { name: true, stage_id: true }, { name: 'A', stage_id: '2' }), null);
  for (const [kind, row] of [['leads', {}], ['payments', record], ['invoices', record]]) {
    assert.match(await saveOnPhone(kind, row, { name: true }, { name: 'A' }), /Connect/);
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
  const change = { name: row.name, notes: row.notes, ...projectAddressFields(site_address), city: 'Hyderabad' };
  const patch = projectPatch(row, change);
  assert.deepEqual(patch, { site_address: { ...site_address, city: 'Hyderabad' } });
  assert.deepEqual(projectPatch({ ...row, ...patch }, change), {});
});
