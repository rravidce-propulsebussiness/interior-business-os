import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** These are repository package IDs, not Gradle compileSdk values. Google
 * publishes API 37's base platform as android-37.0; AGP 9.2.1 maps integer 37
 * to that same platform hash. Unknown future SDKs require another review.
 * Sources: https://dl.google.com/android/repository/repository2-4.xml and
 * https://developer.android.com/build/releases/agp-9-2-0-release-notes */
const reviewedPlatforms = new Map([['37', '37.0']]);

export function androidSdkRequirements(source) {
  function version(name) {
    const value = source.match(
      new RegExp(`^${name} = "([0-9]+(?:\\.[0-9]+)*)"$`, 'm'),
    )?.[1];
    assert.ok(value, `Missing locked React Native Android version: ${name}`);
    return value;
  }
  const compileSdk = version('compileSdk');
  const targetSdk = version('targetSdk');
  const buildTools = version('buildTools');
  const ndk = version('ndkVersion');
  const platformVersion = reviewedPlatforms.get(compileSdk);
  assert.ok(
    platformVersion,
    `Review Google's platform package ID for compileSdk ${compileSdk}; do not guess or lower the SDK`,
  );
  assert.ok(Number(targetSdk) <= Number(compileSdk));
  assert.equal(buildTools.split('.')[0], compileSdk);
  const platformPackage = `platforms;android-${platformVersion}`;
  const packages = `platform-tools ${platformPackage} build-tools;${buildTools} ndk;${ndk}`;
  return {
    compileSdk,
    targetSdk,
    platformVersion,
    platformPackage,
    buildTools,
    ndk,
    commandLineToolsBuild: '17093898',
    commandLineToolsVersion: '24.0',
    packages,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const requirements = androidSdkRequirements(
    readFileSync(
      'apps/universal/node_modules/react-native/gradle/libs.versions.toml',
      'utf8',
    ),
  );
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `packages=${requirements.packages}\ncmdlineToolsBuild=${requirements.commandLineToolsBuild}\n`,
    );
  if (process.env.GITHUB_ENV)
    appendFileSync(
      process.env.GITHUB_ENV,
      `V3_ANDROID_BUILD_TOOLS=${requirements.buildTools}\n`,
    );
  console.log(JSON.stringify(requirements));
}
