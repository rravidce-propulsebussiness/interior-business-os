import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import test from 'node:test';
import withSafeNativeUpdates from './release-config.mjs';

const base = {
  name: 'Fixture',
  slug: 'fixture',
  runtimeVersion: 'fixture-native-1',
  updates: {
    enabled: true,
    url: 'https://updates.example.test/fixture',
    codeSigningCertificate: './fixture-certificate.pem',
    codeSigningMetadata: { keyid: 'fixture-key', alg: 'rsa-v1_5-sha256' },
  },
};

test('disabled updates discard stale public signing markers and need no project credentials', () => {
  const original = {
    name: 'Fixture',
    slug: 'fixture',
    updates: {
      enabled: false,
      codeSigningCertificate: '/does-not-exist/private-combined.pem',
      codeSigningMetadata: { keyid: 'stale', alg: 'rsa-v1_5-sha256' },
    },
    extra: { other: true, nativeUpdateSigning: { keyId: 'stale' } },
  };
  const result = withSafeNativeUpdates(original, {
    projectRoot: '/does-not-exist',
  });
  assert.equal(result.updates.enabled, false);
  assert.equal(result.updates.codeSigningCertificate, undefined);
  assert.equal(result.updates.codeSigningMetadata, undefined);
  assert.deepEqual(result.extra, { other: true });
  assert.ok(original.extra.nativeUpdateSigning);
  assert.ok(original.updates.codeSigningCertificate);
  assert.ok(original.updates.codeSigningMetadata);
});

test('release configuration fails closed for missing certificate, runtime, insecure URL or recovery bypass', () => {
  for (const update of [
    { codeSigningCertificate: undefined },
    { url: 'http://updates.example.test' },
    { disableAntiBrickingMeasures: true },
    { codeSigningMetadata: { keyid: 'x', alg: 'other' } },
  ]) {
    assert.throws(() =>
      withSafeNativeUpdates(
        { ...base, updates: { ...base.updates, ...update } },
        { projectRoot: '/does-not-exist' },
      ),
    );
  }
  assert.throws(
    () =>
      withSafeNativeUpdates(
        { ...base, runtimeVersion: undefined },
        { projectRoot: '/does-not-exist' },
      ),
    /runtime/,
  );
  assert.throws(
    () => withSafeNativeUpdates(base, { projectRoot: '/does-not-exist' }),
    /could not be read/,
  );
});

test('build metadata is derived from the configured valid certificate without exposing key material', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'v3-signing-fixture-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  // Ephemeral test-only identity. This is never an application update project or release credential.
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      join(directory, 'fixture-key.pem'),
      '-out',
      join(directory, 'fixture-certificate.pem'),
      '-days',
      '1',
      '-subj',
      '/CN=Business OS isolated test fixture',
    ],
    { stdio: 'ignore' },
  );
  const certificate = new X509Certificate(
    readFileSync(join(directory, 'fixture-certificate.pem')),
  );
  const result = withSafeNativeUpdates(base, { projectRoot: directory });
  assert.deepEqual(result.extra.nativeUpdateSigning, {
    keyId: 'fixture-key',
    certificateSha256: certificate.fingerprint256
      .replace(/:/g, '')
      .toLowerCase(),
  });
  assert.equal(result.updates.checkAutomatically, 'NEVER');
  assert.equal(result.updates.disableAntiBrickingMeasures, false);
  assert.equal(JSON.stringify(result.extra).includes('BEGIN'), false);
  assert.throws(
    () =>
      withSafeNativeUpdates(base, {
        projectRoot: directory,
        now: Date.parse(certificate.validTo) + 1,
      }),
    /not currently valid/,
  );
});
