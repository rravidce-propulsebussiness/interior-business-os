import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
