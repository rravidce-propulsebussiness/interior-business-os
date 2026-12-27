import assert from 'node:assert/strict';
import test from 'node:test';
import { leadFollowUpDue } from './lead-follow-up.ts';
import { readRegisterPage } from './register-page.ts';

function fixture(drafts, records) {
  const calls = [];
  const page = (rows, query) => {
    const start =
      query.after === undefined
        ? 0
        : rows.findIndex((row) => row.id === query.after) + 1;
    const offset = query.offset ?? 0;
    return rows
      .slice(start)
      .filter((row) => !query.search || row.name.includes(query.search))
      .slice(offset, offset + query.limit);
  };
  return {
    calls,
    async listDrafts(module, query) {
      calls.push(['drafts', module, query]);
      return page(drafts, query);
    },
    async list(module, query) {
      calls.push(['records', module, query]);
      return page(records, query);
    },
    async getDraft(module, id) {
      calls.push(['getDraft', module, id]);
      return drafts.find((row) => row.id === id) ?? null;
    },
  };
}
const row = (id, name = 'sample') => ({ id: String(id), name });
const orderedRow = (id) => row(String(id).padStart(4, '0'));
const ids = (page) => page.rows.map((entry) => entry.row.id);

test('one logical page counts drafts first and confirmed records only once', async () => {
  const source = fixture(
    [row(3), row(6)],
    [row(1), row(2), row(3), row(4), row(5), row(6), row(7)],
  );
  const a = await readRegisterPage(source, 'projects', { limit: 3 });
  const b = await readRegisterPage(source, 'projects', { limit: 3, offset: 3 });
  const c = await readRegisterPage(source, 'projects', { limit: 3, offset: 6 });
  assert.deepEqual(ids(a), ['3', '6', '1']);
  assert.deepEqual(ids(b), ['2', '4', '5']);
  assert.deepEqual(ids(c), ['7']);
  assert.equal(a.hasMore, true);
  assert.equal(b.hasMore, true);
  assert.equal(c.hasMore, false);
  assert.ok(source.calls.every((call) => call[1] === 'projects'));
});

test('nonmatching edited draft hides stale matching confirmed record', async () => {
  const source = fixture([row(1, 'renamed')], [row(1, 'old'), row(2, 'old')]);
  const page = await readRegisterPage(source, 'leads', { search: 'old' });
  assert.deepEqual(ids(page), ['2']);
  assert.deepEqual(
    ids(await readRegisterPage(source, 'leads', { search: 'renamed' })),
    ['1'],
  );
});

test('exact final page has no next page, and out-of-range pages are empty', async () => {
  const source = fixture([], [row(1), row(2)]);
  assert.deepEqual(await readRegisterPage(source, 'leads', { limit: 2 }), {
    rows: [
      { kind: 'record', row: row(1) },
      { kind: 'record', row: row(2) },
    ],
    hasMore: false,
  });
  assert.deepEqual(
    await readRegisterPage(source, 'leads', { limit: 2, offset: 2 }),
    { rows: [], hasMore: false },
  );
});

test('due follow-ups page only matching drafts across bounded reads', async () => {
  const drafts = Array.from({ length: 55 }, (_, i) => ({
    ...orderedRow(i),
    due: i < 49 ? '2028-03-01' : '2028-02-29',
  }));
  drafts[50].due = '2027-02-29';
  const source = fixture(drafts, [row(1)]);
  const query = {
    limit: 2,
    onlyDraftsMatching: (draft) => leadFollowUpDue(draft.due, '2028-02-29'),
  };
  assert.deepEqual(ids(await readRegisterPage(source, 'leads', query)), [
    '0049',
    '0051',
  ]);
  assert.deepEqual(
    ids(await readRegisterPage(source, 'leads', { ...query, offset: 2 })),
    ['0052', '0053'],
  );
  assert.ok(source.calls.every(([kind]) => kind === 'drafts'));
  await assert.rejects(
    readRegisterPage(source, 'leads', { ...query, includeDrafts: false }),
    /Invalid register pagination/,
  );
});

test('bounded batches cover later records and shadowed identities across batch boundaries', async () => {
  const drafts = Array.from({ length: 51 }, (_, i) => orderedRow(i + 50));
  const records = Array.from({ length: 150 }, (_, i) => orderedRow(i + 1));
  const source = fixture(drafts, records);
  const page = await readRegisterPage(source, 'quotations', {
    limit: 3,
    offset: 99,
  });
  assert.deepEqual(ids(page), ['0049', '0101', '0102']);
  assert.equal(page.hasMore, true);
  assert.ok(
    source.calls
      .filter((call) => call[0] !== 'getDraft')
      .every((call) => call[2].limit === 50),
  );
});

test('retirement during a pending read prevents further queries or publication', async () => {
  const source = fixture([], [row(1)]);
  let active = true;
  source.getDraft = async () => {
    active = false;
    return null;
  };
  await assert.rejects(
    readRegisterPage(source, 'leads', {}, () => active),
    /retired/,
  );
});

test('invalid offsets, limits and oversized search fail before reading', async () => {
  const source = fixture([], []);
  for (const query of [
    { limit: 0 },
    { limit: 101 },
    { offset: -1 },
    { search: 'x'.repeat(501) },
  ]) {
    await assert.rejects(readRegisterPage(source, 'leads', query), /Invalid/);
  }
  assert.deepEqual(source.calls, []);
});

test('read-only authority pages confirmed records without reading or shadowing inaccessible drafts', async () => {
  const source = fixture(
    [row(1, 'private pending draft')],
    [row(1, 'confirmed'), row(2, 'confirmed')],
  );
  source.listDrafts = async () => {
    throw Error('Draft authority is unavailable');
  };
  source.getDraft = async () => {
    throw Error('Draft authority is unavailable');
  };
  const page = await readRegisterPage(source, 'leads', {
    includeDrafts: false,
  });
  assert.deepEqual(ids(page), ['1', '2']);
  assert.ok(page.rows.every((entry) => entry.kind === 'record'));
});

test('read-only pagination delegates one logical offset to the authorized store', async () => {
  const source = fixture(
    [],
    Array.from({ length: 1000 }, (_, i) => orderedRow(i)),
  );
  const page = await readRegisterPage(source, 'projects', {
    offset: 500,
    limit: 25,
    includeDrafts: false,
  });
  assert.deepEqual(
    ids(page),
    Array.from({ length: 25 }, (_, i) => orderedRow(500 + i).id),
  );
  const reads = source.calls.filter((call) => call[0] === 'records');
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0][2], {
    search: undefined,
    offset: 500,
    limit: 26,
  });
});

test('a source that ignores continuation fails instead of repeatedly scanning forever', async () => {
  const source = fixture([], []);
  source.list = async () => Array.from({ length: 50 }, (_, i) => orderedRow(i));
  await assert.rejects(
    readRegisterPage(source, 'leads', {
      offset: 500,
    }),
    /progression/,
  );
});

test('both cursor sources reject a page that starts behind its cursor', async () => {
  for (const method of ['list', 'listDrafts']) {
    const source = fixture([], []);
    source[method] = async (_, { after }) =>
      after
        ? [orderedRow(0)]
        : Array.from({ length: 50 }, (_, i) => orderedRow(i + 1));
    await assert.rejects(
      readRegisterPage(source, 'projects', { offset: 50 }),
      /progression/,
    );
  }
});

test('a duplicate in the fetched draft batch cannot publish a partial page', async () => {
  const source = fixture([row(1), row(2), row(2)], []);
  await assert.rejects(
    readRegisterPage(source, 'leads', { limit: 1 }),
    /progression/,
  );
});

test('read-only pages reject invalid IDs, ordering and size', async () => {
  const source = fixture([], []);
  for (const records of [
    [row(1), row(1)],
    [row(2), row(1)],
    [row('')],
    Array.from({ length: 27 }, (_, i) => row(i)),
  ]) {
    source.list = async () => records;
    await assert.rejects(
      readRegisterPage(source, 'leads', { includeDrafts: false }),
      /Invalid confirmed page/,
    );
  }
});

test('read-only page cannot publish after authority is retired during its read', async () => {
  const source = fixture([], []);
  let active = true;
  source.list = async () => {
    active = false;
    return [row(1)];
  };
  await assert.rejects(
    readRegisterPage(source, 'leads', { includeDrafts: false }, () => active),
    /retired/,
  );
});
