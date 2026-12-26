import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDashboardCountCache,
  readDashboardCounts,
} from './dashboard-counts.ts';

function fixture(records = {}, drafts = {}, denied = new Set()) {
  const calls = [];
  const state = { active: true };
  const rows = (length) =>
    Array.from({ length }, (_, i) => ({ id: String(i).padStart(8, '0') }));
  const read = (kind, module, query) => {
    calls.push({ kind, module, query });
    const all = rows((kind === 'record' ? records : drafts)[module] ?? 0);
    return all
      .filter(({ id }) => id > (query.after ?? ''))
      .slice(0, query.limit);
  };
  const source = {
    isActive: () => state.active,
    can: (action, module) => !denied.has(`${action}:${module}`),
    async list(module, query) {
      return read('record', module, query);
    },
    async listDrafts(module, query) {
      return read('draft', module, query);
    },
  };
  return { source, state, calls, denied };
}
const current = () => true;

test('counts all local records beyond 500, including exact batch boundaries', async () => {
  const f = fixture(
    { leads: 601, projects: 400, customers: 201 },
    { leads: 401, customers: 100 },
  );
  assert.deepEqual(await readDashboardCounts(f.source, current), {
    leads: 601,
    projects: 400,
    customers: 201,
    drafts: 501,
  });
  assert.ok(f.calls.every((call) => call.query.limit === 200));
  assert.deepEqual(
    f.calls
      .filter((call) => call.kind === 'record' && call.module === 'projects')
      .map((call) => call.query.after),
    [undefined, '00000199', '00000399'],
  );
});

test('does not query unauthorized modules or draft collections', async () => {
  const f = fixture(
    { leads: 12, projects: 51 },
    { leads: 17 },
    new Set(['record:read:projects', 'draft:read:leads']),
  );
  assert.deepEqual(await readDashboardCounts(f.source, current), {
    leads: 12,
    projects: 0,
    customers: 0,
    drafts: 0,
  });
  assert.ok(
    !f.calls.some(
      (call) => call.kind === 'record' && call.module === 'projects',
    ),
  );
  assert.ok(
    !f.calls.some((call) => call.kind === 'draft' && call.module === 'leads'),
  );
});

test('rejects duplicate or backward keyset progress', async () => {
  for (const ids of [['b', 'b'], ['b', 'a'], ['']]) {
    const f = fixture();
    f.source.list = async () => ids.map((id) => ({ id }));
    await assert.rejects(readDashboardCounts(f.source, current), /progression/);
  }
});

test('rejects a scope or permission change while a page is pending', async () => {
  for (const revoke of ['scope', 'permission']) {
    const f = fixture({ leads: 12 });
    f.source.list = async () => {
      if (revoke === 'scope') f.state.active = false;
      else f.denied.add('record:read:leads');
      return [{ id: 'a' }];
    };
    await assert.rejects(
      readDashboardCounts(f.source, current),
      /retired|changed/,
    );
  }
});

test('cache deduplicates same-generation work and never reuses another scope', async () => {
  const cache = createDashboardCountCache();
  const a = fixture({ leads: 2 });
  const b = fixture({ leads: 3 });
  const first = cache.load(a.source, 1, current);
  assert.equal(cache.load(a.source, 1, current), first);
  const counts = await first;
  assert.equal(cache.peek(a.source, 1, current), counts);
  assert.equal(cache.peek(b.source, 1, current), null);
  assert.equal((await cache.load(b.source, 1, current)).leads, 3);
  assert.equal(cache.peek(a.source, 2, current), null);
  a.state.active = false;
  assert.equal(cache.peek(a.source, 1, current), null);
  await assert.rejects(cache.load(a.source, 1, current), /retired/);
});

test('new generation invalidates older in-flight work; failures remain retryable', async () => {
  const cache = createDashboardCountCache();
  const f = fixture();
  let release;
  const original = f.source.list;
  f.source.list = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const stale = cache.load(f.source, 1, current);
  const rejected = assert.rejects(stale, /retired/);
  await Promise.resolve();
  f.source.list = original;
  const fresh = cache.load(f.source, 2, current);
  release([{ id: 'a' }]);
  await rejected;
  assert.equal((await fresh).leads, 0);
  assert.equal(cache.peek(f.source, 1, current), null);
  f.source.list = async () => {
    throw new Error('disk');
  };
  await assert.rejects(cache.load(f.source, 3, current), /disk/);
  assert.equal(cache.peek(f.source, 3, current), null);
  f.source.list = original;
  assert.equal((await cache.load(f.source, 3, current)).leads, 0);
});

test('revoking an earlier draft collection invalidates the whole scan', async () => {
  const f = fixture({}, { leads: 4, customers: 2 });
  const list = f.source.listDrafts;
  f.source.listDrafts = async (module, query) => {
    if (module === 'customers') f.denied.add('draft:read:leads');
    return list(module, query);
  };
  await assert.rejects(readDashboardCounts(f.source, current), /changed/);
  assert.equal((await readDashboardCounts(f.source, current)).drafts, 2);
});

test('same-generation cache excludes revoked draft counts', async () => {
  const f = fixture({}, { projects: 3, customers: 1 });
  const cache = createDashboardCountCache();
  assert.equal((await cache.load(f.source, 1, current)).drafts, 4);
  f.denied.add('draft:read:projects');
  assert.equal(cache.peek(f.source, 1, current), null);
  assert.equal((await cache.load(f.source, 1, current)).drafts, 1);
});
