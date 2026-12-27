import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function verifyDevelopmentConfig(input) {
  const config = input.expo ?? input;
  const packageId = 'in.sghomes.businessos.v3development';
  assert.equal(
    config.android?.package,
    packageId,
    'Android must use the isolated development package',
  );
  assert.equal(
    config.ios?.bundleIdentifier,
    packageId,
    'iOS must use the isolated development bundle',
  );
  assert.equal(
    config.scheme,
    'businessosv3dev',
    'Deep links must remain isolated from installed production apps',
  );
  assert.equal(
    config.android?.allowBackup,
    false,
    'Development databases must not enter Android backup',
  );
  assert.equal(
    config.updates?.enabled,
    false,
    'Unverified builds must not enable a production update channel',
  );
  const sqlite = config.plugins?.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-sqlite',
  );
  assert.equal(
    sqlite?.[1]?.useSQLCipher,
    true,
    'Native builds must explicitly enable SQLCipher',
  );
  return { packageId, productionRelease: false, sqlCipherRequested: true };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  assert.ok(process.argv[2], 'Pass resolved Expo public configuration JSON');
  const result = verifyDevelopmentConfig(
    JSON.parse(readFileSync(process.argv[2], 'utf8')),
  );
  console.log(JSON.stringify(result));
}
