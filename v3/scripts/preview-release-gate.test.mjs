import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const app = new URL('../../apps/universal/', import.meta.url);
const config = JSON.parse(readFileSync(new URL('app.json', app), 'utf8')).expo;
const pkg = JSON.parse(readFileSync(new URL('package.json', app), 'utf8'));
const rootPackage = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
);

test('development preview cannot replace the installed production package', () => {
  assert.equal(config.android.package, 'in.sghomes.businessos.v3development');
  assert.equal(
    config.ios.bundleIdentifier,
    'in.sghomes.businessos.v3development',
  );
  assert.equal(config.android.allowBackup, false);
  assert.equal(config.scheme, 'businessosv3dev');
});

test('preview cannot receive production OTA and requires SQLCipher', () => {
  assert.equal(config.updates.enabled, false);
  assert.ok(
    config.plugins.some(
      (plugin) =>
        Array.isArray(plugin) &&
        plugin[0] === 'expo-sqlite' &&
        plugin[1].useSQLCipher === true,
    ),
  );
  assert.ok(config.plugins.includes('expo-secure-store'));
  assert.equal(pkg.private, true);
});

test('the universal application uses the single pinned root workspace lock', () => {
  const lock = readFileSync(
    new URL('../../pnpm-lock.yaml', import.meta.url),
    'utf8',
  );
  const workspace = readFileSync(
    new URL('../../pnpm-workspace.yaml', import.meta.url),
    'utf8',
  );
  assert.match(lock, /^lockfileVersion: '9[.]0'/);
  assert.match(lock, /^  apps\/universal:$/m);
  assert.match(workspace, /apps\/\*/);
  assert.equal(rootPackage.packageManager, 'pnpm@10.34.5');
  assert.equal(pkg.packageManager, rootPackage.packageManager);
  assert.equal(existsSync(new URL('pnpm-lock.yaml', app)), false);
});
