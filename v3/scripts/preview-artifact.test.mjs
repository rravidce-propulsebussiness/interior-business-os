import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(
  new URL('./verify-android-preview.py', import.meta.url),
);
const signer = 'b'.repeat(64);
const valid = {
  badging:
    "package: name='in.sghomes.businessos.v3development' versionCode='1' versionName='0.0.1'\n",
  signing: `Signer #1 certificate SHA-256 digest: ${signer}\n`,
  expected: signer,
  entries: [
    { name: 'assets/index.android.bundle', size: 1024 },
    { name: 'lib/arm64-v8a/libapp.so', size: 1024 },
    { name: 'lib/x86_64/libapp.so', size: 1024 },
  ],
};
function inspect(value) {
  return spawnSync(
    'python3',
    [
      '-B',
      '-c',
      'import importlib.util,json,sys\nspec=importlib.util.spec_from_file_location("preview",sys.argv[1])\nmodule=importlib.util.module_from_spec(spec)\nspec.loader.exec_module(module)\nx=json.load(sys.stdin)\nprint(json.dumps(module.validate_preview(x["badging"],x["signing"],x["expected"],x["entries"])))',
      script,
    ],
    { input: JSON.stringify(value), encoding: 'utf8' },
  );
}

test('standalone preview gate retains exact version and signer evidence without claiming device acceptance', () => {
  const result = inspect(valid);
  assert.equal(result.status, 0, result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.versionCode, 1);
  assert.equal(evidence.signerSha256, signer);
  assert.equal(evidence.embeddedJavaScript, true);
  assert.equal(evidence.productionRelease, false);
  assert.equal(evidence.deviceRuntimeVerified, false);
  assert.equal(evidence.nativeEncryptionVerified, false);
});

test('preview gate accepts the exact official Build-Tools 37 v3 signer output', () => {
  const signing = readFileSync(
    new URL('./fixtures/apksigner-37-v3-release.txt', import.meta.url),
    'utf8',
  );
  const result = inspect({
    ...valid,
    signing,
    expected:
      'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    JSON.parse(result.stdout).signerSha256,
    'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c',
  );
});

test('preview gate accepts the exact V2 signer output retained by the published Android compile', () => {
  const signing = readFileSync(
    new URL('./fixtures/apksigner-37-v2-gradle-release.txt', import.meta.url),
    'utf8',
  );
  const result = inspect({
    ...valid,
    signing,
    expected:
      'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    JSON.parse(result.stdout).signerSha256,
    'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c',
  );
});

test('Build-Tools 37 labels still reject mismatched, multiple and unrecognized signer evidence', () => {
  const v3 = `V3.0 Signer: certificate SHA-256 digest: ${signer}\n`;
  for (const signing of [
    v3.replace(signer, 'c'.repeat(64)),
    v3 + v3,
    'Number of signers: 2\n' + v3,
    'Number of signers: 1\nNumber of signers: 2\n' + v3,
    v3 + valid.signing,
    v3.replace('V3.0', 'V3.1'),
    v3 + v3.replace('V3.0', 'V3.2'),
    v3 + v3.replace('V3.0 Signer:', 'Unknown signer'),
    v3 + v3.replace('digest:', 'digest ='),
    v3.replace(signer, 'not-a-digest'),
    '',
  ]) {
    assert.notEqual(inspect({ ...valid, signing }).status, 0, signing);
  }
});

test('V2 labels retain strict signer counts, certificate identity and unknown-format rejection', () => {
  const v2 = `V2 Signer: certificate SHA-256 digest: ${signer}\n`;
  for (const signing of [
    v2.replace(signer, 'c'.repeat(64)),
    v2 + v2,
    v2 + valid.signing,
    v2 + v2.replace('V2 Signer:', 'V3.0 Signer:'),
    'Number of signers: 2\n' + v2,
    'Number of signers: 1\nNumber of signers: 2\n' + v2,
    'Number of signers: 1\nNumber of signers: 1\n' + v2,
    v2.replace('V2 Signer:', 'V2.0 Signer:'),
    v2 + v2.replace('V2 Signer:', 'Unknown signer'),
    v2 + v2.replace('digest:', 'digest ='),
    v2.replace(signer, 'not-a-digest'),
  ]) {
    assert.notEqual(inspect({ ...valid, signing }).status, 0, signing);
  }
  const production =
    '9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d';
  const result = inspect({
    ...valid,
    expected: production,
    signing: v2.replace(signer, production),
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Production signing identity is forbidden/);
});

test('a rejected signer preserves public diagnostics without exporting an unverified APK', () => {
  const result = spawnSync(
    'python3',
    [
      '-B',
      '-c',
      `
import hashlib, importlib.util, json, os, pathlib, tempfile, zipfile
from unittest.mock import patch
spec = importlib.util.spec_from_file_location('preview', ${JSON.stringify(script)})
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
with tempfile.TemporaryDirectory() as directory:
    root = pathlib.Path(directory)
    module.__file__ = str(root / 'v3/scripts/verify-android-preview.py')
    apk = root / 'apps/universal/android/app/build/outputs/apk/release/app-release.apk'
    apk.parent.mkdir(parents=True)
    with zipfile.ZipFile(apk, 'w') as archive:
        archive.writestr('assets/index.android.bundle', 'synthetic')
        archive.writestr('lib/arm64-v8a/libapp.so', 'synthetic')
        archive.writestr('lib/x86_64/libapp.so', 'synthetic')
    signing = 'V3.0 Signer: certificate SHA-256 digest: ' + 'c' * 64 + '\\n'
    def output(command, **kwargs):
        if command[0].endswith('/apksigner'): return signing
        if command[0].endswith('/aapt'): return ${JSON.stringify(valid.badging)}
        if command[0] == 'keytool': return b'synthetic-public-certificate'
        if command[0] == 'git': return 'a' * 40 + '\\n'
        raise AssertionError(command)
    with patch.dict(os.environ, {'ANDROID_HOME': str(root / 'sdk'), 'V3_ANDROID_BUILD_TOOLS': '37.0.0'}), patch.object(module.subprocess, 'check_output', side_effect=output):
        try:
            module.main()
        except ValueError as error:
            assert 'generated development keystore' in str(error)
        else:
            raise AssertionError('Mismatched signer passed')
    diagnostics = root / '.tools/v3-ci/android-preview-diagnostics'
    assert (diagnostics / 'signer.txt').read_text() == signing
    assert (diagnostics / 'manifest.txt').read_text() == ${JSON.stringify(valid.badging)}
    expected = json.loads((diagnostics / 'expected-signer.json').read_text())
    assert expected['expectedSignerSha256'] == hashlib.sha256(b'synthetic-public-certificate').hexdigest()
    assert expected['sourceCommit'] == 'a' * 40
    assert expected['purpose'] == 'diagnostic-inputs-only-not-preview-acceptance'
    assert not (root / 'apps/universal/dist/preview').exists()
`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
});

test('Build-Tools 37 label cannot admit the production signer', () => {
  const production =
    '9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d';
  const result = inspect({
    ...valid,
    expected: production,
    signing: `V3.0 Signer: certificate SHA-256 digest: ${production}\n`,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Production signing identity is forbidden/);
});

test('preview gate rejects a production package, debuggable binary and unrelated signer', () => {
  for (const patch of [
    {
      badging: valid.badging.replace(
        'in.sghomes.businessos.v3development',
        'com.propulse.businessos',
      ),
    },
    { badging: valid.badging + 'application-debuggable\n' },
    { signing: `Signer #1 certificate SHA-256 digest: ${'c'.repeat(64)}\n` },
    {
      signing:
        valid.signing + `Signer #2 certificate SHA-256 digest: ${signer}\n`,
    },
  ])
    assert.notEqual(inspect({ ...valid, ...patch }).status, 0);
});

test('preview gate refuses the retained production signer even when offered as the expected certificate', () => {
  const production =
    '9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d';
  const result = inspect({
    ...valid,
    expected: production,
    signing: `Signer #1 certificate SHA-256 digest: ${production}\n`,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Production signing identity is forbidden/);
});

test('preview gate requires a nonempty embedded bundle and native code for both architectures', () => {
  for (const entries of [
    valid.entries.slice(1),
    valid.entries.map((entry) => ({
      ...entry,
      size: entry.name.startsWith('assets/') ? 0 : entry.size,
    })),
    valid.entries.filter((entry) => !entry.name.startsWith('lib/arm64-v8a/')),
    valid.entries.filter((entry) => !entry.name.startsWith('lib/x86_64/')),
    [...valid.entries, valid.entries[0]],
  ])
    assert.notEqual(inspect({ ...valid, entries }).status, 0);
});
