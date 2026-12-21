import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Exercise Gradle's real configuration loader without reading real credentials
// or replacing a developer's local google-services.json.
const directory = mkdtempSync(join(tmpdir(), 'business-os-firebase-check-'));
const keys = [
  'FCM_ANDROID_APP_ID',
  'FCM_ANDROID_PROJECT_ID',
  'FCM_ANDROID_SENDER_ID',
  'FCM_ANDROID_API_KEY',
];
const fixture = (overrides = {}) => ({
  project_info: { project_number: '123456789012', project_id: 'build-check' },
  client: [
    {
      client_info: {
        mobilesdk_app_id: '1:123456789012:android:abcdef123456',
        android_client_info: { package_name: 'com.propulse.businessos.stable' },
      },
      api_key: [{ current_key: 'synthetic_build_check_key' }],
    },
  ],
  ...overrides,
});

function check(name, config, expectedError, options = {}) {
  const path = join(directory, 'google-services.json');
  writeFileSync(path, JSON.stringify(config));
  const result = spawnSync(
    process.env.GRADLE_BIN || 'gradle',
    [
      '--offline',
      '--daemon',
      '--console=plain',
      '-q',
      `-PgoogleServicesFile=${path}`,
      `-PbusinessOsCompileOnly=${options.compileOnly === true}`,
      ':hybrid:preBuild',
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...Object.fromEntries(keys.map((key) => [key, ''])),
        ...options.env,
      },
    },
  );
  if (result.error) throw result.error;
  if (expectedError) {
    assert.notEqual(result.status, 0, `${name} unexpectedly built`);
    assert.match(result.stderr + result.stdout, expectedError, name);
  } else {
    assert.equal(result.status, 0, `${name}\n${result.stderr}`);
  }
  console.log(`Passed: ${name}`);
}

try {
  check('matching Android configuration', fixture());
  const empty = fixture({
    project_info: {},
    client: [
      {
        client_info: {
          android_client_info: {
            package_name: 'com.propulse.businessos.stable',
          },
        },
      },
    ],
  });
  check(
    'normal APK cannot omit Firebase',
    empty,
    /Cannot build the Business OS APK/,
  );
  check('explicit build check can compile without Firebase', empty, null, {
    compileOnly: true,
  });
  const wrongPackage = fixture();
  wrongPackage.client[0].client_info.android_client_info.package_name =
    'com.example.unrelated';
  check(
    'unrelated Android client is rejected',
    wrongPackage,
    /exactly one Android client/,
  );
  check(
    'partial environment cannot mix Firebase projects',
    fixture(),
    /all four FCM_ANDROID_/,
    { env: { FCM_ANDROID_PROJECT_ID: 'different-project' } },
  );
  const wrongSender = fixture();
  wrongSender.project_info.project_number = '999999999999';
  check('mismatched sender is rejected', wrongSender, /same project/);
  check(
    'server service account is rejected',
    { type: 'service_account' },
    /never a server service-account/,
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
