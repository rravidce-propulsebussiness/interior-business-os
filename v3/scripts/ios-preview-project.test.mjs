import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// Reuse the parser already required by the pinned Expo toolchain. This is a
// project-format/configuration gate, not a substitute for Xcode compilation.
const appRequire = createRequire(
  new URL('../../apps/universal/package.json', import.meta.url),
);
const expoRequire = createRequire(appRequire.resolve('expo/package.json'));
const xcode = createRequire(expoRequire.resolve('@expo/config-plugins'))(
  'xcode',
);
const projectUrl = new URL(
  '../tests/ios/BusinessOSPreviewRuntime.xcodeproj/project.pbxproj',
  import.meta.url,
);

function unquote(value) {
  return typeof value === 'string' ? value.replace(/^"|"$/g, '') : value;
}

test('the parsed iOS acceptance project builds only its isolated UI test bundle', () => {
  const parsed = xcode.project(fileURLToPath(projectUrl)).parseSync()
    .hash.project;
  const objects = new Map();
  for (const [key, value] of Object.entries(parsed.objects)) {
    if (value?.isa) objects.set(key, value);
    else if (value && typeof value === 'object')
      for (const [id, object] of Object.entries(value))
        if (object?.isa) objects.set(id, object);
  }
  const targets = [...objects].filter(
    ([, value]) => value.isa === 'PBXNativeTarget',
  );
  assert.equal(targets.length, 1);
  const [id, target] = targets[0];
  assert.equal(
    unquote(target.productType),
    'com.apple.product-type.bundle.ui-testing',
  );
  assert.deepEqual(target.dependencies, []);
  assert.equal(target.name, 'BusinessOSPreviewRuntime');
  assert.deepEqual(objects.get(parsed.rootObject).targets, [id]);
  const configs = objects
    .get(target.buildConfigurationList)
    .buildConfigurations.map((key) => objects.get(key));
  assert.equal(configs.length, 1);
  assert.equal(configs[0].name, 'Release');
  assert.equal(configs[0].buildSettings.CODE_SIGNING_ALLOWED, 'NO');
  assert.equal(configs[0].buildSettings.CODE_SIGNING_REQUIRED, 'NO');
  assert.equal(configs[0].buildSettings.SDKROOT, 'iphonesimulator');
  assert.equal(
    configs[0].buildSettings.PRODUCT_BUNDLE_IDENTIFIER,
    'in.sghomes.businessos.preview.runtime',
  );
  assert.equal(configs[0].buildSettings.TEST_HOST, undefined);
  assert.equal(configs[0].buildSettings.TEST_TARGET_NAME, undefined);
  const phases = target.buildPhases.map((key) => objects.get(key));
  assert.deepEqual(
    phases.map((phase) => phase.isa),
    ['PBXSourcesBuildPhase', 'PBXFrameworksBuildPhase'],
  );
  const sourceFiles = phases[0].files.map((key) =>
    objects.get(objects.get(key).fileRef),
  );
  assert.equal(sourceFiles.length, 1);
  assert.equal(sourceFiles[0].path, 'StandalonePreviewTests.swift');
  assert.ok(existsSync(new URL('../StandalonePreviewTests.swift', projectUrl)));
  const checkReferences = (value) => {
    if (typeof value === 'string' && /^[A-F0-9]{24}$/.test(value))
      assert.ok(
        objects.has(value),
        `Unresolved Xcode project reference ${value}`,
      );
    else if (Array.isArray(value)) value.forEach(checkReferences);
    else if (value && typeof value === 'object')
      Object.values(value).forEach(checkReferences);
  };
  [...objects.values()].forEach(checkReferences);
});
