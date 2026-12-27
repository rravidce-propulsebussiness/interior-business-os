import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyDevelopmentConfig } from './verify-development-config.mjs';

function fixture() {
  return {
    android: {
      package: 'in.sghomes.businessos.v3development',
      allowBackup: false,
    },
    ios: { bundleIdentifier: 'in.sghomes.businessos.v3development' },
    scheme: 'businessosv3dev',
    updates: { enabled: false },
    plugins: [['expo-sqlite', { useSQLCipher: true }]],
  };
}

test('accepts only the isolated development identity with protected native storage requested', () => {
  assert.equal(verifyDevelopmentConfig(fixture()).productionRelease, false);
});
test('blocks an accidental production package or update channel before native compilation', () => {
  for (const change of [
    (value) => {
      value.android.package = 'com.propulse.businessos';
    },
    (value) => {
      value.ios.bundleIdentifier = 'com.propulse.businessos';
    },
    (value) => {
      value.updates.enabled = true;
    },
    (value) => {
      value.scheme = 'businessos';
    },
    (value) => {
      value.android.allowBackup = true;
    },
    (value) => {
      value.plugins[0][1].useSQLCipher = false;
    },
  ]) {
    const config = fixture();
    change(config);
    assert.throws(() => verifyDevelopmentConfig(config));
  }
});
