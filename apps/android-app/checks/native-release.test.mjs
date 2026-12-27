import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { selectNativeRelease } from './native-release.mjs';

const release = { code: 38, run: 51_039_489_457 };

test('existing hosted manifests continue to select the tested Original APK', () => {
  assert.deepEqual(selectNativeRelease({ code: '37', run: release.run }), {
    code: 37,
    run: release.run,
    mode: 'hosted',
    installedCode: null,
    artifact: 'original-release-unsigned.apk',
  });
});

test('workspace and forward recovery select their own unsigned build', () => {
  assert.equal(
    selectNativeRelease({ ...release, mode: 'workspace', installedCode: 36 })
      .artifact,
    'original-workspace-38-unsigned.apk',
  );
  assert.equal(
    selectNativeRelease({ ...release, mode: 'workspace', installedCode: 37 })
      .artifact,
    'original-workspace-38-unsigned.apk',
  );
  assert.deepEqual(
    selectNativeRelease({
      ...release,
      code: 39,
      mode: 'recovery',
      installedCode: 38,
    }),
    {
      code: 39,
      run: release.run,
      mode: 'recovery',
      installedCode: 38,
      artifact: 'original-recovery-39-unsigned.apk',
    },
  );
});

test('migration requires an explicit supported mode and increasing Android code', () => {
  for (const invalid of [
    { mode: 'workspace' },
    { mode: 'workspace', installedCode: 38 },
    { mode: 'workspace', installedCode: 39 },
    { mode: 'workspace', code: 37, installedCode: 36 },
    { mode: 'recovery', installedCode: 37 },
    { mode: 'hosted', installedCode: 37 },
    { installedCode: 37 },
    { mode: 'stable', installedCode: 31 },
    { mode: 'validation', installedCode: 37 },
    { mode: '../workspace', installedCode: 37 },
    { mode: null },
  ])
    assert.throws(() => selectNativeRelease({ ...release, ...invalid }));
});

test('unsafe numbers and selector text cannot become artifact paths or workflow output', () => {
  for (const field of ['code', 'run', 'installedCode']) {
    for (const value of [
      '',
      0,
      -1,
      1.5,
      '038',
      '38\nNATIVE_MODE=hosted',
      '../38',
      '1e3',
      true,
      [],
      null,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      assert.throws(() =>
        selectNativeRelease({
          ...release,
          mode: 'workspace',
          installedCode: 37,
          [field]: value,
        }),
      );
  }
  assert.throws(() => selectNativeRelease({ ...release, code: 2_100_000_001 }));
  for (const value of [null, [], 'workspace'])
    assert.throws(() => selectNativeRelease(value));
});

test('command output contains the validated selector and omits signed patch bytes', () => {
  const folder = mkdtempSync(join(tmpdir(), 'native-release-'));
  try {
    const manifest = join(folder, 'native.json');
    writeFileSync(
      manifest,
      JSON.stringify({
        ...release,
        mode: 'workspace',
        installedCode: 37,
        patch: 'synthetic-private-working-content',
        artifact: '../../untrusted.apk',
      }),
    );
    const output = execFileSync(
      process.execPath,
      [new URL('./native-release.mjs', import.meta.url).pathname, manifest],
      { encoding: 'utf8' },
    );
    assert.equal(
      JSON.parse(output).artifact,
      'original-workspace-38-unsigned.apk',
    );
    assert.doesNotMatch(output, /synthetic-private|untrusted/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
