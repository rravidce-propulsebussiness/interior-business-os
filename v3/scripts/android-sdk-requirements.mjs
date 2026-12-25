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
const packages = `platform-tools platforms;android-${compileSdk} build-tools;${buildTools} ndk;${ndk}`;
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `packages=${packages}\n`);
if (process.env.GITHUB_ENV)
  appendFileSync(
    process.env.GITHUB_ENV,
    `V3_ANDROID_BUILD_TOOLS=${buildTools}\n`,
  );
console.log(JSON.stringify({ compileSdk, buildTools, ndk, packages }));
