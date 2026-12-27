import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { androidSdkRequirements } from './android-sdk-requirements.mjs';

const source = readFileSync(
  'apps/universal/node_modules/react-native/gradle/libs.versions.toml',
  'utf8',
);
const requirements = androidSdkRequirements(source);

test('locked SDK 37 uses the official 37.0 package without changing compile or target SDK', () => {
  assert.equal(requirements.compileSdk, '37');
  assert.equal(requirements.targetSdk, '36');
  assert.equal(requirements.platformPackage, 'platforms;android-37.0');
  assert.equal(requirements.buildTools, '37.0.0');
  assert.equal(requirements.commandLineToolsBuild, '17093898');
  assert.equal(requirements.commandLineToolsVersion, '24.0');
  assert.ok(
    requirements.packages.split(' ').includes('platforms;android-37.0'),
  );
  assert.ok(!requirements.packages.split(' ').includes('platforms;android-37'));
});

test('an unreviewed SDK upgrade, missing lock metadata or implicit downgrade fails before SDK setup', () => {
  assert.throws(
    () =>
      androidSdkRequirements(
        source.replace('compileSdk = "37"', 'compileSdk = "38"'),
      ),
    /Review Google's platform package ID/,
  );
  assert.throws(
    () =>
      androidSdkRequirements(
        source.replace('compileSdk = "37"', 'compileSdk = "36"'),
      ),
    /Review Google's platform package ID/,
  );
  assert.throws(
    () => androidSdkRequirements(source.replace('compileSdk = "37"', '')),
    /Missing locked React Native/,
  );
});

const platform =
  'AndroidVersion.ApiLevel=37.0\nAndroidVersion.PreviewSdkInt=0\nAndroidVersion.CodeName=\nAndroidVersion.BetaVersion=\nAndroidVersion.IsBaseSdk=true\nPlatform.MinToolsRev=22\n';
const metadata = {
  platform,
  platformPackage:
    '<repository><localPackage path="platforms;android-37.0"><type-details><api-level>37.0</api-level></type-details></localPackage></repository>',
  buildTools: 'Pkg.Revision=37.0.0\n',
  ndk: `Pkg.Revision=${requirements.ndk}\n`,
  commandLineTools: 'Pkg.Revision=24.0\nPkg.Path=cmdline-tools;24.0\n',
};
function verify(value) {
  return spawnSync(
    'python3',
    [
      '-B',
      '-c',
      `
import importlib.util,json,sys
spec=importlib.util.spec_from_file_location('sdk_guard','v3/scripts/verify-android-sdk.py')
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
value=json.load(sys.stdin)
print(json.dumps(module.validate_metadata(value['requirements'],value['metadata'])))
`,
    ],
    {
      input: JSON.stringify({ requirements, metadata: value }),
      encoding: 'utf8',
    },
  );
}

test('installed stable base SDK metadata must match the locked native dependencies', () => {
  const result = verify(metadata);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).verified, true);
});

test('installed wrong, preview, aliased or outdated SDK metadata blocks Gradle', () => {
  const invalid = [
    { ...metadata, platform: platform.replace('ApiLevel=37.0', 'ApiLevel=36') },
    {
      ...metadata,
      platform: platform.replace('PreviewSdkInt=0', 'PreviewSdkInt=1'),
    },
    {
      ...metadata,
      platform: platform.replace('IsBaseSdk=true', 'IsBaseSdk=false'),
    },
    {
      ...metadata,
      platformPackage: metadata.platformPackage.replace(
        'path="platforms;android-37.0"',
        'path="platforms;android-37"',
      ),
    },
    {
      ...metadata,
      platformPackage: metadata.platformPackage.replace(
        '<api-level>37.0',
        '<api-level>37.1',
      ),
    },
    { ...metadata, buildTools: 'Pkg.Revision=36.0.0\n' },
    {
      ...metadata,
      commandLineTools: 'Pkg.Revision=16.0\nPkg.Path=cmdline-tools;16.0\n',
    },
    { ...metadata, ndk: 'Pkg.Revision=28.0.0\n' },
  ];
  for (const value of invalid) assert.notEqual(verify(value).status, 0);
});
