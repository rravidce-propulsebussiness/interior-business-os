import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const config = JSON.parse(readFileSync(new URL('../universal/app.json', import.meta.url), 'utf8')).expo;
const pkg = JSON.parse(readFileSync(new URL('../universal/package.json', import.meta.url), 'utf8'));

test('synthetic preview cannot replace the installed production package', () => {
  assert.equal(config.android.package, 'in.sghomes.businessos.v3development');
  assert.equal(config.ios.bundleIdentifier, 'in.sghomes.businessos.v3development');
  assert.equal(config.android.allowBackup, false);
  assert.equal(config.scheme, 'businessosv3dev');
});

test('preview cannot receive production OTA and requires SQLCipher', () => {
  assert.equal(config.updates.enabled, false);
  assert.ok(config.plugins.some((p) => Array.isArray(p) && p[0] === 'expo-sqlite' && p[1].useSQLCipher === true));
  assert.ok(config.plugins.includes('expo-secure-store'));
  assert.equal(pkg.private, true);
});

test('the isolated workspace has a committed dependency lock', () => {
  const lock = readFileSync(new URL('../universal/pnpm-lock.yaml', import.meta.url), 'utf8');
  assert.match(lock, /^lockfileVersion: '9[.]0'/);
});
