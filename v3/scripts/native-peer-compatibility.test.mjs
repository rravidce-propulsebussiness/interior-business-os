import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const appPath = fileURLToPath(
  new URL('../../apps/universal/package.json', import.meta.url),
);
const app = createRequire(appPath);
const manifest = JSON.parse(readFileSync(appPath, 'utf8'));
const expoPath = app.resolve('expo/package.json');
const expo = createRequire(expoPath);
const cli = createRequire(expo.resolve('@expo/cli/package.json'));
const semver = cli('semver');
const expected = JSON.parse(
  readFileSync(
    path.join(path.dirname(expoPath), 'bundledNativeModules.json'),
    'utf8',
  ),
);
const core = createRequire(expo.resolve('expo-modules-core/package.json'));
const router = createRequire(app.resolve('expo-router/package.json'));
const installed = (requirePackage, name) =>
  JSON.parse(
    readFileSync(requirePackage.resolve(`${name}/package.json`), 'utf8'),
  );

test('native Router peers are explicit SDK-compatible dependencies in the shared lock', () => {
  for (const name of [
    'react-native-worklets',
    'react-native-reanimated',
    'react-native-gesture-handler',
  ]) {
    const pinned = manifest.dependencies[name];
    assert.ok(semver.valid(pinned), `${name} needs an explicit exact version`);
    assert.ok(
      semver.satisfies(pinned, expected[name]),
      `${name} differs from the installed Expo SDK requirement`,
    );
    assert.equal(installed(app, name).version, pinned);
    assert.equal(
      installed(router, name).version,
      pinned,
      `Router resolves a hidden incompatible ${name}`,
    );
  }
});

test('Expo native core and Reanimated resolve the same supported Worklets ABI', () => {
  const worklets = installed(app, 'react-native-worklets').version;
  assert.equal(installed(core, 'react-native-worklets').version, worklets);
  const reanimated = createRequire(
    app.resolve('react-native-reanimated/package.json'),
  );
  const metadata = installed(app, 'react-native-reanimated');
  assert.equal(
    installed(reanimated, 'react-native-worklets').version,
    worklets,
  );
  assert.ok(
    semver.satisfies(
      worklets,
      metadata.peerDependencies['react-native-worklets'],
    ),
  );
});
