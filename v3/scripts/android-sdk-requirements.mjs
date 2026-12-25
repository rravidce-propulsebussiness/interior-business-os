import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';

const source = readFileSync(
  'apps/universal/node_modules/react-native/gradle/libs.versions.toml',
  'utf8',
);
function version(name) {
  const value = source.match(new RegExp(`^${name} = "([0-9.]+)"$`, 'm'))?.[1];
  assert.ok(value, `Missing locked React Native Android version: ${name}`);
  return value;
}
const compileSdk = version('compileSdk');
const buildTools = version('buildTools');
const ndk = version('ndkVersion');
// Google renamed SDK platform packages starting with API 37 (android-37.0).
const platformPackage =
  Number(compileSdk) >= 37
    ? `platforms;android-${compileSdk}.0`
    : `platforms;android-${compileSdk}`;
const packages = `platform-tools ${platformPackage} build-tools;${buildTools} ndk;${ndk}`;
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `packages=${packages}\n`);
if (process.env.GITHUB_ENV) {
  appendFileSync(
    process.env.GITHUB_ENV,
    `V3_ANDROID_BUILD_TOOLS=${buildTools}\n`,
  );
  appendFileSync(
    process.env.GITHUB_ENV,
    `V3_ANDROID_COMPILE_SDK=${compileSdk}\n`,
  );
}
console.log(JSON.stringify({ compileSdk, platformPackage, buildTools, ndk, packages }));
