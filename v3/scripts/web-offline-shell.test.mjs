import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const script = fileURLToPath(
  new URL('./build-web-offline.mjs', import.meta.url),
);
const origin = 'https://workspace.example';
const batch = 'batch-00000000-0000-4000-8000-000000000001';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'business-os-shell-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(
    join(root, 'index.html'),
    '<html><head></head><body>Shell</body></html>',
  );
  writeFileSync(join(root, 'app.js'), '/* public bundle */');
  const build = () => {
    execFileSync(process.execPath, [script, root]);
    return readFileSync(join(root, 'sw.js'), 'utf8');
  };
  const source = build();
  const handlers = new Map();
  const installed = [];
  const reads = [];
  const cache = {
    async addAll(urls) {
      installed.push(...urls);
    },
    async match(url) {
      reads.push(url);
      return 'public:' + url;
    },
  };
  const context = {
    URL,
    self: {
      location: { origin },
      addEventListener(name, handler) {
        handlers.set(name, handler);
      },
    },
    caches: {
      async open() {
        return cache;
      },
    },
    fetch() {
      assert.fail('No network fetch should be needed for a cached shell');
    },
  };
  runInNewContext(source, context);
  return {
    build,
    source,
    installed,
    reads,
    async install() {
      let done;
      handlers.get('install')({ waitUntil: (promise) => (done = promise) });
      await done;
    },
    async request(path, mode = 'navigate', method = 'GET') {
      let result;
      handlers.get('fetch')({
        request: { url: new URL(path, origin).href, mode, method },
        respondWith: (promise) => (result = promise),
      });
      return result;
    },
  };
}

test('offline named manufacturing batches serve only the static shell', async (t) => {
  const f = fixture(t);
  await f.install();
  assert.deepEqual(f.installed.sort(), [
    '/app.js',
    '/index.html',
    '/offline.js',
  ]);
  for (const path of [
    '/',
    '/modules/leads',
    '/operations/save_inventory_locations',
    '/lead-create',
    '/cutlist?batch=' + batch,
    '/manufacturing?batch=' + batch,
    '/manufacturing?batch=working-cutlist',
  ]) {
    assert.equal(await f.request(path), 'public:/index.html');
  }
  assert.ok(f.reads.every((path) => path === '/index.html'));
  assert.equal(
    await f.request('/offline.js', 'same-origin'),
    'public:/offline.js',
  );
  assert.equal(await f.request('/app.js', 'same-origin'), 'public:/app.js');
});

test('offline shell bypasses credentials, API, unknown parameters and writes', async (t) => {
  const f = fixture(t);
  for (const path of [
    '/login?code=synthetic-secret',
    '/cutlist?batch=invalid',
    '/cutlist?batch=' + batch + '&token=synthetic-secret',
    '/manufacturing?batch=' + batch + '&batch=' + batch,
    '/quotations?batch=' + batch,
    '/api/universal/leads',
    '/auth/callback',
    '/unknown',
    'https://elsewhere.example/cutlist?batch=' + batch,
  ]) {
    assert.equal(await f.request(path), undefined);
  }
  assert.equal(await f.request('/app.js?token=secret', 'cors'), undefined);
  assert.equal(await f.request('/cutlist', 'navigate', 'POST'), undefined);
  assert.deepEqual(f.reads, []);
});

test('offline shell packaging is reproducible across repeated exports', (t) => {
  const f = fixture(t);
  assert.equal(f.build(), f.source);
});
