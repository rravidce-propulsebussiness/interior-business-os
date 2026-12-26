import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTemporaryExportRegistry,
  createTemporaryExportResource,
  isTemporaryExportName,
  isTemporaryExportNamespace,
  MAX_EXPORT_ENTRIES_PER_NAMESPACE,
  MAX_EXPORT_NAMESPACES_PER_PASS,
  sweepTemporaryExports,
  TEMPORARY_EXPORT_GRACE_MS as grace,
  TEMPORARY_EXPORT_HELD,
  temporaryExportDeadline,
  temporaryExportDecision,
} from './temporary-export-policy.ts';

const first = 'a'.repeat(64);
const second = 'b'.repeat(64);
const filename = (id = 1) =>
  '00000000-0000-4000-8000-' + String(id).padStart(12, '0') + '.pdf';
const freshCursor = () => ({ namespace: 0, round: 0 });
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

function fixture(initial = []) {
  let now = 10 * grace;
  const files = new Map();
  const protectedKeys = new Set();
  const calls = [];
  for (const [namespace, name, retention] of initial) {
    if (!files.has(namespace)) files.set(namespace, new Map());
    files.get(namespace).set(name, { retention });
  }
  const storage = {
    namespaces: () => [...files.keys()],
    entries: (namespace) => [...files.get(namespace).keys()],
    inspect: (namespace, name) => files.get(namespace).get(name) ?? null,
    isProtected: (key) => protectedKeys.has(key),
    adopt(namespace, name, retention) {
      calls.push(['adopt', namespace, name]);
      files.get(namespace).get(name).retention = retention;
    },
    remove(namespace, name) {
      calls.push(['remove', namespace, name]);
      files.get(namespace).delete(name);
    },
  };
  return {
    files,
    storage,
    protectedKeys,
    calls,
    now: () => now,
    advance: (value) => {
      now += value;
    },
    pass(cursor = freshCursor(), extra = {}) {
      return sweepTemporaryExports({
        storage,
        cursor,
        now: () => now,
        cancelled: () => false,
        yieldControl: async () => {},
        ...extra,
      });
    },
  };
}

function retainedExport(extra = {}) {
  let now = 10 * grace;
  let elapsed = 0;
  const timers = [];
  const events = [];
  const registry = createTemporaryExportRegistry({
    now: () => now,
    elapsed: () => elapsed,
    schedule: (callback, delay) =>
      timers.push({ callback, at: elapsed + delay }),
    ...extra,
  });
  const resource = {
    key: first + '/' + filename(),
    prepare: async () => {
      events.push('prepare');
    },
    check: () => {},
    retain: (record) => events.push(record),
    discard: () => events.push('discard'),
  };
  function advanceElapsed(value) {
    elapsed += value;
    for (const timer of timers.splice(0)) {
      if (timer.at <= elapsed) timer.callback();
      else timers.push(timer);
    }
  }
  return {
    registry,
    resource,
    events,
    now: () => now,
    setWallClock(value) {
      now = value;
    },
    advanceElapsed,
    advance(value) {
      now += value;
      advanceElapsed(value);
    },
  };
}

test('reserved namespace and export filename checks', () => {
  assert.equal(isTemporaryExportNamespace(first), true);
  for (const extension of [
    'pdf',
    'jpg',
    'png',
    'webp',
    'heic',
    'heif',
    'txt',
    'csv',
    'xls',
    'xlsx',
    'doc',
    'docx',
  ]) {
    assert.equal(
      isTemporaryExportName(filename().replace('.pdf', '.' + extension)),
      true,
    );
  }
  for (const value of [
    null,
    '',
    '../' + first,
    first + '/child',
    'g'.repeat(64),
    first + '\n',
  ])
    assert.equal(isTemporaryExportNamespace(value), false);
  for (const value of [
    '../' + filename(),
    filename() + '.retention',
    filename().replace('.pdf', '.sealed'),
    filename().replace('.pdf', '.html'),
    'file:///cache/' + filename(),
    filename() + '?x=1',
    filename() + '\n',
    filename().replace('.pdf', '%2F.pdf'),
  ])
    assert.equal(isTemporaryExportName(value), false);
});

test('persisted expiry ignores untrusted file timestamps', () => {
  const retention = temporaryExportDeadline(grace);
  const decide = (now, modifiedAt) =>
    temporaryExportDecision({
      now,
      modifiedAt,
      retention,
      protected: false,
    });
  assert.equal(decide(2 * grace - 1, 0), 'keep');
  for (const modifiedAt of [null, NaN, Infinity, -1, 99 * grace])
    assert.equal(decide(2 * grace, modifiedAt), 'remove');
});

test('invalid clocks retain; malformed markers are adopted', () => {
  const input = {
    now: 10 * grace,
    retention: temporaryExportDeadline(0),
    protected: false,
  };
  for (const now of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER])
    assert.equal(temporaryExportDecision({ ...input, now }), 'keep');
  for (const retention of [
    null,
    TEMPORARY_EXPORT_HELD,
    'v1:until:-1\n',
    'v1:until:9007199254740992\n',
    'v1:until:9007199254740000\n',
    'v1:until:1\npayload',
    'v1:until:1\n\n',
    'v1:until:0001\n',
    'x'.repeat(65),
  ])
    assert.equal(temporaryExportDecision({ ...input, retention }), 'adopt');
  assert.equal(temporaryExportDecision({ ...input, protected: true }), 'keep');
  assert.throws(() => temporaryExportDeadline(Infinity), /clock/);
});

test('stale exports are removed across owner namespaces', async () => {
  const expired = temporaryExportDeadline(0);
  const f = fixture([
    [first, filename(1), expired],
    [second, filename(2), expired],
    [first, filename(3).replace('.pdf', '.sealed'), expired],
    ['not-an-owner', filename(4), expired],
  ]);
  const result = await f.pass();
  assert.equal(result.removed, 2);
  assert.equal(f.files.get(first).size, 1);
  assert.equal(f.files.get('not-an-owner').size, 1);
});

test('held markers survive short restarts without renewal', async () => {
  const f = fixture([[first, filename(), TEMPORARY_EXPORT_HELD]]);
  assert.equal((await f.pass()).adopted, 1);
  const saved = f.files.get(first).get(filename()).retention;
  assert.equal(saved, temporaryExportDeadline(f.now()));
  f.advance(grace / 4);
  assert.equal((await f.pass(freshCursor())).adopted, 0);
  assert.equal(f.files.get(first).get(filename()).retention, saved);
  f.advance(grace / 4);
  assert.equal((await f.pass(freshCursor())).removed, 0);
  assert.equal(f.files.get(first).get(filename()).retention, saved);
  f.advance(grace / 2);
  assert.equal((await f.pass(freshCursor())).removed, 1);
});

test('missing or malformed markers receive one grace period', async () => {
  const f = fixture([
    [first, filename(1), null],
    [second, filename(2), 'invalid'],
  ]);
  const result = await f.pass();
  assert.equal(result.adopted, 2);
  assert.equal(result.removed, 0);
  f.advance(grace - 1);
  assert.equal((await f.pass()).removed, 0);
  f.advance(1);
  assert.equal((await f.pass()).removed, 2);
});

test('pending handoffs and retired owners retain their grace', async () => {
  for (const failed of [false, true]) {
    const h = retainedExport();
    const started = deferred();
    const done = deferred();
    let retired = false;
    const original = new Error('Provider outcome is uncertain');
    const pending = h.registry.use(
      {
        ...h.resource,
        check() {
          if (retired) throw new Error('Owner retired');
        },
      },
      async () => {
        started.resolve();
        await done.promise;
      },
    );
    await started.promise;
    retired = true;
    h.advance(10 * grace);
    assert.equal(h.registry.isProtected(h.resource.key), true);
    assert.equal(h.events.includes('discard'), false);
    if (failed) {
      done.reject(original);
      await assert.rejects(pending, (error) => error === original);
    } else {
      done.resolve();
      assert.equal(await pending, undefined);
    }
    assert.equal(h.events.at(-1), temporaryExportDeadline(h.now()));
    h.advance(grace - 1);
    assert.equal(h.registry.isProtected(h.resource.key), true);
    assert.equal(h.events.includes('discard'), false);
    h.advance(1);
    assert.equal(h.registry.isProtected(h.resource.key), false);
    assert.equal(h.events.at(-1), 'discard');
  }
});

test('owner retirement before handoff prevents OS use', async () => {
  const h = retainedExport();
  const preparing = deferred();
  const finish = deferred();
  let retired = false;
  let used = false;
  const pending = h.registry.use(
    {
      ...h.resource,
      async prepare() {
        preparing.resolve();
        await finish.promise;
      },
      check() {
        if (retired) throw new Error('Owner retired');
      },
    },
    async () => {
      used = true;
    },
  );
  await preparing.promise;
  retired = true;
  finish.resolve();
  await assert.rejects(pending, /Owner retired/);
  assert.equal(used, false);
  assert.deepEqual(h.events, ['discard']);
  assert.equal(h.registry.isProtected(h.resource.key), false);
});

test('cleanup failures preserve the provider outcome', async () => {
  for (const failed of [false, true]) {
    const h = retainedExport();
    const original = new Error('Original provider error');
    let attempted = 0;
    const pending = h.registry.use(
      {
        ...h.resource,
        retain() {
          throw new Error('Marker unavailable');
        },
        discard() {
          attempted++;
          throw new Error('Cache deletion unavailable');
        },
      },
      async () => {
        if (failed) throw original;
      },
    );
    if (failed) await assert.rejects(pending, (error) => error === original);
    else assert.equal(await pending, undefined);
    assert.equal(h.registry.isProtected(h.resource.key), true);
    h.advance(grace);
    assert.equal(attempted, 1);
    assert.equal(h.registry.isProtected(h.resource.key), false);
  }
});

test('timer failure still permits settled lease expiry', async () => {
  for (const failed of [false, true]) {
    const h = retainedExport({
      schedule() {
        throw new Error('Timer unavailable');
      },
    });
    const original = new Error('Uncertain provider outcome');
    const result = h.registry.use(h.resource, async () => {
      if (failed) throw original;
    });
    if (failed) await assert.rejects(result, (error) => error === original);
    else await result;
    h.setWallClock(0);
    h.advanceElapsed(grace - 1);
    assert.equal(h.registry.isProtected(h.resource.key), true);
    assert.equal(h.events.includes('discard'), false);
    h.advanceElapsed(1);
    assert.equal(h.registry.isProtected(h.resource.key), false);
    assert.equal(h.events.at(-1), 'discard');
  }
});

test('a recovered elapsed clock starts one grace period', async () => {
  let elapsed = null;
  const h = retainedExport({
    elapsed() {
      if (elapsed === null) throw new Error('Clock unavailable');
      return elapsed;
    },
    schedule() {
      throw new Error('Timer unavailable');
    },
  });
  await h.registry.use(h.resource, async () => {});
  assert.equal(h.registry.isProtected(h.resource.key), true);
  elapsed = 100;
  assert.equal(h.registry.isProtected(h.resource.key), true);
  elapsed += grace - 1;
  assert.equal(h.registry.isProtected(h.resource.key), true);
  elapsed += 1;
  assert.equal(h.registry.isProtected(h.resource.key), false);
});

test('late timers cannot retire a newer pending lease', async () => {
  const callbacks = [];
  const h = retainedExport({
    schedule: (callback) => callbacks.push(callback),
  });
  await h.registry.use(h.resource, async () => {});
  h.advanceElapsed(grace);
  assert.equal(h.registry.isProtected(h.resource.key), false);
  const started = deferred();
  const done = deferred();
  const next = h.registry.use(h.resource, async () => {
    started.resolve();
    await done.promise;
  });
  await started.promise;
  callbacks[0]();
  h.advanceElapsed(10 * grace);
  callbacks[0]();
  assert.equal(h.registry.isProtected(h.resource.key), true);
  assert.equal(h.events.filter((event) => event === 'discard').length, 1);
  done.resolve();
  await next;
  h.advanceElapsed(grace);
  assert.equal(h.registry.isProtected(h.resource.key), false);
  assert.equal(h.events.filter((event) => event === 'discard').length, 2);
});

test('admission recovers settled capacity after timer failure', async () => {
  const h = retainedExport({
    schedule() {
      throw new Error('Timer unavailable');
    },
  });
  for (let id = 0; id < 64; id++)
    await h.registry.use(
      { ...h.resource, key: first + '/' + filename(id) },
      async () => {},
    );
  const next = { ...h.resource, key: first + '/' + filename(64) };
  await assert.rejects(
    h.registry.use(next, async () => {}),
    /admission/,
  );
  assert.equal(h.events.filter((event) => event === 'prepare').length, 64);
  h.advanceElapsed(grace);
  await h.registry.use(next, async () => {});
  assert.equal(h.events.filter((event) => event === 'discard').length, 64);
  assert.equal(h.registry.isProtected(next.key), true);
});

test('invalid or duplicate admission never prepares files', async () => {
  const h = retainedExport();
  const started = deferred();
  const done = deferred();
  const pending = h.registry.use(h.resource, async () => {
    started.resolve();
    await done.promise;
  });
  await started.promise;
  let prepared = 0;
  const resource = {
    ...h.resource,
    prepare: async () => {
      prepared++;
    },
  };
  await assert.rejects(
    h.registry.use(resource, async () => {}),
    /admission/,
  );
  await assert.rejects(
    h.registry.use({ ...resource, key: '../' + resource.key }, async () => {}),
    /admission/,
  );
  assert.equal(prepared, 0);
  done.resolve();
  await pending;
});

test('sweeps recheck active leases before removing files', async () => {
  const f = fixture([[first, filename(), temporaryExportDeadline(0)]]);
  let checks = 0;
  f.storage.isProtected = () => ++checks >= 3;
  const result = await f.pass();
  assert.equal(result.removed, 0);
  assert.equal(f.files.get(first).size, 1);
});

test('namespace and entry budgets continue across passes', async () => {
  const expired = temporaryExportDeadline(0);
  const initial = Array.from(
    { length: MAX_EXPORT_NAMESPACES_PER_PASS + 1 },
    (_, index) => [index.toString(16).padStart(64, '0'), filename(), expired],
  );
  const f = fixture(initial);
  const cursor = freshCursor();
  const firstPass = await f.pass(cursor);
  assert.equal(firstPass.namespaces, MAX_EXPORT_NAMESPACES_PER_PASS);
  assert.equal(firstPass.limited, true);
  await f.pass(cursor);
  assert.equal(
    [...f.files.values()].reduce((sum, files) => sum + files.size, 0),
    0,
  );

  const many = fixture(
    Array.from(
      { length: 2 * MAX_EXPORT_ENTRIES_PER_NAMESPACE + 3 },
      (_, index) => [first, filename(index), expired],
    ),
  );
  const fileCursor = freshCursor();
  for (let pass = 0; pass < 4; pass++) {
    const result = await many.pass(fileCursor);
    assert.ok(result.entries <= MAX_EXPORT_ENTRIES_PER_NAMESPACE);
  }
  assert.equal(many.files.get(first).size, 0);
});

test('cancellation stops before the next namespace', async () => {
  const f = fixture([
    [first, filename(1), temporaryExportDeadline(0)],
    [second, filename(2), temporaryExportDeadline(0)],
  ]);
  let cancelled = false;
  const result = await f.pass(freshCursor(), {
    cancelled: () => cancelled,
    yieldControl: async () => {
      cancelled = true;
    },
  });
  assert.equal(result.cancelled, true);
  assert.equal(result.removed, 1);
  assert.equal(f.files.get(second).size, 1);
  const before = f.calls.length;
  const stopped = await f.pass(freshCursor(), { cancelled: () => true });
  assert.equal(stopped.entries, 0);
  assert.equal(f.calls.length, before);
});

test('storage failures retain files and allow other owners', async () => {
  const f = fixture([
    [first, filename(1), temporaryExportDeadline(0)],
    [first, filename(2), null],
    [second, filename(3), temporaryExportDeadline(0)],
  ]);
  const inspect = f.storage.inspect;
  const adopt = f.storage.adopt;
  f.storage.inspect = (namespace, name) => {
    if (name === filename(1)) throw new Error('Metadata unavailable');
    return inspect(namespace, name);
  };
  f.storage.adopt = (namespace, name, record) => {
    if (namespace === first) throw new Error('Marker write unavailable');
    adopt(namespace, name, record);
  };
  const result = await f.pass();
  assert.equal(result.failures, 2);
  assert.equal(result.removed, 1);
  assert.equal(f.files.get(first).size, 2);
});

test('preparation rollback deletes only owned creations', async () => {
  for (const stage of [
    'existing-file',
    'write',
    'existing-marker',
    'marker-write',
  ]) {
    const h = retainedExport();
    const events = [];
    const original = new Error(stage);
    const resource = createTemporaryExportResource(
      {
        key: h.resource.key,
        check() {},
        artifact: {
          create() {
            events.push('create');
            if (stage === 'existing-file') throw original;
          },
          async write() {
            events.push('write');
            if (stage === 'write') throw original;
          },
          createMarker() {
            events.push('create-marker');
            if (stage === 'existing-marker') throw original;
          },
          writeMarker() {
            events.push('write-marker');
            if (stage === 'marker-write') throw original;
          },
          remove() {
            events.push('remove');
          },
          removeMarker() {
            events.push('remove-marker');
          },
        },
      },
      new Uint8Array([1, 2, 3]),
    );
    let used = false;
    await assert.rejects(
      h.registry.use(resource, async () => {
        used = true;
      }),
      (error) => error === original,
    );
    assert.equal(used, false);
    assert.equal(events.includes('remove'), stage !== 'existing-file');
    assert.equal(events.includes('remove-marker'), stage === 'marker-write');
    assert.equal(h.registry.isProtected(resource.key), false);
  }
});

test('failed deletion preserves the marker and other owners', async () => {
  const f = fixture([
    [first, filename(1), temporaryExportDeadline(0)],
    [second, filename(2), temporaryExportDeadline(0)],
  ]);
  const remove = f.storage.remove;
  f.storage.remove = (namespace, name) => {
    if (namespace === first) throw new Error('File deletion unavailable');
    remove(namespace, name);
  };
  const result = await f.pass();
  assert.equal(result.failures, 1);
  assert.equal(result.removed, 1);
  assert.equal(
    f.files.get(first).get(filename(1)).retention,
    temporaryExportDeadline(0),
  );
});

test('clock rollback rebases one persisted grace period', async () => {
  const f = fixture([[first, filename(), temporaryExportDeadline(30 * grace)]]);
  assert.equal((await f.pass()).adopted, 1);
  const adopted = f.files.get(first).get(filename()).retention;
  assert.equal(adopted, temporaryExportDeadline(f.now()));
  for (let restart = 0; restart < 4; restart++) {
    f.advance(grace / 5);
    assert.equal((await f.pass(freshCursor())).adopted, 0);
    assert.equal(f.files.get(first).get(filename()).retention, adopted);
  }
  f.advance(grace / 5);
  assert.equal((await f.pass(freshCursor())).removed, 1);
});

test('many owner namespaces cannot starve later exports', async () => {
  const initial = [];
  const fresh = temporaryExportDeadline(10 * grace);
  const expired = temporaryExportDeadline(0);
  for (let owner = 0; owner < 65; owner++) {
    const namespace = owner.toString(16).padStart(64, '0');
    for (let id = 0; id < 33; id++)
      initial.push([namespace, filename(id), id === 32 ? expired : fresh]);
    for (let id = 0; id < 32; id++)
      initial.push([namespace, filename(id) + '.retention', expired]);
    initial.push([namespace, 'unknown-cache-file', expired]);
  }
  const f = fixture(initial);
  const cursor = freshCursor();
  let removed = 0;
  for (let pass = 0; pass < 13; pass++) {
    const result = await f.pass(cursor);
    assert.ok(result.namespaces <= MAX_EXPORT_NAMESPACES_PER_PASS);
    assert.ok(
      result.entries <=
        MAX_EXPORT_NAMESPACES_PER_PASS * MAX_EXPORT_ENTRIES_PER_NAMESPACE,
    );
    removed += result.removed;
  }
  assert.equal(removed, 65);
  for (const files of f.files.values()) {
    assert.equal(files.has(filename(32)), false);
    assert.equal(files.has(filename(0)), true);
    assert.equal(files.has(filename(0) + '.retention'), true);
    assert.equal(files.has('unknown-cache-file'), true);
  }
  assert.deepEqual(Object.keys(cursor).sort(), ['namespace', 'round']);
});
