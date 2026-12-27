import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { AndroidConfig, IOSConfig } from 'expo/config-plugins';
import withSafeNativeUpdates from './release-config.mjs';

const expoUpdatesVersion = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
).dependencies['expo-updates'];
let directory;
let publicPem;
let privatePem;
let certificate;
let sequence = 0;

before(() => {
  directory = mkdtempSync(join(tmpdir(), 'v3-update-certificate-'));
  // This key exists only in an isolated temporary fixture and is never logged.
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      join(directory, 'ephemeral-private-key.pem'),
      '-out',
      join(directory, 'public-certificate.pem'),
      '-days',
      '1',
      '-subj',
      '/CN=Business OS isolated certificate-admission fixture',
    ],
    { stdio: 'ignore' },
  );
  publicPem = readFileSync(join(directory, 'public-certificate.pem'), 'utf8');
  privatePem = readFileSync(
    join(directory, 'ephemeral-private-key.pem'),
    'utf8',
  );
  certificate = new X509Certificate(publicPem);
});

after(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function config(path) {
  return {
    name: 'Fixture',
    slug: 'fixture',
    runtimeVersion: 'fixture-native-1',
    updates: {
      enabled: true,
      url: 'https://updates.example.test/fixture',
      codeSigningCertificate: path,
      codeSigningMetadata: { keyid: 'fixture-key', alg: 'rsa-v1_5-sha256' },
    },
  };
}

function admit(content) {
  const path = `candidate-${sequence++}.pem`;
  writeFileSync(join(directory, path), content);
  return withSafeNativeUpdates(config(path), { projectRoot: directory });
}

function assertPublicOnlyRejection(content) {
  assert.throws(
    () => admit(content),
    (error) => {
      assert.equal(error.message.includes('BEGIN'), false);
      assert.equal(error.message.includes('private fixture sentinel'), false);
      assert.match(error.message, /single public PEM certificate/);
      return true;
    },
  );
}

test('ordinary LF and CRLF public certificates retain their exact public identity', () => {
  for (const pem of [
    publicPem,
    ` \t\n${publicPem.replaceAll('\n', '\r\n')}\t `,
  ]) {
    const result = admit(pem);
    assert.deepEqual(result.extra.nativeUpdateSigning, {
      keyId: 'fixture-key',
      certificateSha256: certificate.fingerprint256
        .replaceAll(':', '')
        .toLowerCase(),
    });
    assert.equal(result.updates.checkAutomatically, 'NEVER');
    assert.equal(result.updates.disableAntiBrickingMeasures, false);
    assert.equal(JSON.stringify(result.extra).includes('BEGIN'), false);
  }
});

test('a valid certificate followed by its real private key is rejected before CNG can embed it', () => {
  // Node's certificate parser alone accepts this concatenation; CNG embeds all of it.
  const combined = publicPem + privatePem;
  assert.equal(
    new X509Certificate(combined).fingerprint256,
    certificate.fingerprint256,
  );
  assertPublicOnlyRejection(combined);
});

test('a real private key preceding the public certificate is rejected', () => {
  assertPublicOnlyRejection(privatePem + publicPem);
});

test('a second certificate is rejected rather than silently selecting the first', () => {
  assertPublicOnlyRejection(publicPem + publicPem);
});

test('additional public key or encrypted-key PEM blocks are rejected', () => {
  for (const label of [
    'PUBLIC KEY',
    'RSA PRIVATE KEY',
    'ENCRYPTED PRIVATE KEY',
  ]) {
    assertPublicOnlyRejection(
      `${publicPem}-----BEGIN ${label}-----\ncHJpdmF0ZSBmaXh0dXJlIHNlbnRpbmVs\n-----END ${label}-----\n`,
    );
  }
});

test('surrounding non-certificate text is rejected without echoing its contents', () => {
  for (const content of [
    `private fixture sentinel\n${publicPem}`,
    `${publicPem}\nprivate fixture sentinel`,
  ]) {
    assertPublicOnlyRejection(content);
  }
});

test('extra decoded bytes inside a single PEM certificate are rejected', () => {
  const bytes = Buffer.concat([
    certificate.raw,
    Buffer.from('private fixture sentinel'),
  ]);
  const combined = `-----BEGIN CERTIFICATE-----\n${bytes.toString('base64')}\n-----END CERTIFICATE-----\n`;
  assertPublicOnlyRejection(combined);
});

test('DER-only input is rejected because CNG embeds the configured file as UTF-8 PEM', () => {
  assertPublicOnlyRejection(certificate.raw);
});

test('a certificate file above the public-input limit is rejected', () => {
  const atLimit = publicPem + ' '.repeat(65_536 - Buffer.byteLength(publicPem));
  assert.ok(admit(atLimit).extra.nativeUpdateSigning);
  assertPublicOnlyRejection(atLimit + ' ');
  assertPublicOnlyRejection(publicPem + ' '.repeat(65_536));
});

test('malformed, non-ASCII and noncanonical PEM payloads are rejected', () => {
  for (const content of [
    publicPem.replace('END CERTIFICATE', 'END PUBLIC KEY'),
    publicPem.replace('-----END', '\u00a0-----END'),
    publicPem.replace(/\n([A-Za-z0-9+/])/, '\n!$1'),
    publicPem.replace(/\n-----END/, '=\n-----END'),
  ]) {
    assertPublicOnlyRejection(content);
  }
});

test('absolute and cross-platform ambiguous certificate paths are rejected before file access', () => {
  for (const path of [
    join(directory, 'public-certificate.pem'),
    'C:\\certs\\public.pem',
    'C:/certs/public.pem',
    'C:public.pem',
    '\\\\server\\certs\\public.pem',
    '.\\public-certificate.pem',
    'public\0certificate.pem',
  ]) {
    assert.throws(
      () => withSafeNativeUpdates(config(path), { projectRoot: directory }),
      /project-relative certificate path/,
    );
  }
});

test('a relative parent path uses the same file as native CNG without rewriting config', () => {
  const path = '../public-certificate.pem';
  const original = config(path);
  const result = withSafeNativeUpdates(original, {
    projectRoot: join(directory, 'native-project'),
  });
  assert.equal(result.updates.codeSigningCertificate, path);
  assert.equal(original.updates.codeSigningCertificate, path);
  assert.equal(original.extra, undefined);
  assert.equal(
    result.extra.nativeUpdateSigning.certificateSha256,
    certificate.fingerprint256.replaceAll(':', '').toLowerCase(),
  );
});

for (const platform of ['android', 'ios']) {
  test(`the admitted public certificate matches actual ${platform} CNG configuration`, async () => {
    const projectRoot = join(directory, 'native-project');
    const safe = withSafeNativeUpdates(config('../public-certificate.pem'), {
      projectRoot,
    });
    let embedded;
    if (platform === 'android') {
      const result = await AndroidConfig.Updates.setUpdatesConfigAsync(
        projectRoot,
        safe,
        {
          manifest: {
            application: [{ $: { 'android:name': '.MainApplication' } }],
          },
        },
        expoUpdatesVersion,
      );
      const metadata = result.manifest.application[0]['meta-data'];
      const value = (name) =>
        metadata.find((item) => item.$['android:name'] === name)?.$[
          'android:value'
        ];
      embedded = value('expo.modules.updates.CODE_SIGNING_CERTIFICATE');
      assert.equal(
        value('expo.modules.updates.EXPO_UPDATES_CHECK_ON_LAUNCH'),
        'NEVER',
      );
      assert.notEqual(
        value('expo.modules.updates.DISABLE_ANTI_BRICKING_MEASURES'),
        'true',
      );
    } else {
      const result = await IOSConfig.Updates.setUpdatesConfigAsync(
        projectRoot,
        safe,
        {},
        expoUpdatesVersion,
      );
      embedded = result.EXUpdatesCodeSigningCertificate;
      assert.equal(result.EXUpdatesCheckOnLaunch, 'NEVER');
      assert.notEqual(result.EXUpdatesDisableAntiBrickingMeasures, true);
    }
    assert.equal(embedded, publicPem);
    assert.equal(
      new X509Certificate(embedded).fingerprint256
        .replaceAll(':', '')
        .toLowerCase(),
      safe.extra.nativeUpdateSigning.certificateSha256,
    );
    assert.equal(embedded.includes('PRIVATE KEY'), false);
  });

  test(`disabled updates strip carried signing material from actual ${platform} CNG configuration`, async () => {
    const path = `disabled-${platform}-combined.pem`;
    writeFileSync(join(directory, path), publicPem + privatePem);
    const original = config(path);
    original.updates.enabled = false;
    original.extra = { nativeUpdateSigning: { keyId: 'stale' } };
    const safe = withSafeNativeUpdates(original, { projectRoot: directory });
    assert.equal(safe.updates.codeSigningCertificate, undefined);
    assert.equal(safe.updates.codeSigningMetadata, undefined);
    assert.equal(safe.extra.nativeUpdateSigning, undefined);
    assert.equal(original.updates.codeSigningCertificate, path);
    assert.ok(original.updates.codeSigningMetadata);
    assert.ok(original.extra.nativeUpdateSigning);
    let native;
    if (platform === 'android') {
      native = await AndroidConfig.Updates.setUpdatesConfigAsync(
        directory,
        safe,
        {
          manifest: {
            application: [
              {
                $: { 'android:name': '.MainApplication' },
                'meta-data': [
                  {
                    $: {
                      'android:name':
                        'expo.modules.updates.CODE_SIGNING_CERTIFICATE',
                      'android:value': publicPem,
                    },
                  },
                  {
                    $: {
                      'android:name':
                        'expo.modules.updates.CODE_SIGNING_METADATA',
                      'android:value': 'stale',
                    },
                  },
                ],
              },
            ],
          },
        },
        expoUpdatesVersion,
      );
      const metadata = native.manifest.application[0]['meta-data'];
      const value = (name) =>
        metadata.find((item) => item.$['android:name'] === name)?.$[
          'android:value'
        ];
      assert.equal(value('expo.modules.updates.ENABLED'), 'false');
      assert.equal(
        value('expo.modules.updates.CODE_SIGNING_CERTIFICATE'),
        undefined,
      );
      assert.equal(
        value('expo.modules.updates.CODE_SIGNING_METADATA'),
        undefined,
      );
    } else {
      native = await IOSConfig.Updates.setUpdatesConfigAsync(
        directory,
        safe,
        {
          EXUpdatesCodeSigningCertificate: publicPem,
          EXUpdatesCodeSigningMetadata: { keyid: 'stale' },
        },
        expoUpdatesVersion,
      );
      assert.equal(native.EXUpdatesEnabled, false);
      assert.equal(native.EXUpdatesCodeSigningCertificate, undefined);
      assert.equal(native.EXUpdatesCodeSigningMetadata, undefined);
    }
    assert.equal(JSON.stringify(native).includes('BEGIN'), false);
    assert.equal(JSON.stringify(native).includes(privatePem), false);
  });
}
