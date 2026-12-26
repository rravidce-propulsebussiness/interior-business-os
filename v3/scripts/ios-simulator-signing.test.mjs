import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  configureGeneratedSimulator,
  loadExpoProjectTools,
  mergeSimulatorEntitlements,
  planSimulatorSigning,
  simulatorBuildSettings,
  SIMULATOR_BUNDLE_ID,
  SIMULATOR_ENTITLEMENTS,
} from './ios-simulator-signing.mjs';

const tools = loadExpoProjectTools(
  fileURLToPath(new URL('../../apps/universal/', import.meta.url)),
);
const ids = Object.fromEntries(
  [
    'project',
    'app',
    'library',
    'group',
    'appList',
    'libraryList',
    'projectList',
    'appDebug',
    'appRelease',
    'libraryRelease',
    'projectRelease',
  ].map((name, index) => [name, 'A' + index.toString(16).padStart(23, '0')]),
);

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'business-os-ios-signing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ios = path.join(root, 'ios');
  const projectFile = path.join(ios, 'Preview.xcodeproj', 'project.pbxproj');
  const source = path.join(ios, 'App', 'App.entitlements');
  const copy = path.join(ios, SIMULATOR_ENTITLEMENTS);
  mkdirSync(path.dirname(projectFile), { recursive: true });
  mkdirSync(path.dirname(source), { recursive: true });
  writeFileSync(
    path.join(root, 'app.json'),
    JSON.stringify({
      expo: {
        ios: { bundleIdentifier: SIMULATOR_BUNDLE_ID },
        android: { package: SIMULATOR_BUNDLE_ID },
      },
    }),
  );
  const entitlements = {
    'aps-environment': 'development',
    'com.apple.developer.associated-domains': ['applinks:preview.invalid'],
  };
  writeFileSync(source, tools.plist.build(entitlements));
  const settings = {
    PRODUCT_BUNDLE_IDENTIFIER: SIMULATOR_BUNDLE_ID,
    CODE_SIGN_ENTITLEMENTS: '"App/App.entitlements"',
    CODE_SIGN_STYLE: 'Automatic',
    DEVELOPMENT_TEAM: '""',
    '"CODE_SIGN_IDENTITY[sdk=iphoneos*]"': '"Apple Development"',
  };
  const configuration = (name, buildSettings) => ({
    isa: 'XCBuildConfiguration',
    name,
    buildSettings,
  });
  const configurationList = (names) => ({
    isa: 'XCConfigurationList',
    buildConfigurations: names.map((name) => ({
      value: ids[name],
      comment: name === 'appDebug' ? 'Debug' : 'Release',
    })),
    defaultConfigurationIsVisible: 0,
    defaultConfigurationName: 'Release',
  });
  const project = tools.xcode.project(projectFile);
  project.hash = {
    headComment: '!$*UTF8*$!',
    project: {
      archiveVersion: 1,
      classes: {},
      objectVersion: 54,
      objects: {
        PBXProject: {
          [ids.project]: {
            isa: 'PBXProject',
            buildConfigurationList: ids.projectList,
            mainGroup: ids.group,
            targets: [
              { value: ids.app, comment: 'Preview' },
              { value: ids.library, comment: 'Helper' },
            ],
          },
        },
        PBXNativeTarget: {
          [ids.app]: {
            isa: 'PBXNativeTarget',
            name: 'Preview',
            buildConfigurationList: ids.appList,
            productType: '"com.apple.product-type.application"',
          },
          [ids.library]: {
            isa: 'PBXNativeTarget',
            name: 'Helper',
            buildConfigurationList: ids.libraryList,
            productType: '"com.apple.product-type.framework"',
          },
        },
        PBXGroup: {
          [ids.group]: {
            isa: 'PBXGroup',
            children: [],
            sourceTree: '"<group>"',
          },
        },
        XCConfigurationList: {
          [ids.appList]: configurationList(['appDebug', 'appRelease']),
          [ids.libraryList]: configurationList(['libraryRelease']),
          [ids.projectList]: configurationList(['projectRelease']),
        },
        XCBuildConfiguration: {
          [ids.appDebug]: configuration('Debug', structuredClone(settings)),
          [ids.appRelease]: configuration('Release', structuredClone(settings)),
          [ids.libraryRelease]: configuration('Release', {
            CODE_SIGNING_ALLOWED: 'NO',
          }),
          [ids.projectRelease]: configuration('Release', {
            SDKROOT: 'iphoneos',
          }),
        },
      },
      rootObject: ids.project,
    },
  };
  writeFileSync(projectFile, project.writeSync());
  return {
    root,
    source,
    copy,
    projectFile,
    entitlements,
    read: () => tools.IOSConfig.XcodeUtils.getPbxproj(root),
    write: (value) => writeFileSync(projectFile, value.writeSync()),
  };
}

function expectRejected(f) {
  const before = readFileSync(f.projectFile, 'utf8');
  assert.throws(() => configureGeneratedSimulator(f.root, tools));
  assert.equal(readFileSync(f.projectFile, 'utf8'), before);
  assert.equal(existsSync(f.copy), false);
}

test('real Xcode round trip changes only Release simulator settings', (t) => {
  const f = fixture(t);
  const expected = f.read().hash.project;
  const source = readFileSync(f.source, 'utf8');
  const result = configureGeneratedSimulator(f.root, tools);
  Object.assign(
    expected.objects.XCBuildConfiguration[ids.appRelease].buildSettings,
    simulatorBuildSettings(),
  );
  assert.deepEqual(f.read().hash.project, expected);
  assert.equal(readFileSync(f.source, 'utf8'), source);
  const copied = { ...tools.plist.parse(readFileSync(f.copy, 'utf8')) };
  assert.deepEqual(copied, {
    ...f.entitlements,
    'application-identifier': SIMULATOR_BUNDLE_ID,
    'keychain-access-groups': [SIMULATOR_BUNDLE_ID],
  });
  assert.deepEqual(result, {
    configured: true,
    bundleIdentifier: SIMULATOR_BUNDLE_ID,
    configuration: 'Release',
    platform: 'iphonesimulator',
    signing: 'ad-hoc',
    productionSigningConfigured: false,
  });
});

test('repeated configuration preserves all source and copied bytes', (t) => {
  const f = fixture(t);
  configureGeneratedSimulator(f.root, tools);
  const project = readFileSync(f.projectFile, 'utf8');
  const copy = readFileSync(f.copy, 'utf8');
  const source = readFileSync(f.source, 'utf8');
  configureGeneratedSimulator(f.root, tools);
  assert.equal(readFileSync(f.projectFile, 'utf8'), project);
  assert.equal(readFileSync(f.copy, 'utf8'), copy);
  assert.equal(readFileSync(f.source, 'utf8'), source);
});

test('production app configuration is rejected before writes', (t) => {
  const f = fixture(t);
  writeFileSync(
    path.join(f.root, 'app.json'),
    JSON.stringify({
      expo: {
        ios: { bundleIdentifier: 'com.propulse.businessos' },
        android: { package: SIMULATOR_BUNDLE_ID },
      },
    }),
  );
  expectRejected(f);
});

test('ambiguous application targets are rejected without mutation', (t) => {
  const f = fixture(t);
  const project = f.read();
  project.hash.project.objects.PBXNativeTarget[ids.library].productType =
    '"com.apple.product-type.application"';
  f.write(project);
  expectRejected(f);
});

test('missing Release configuration is rejected without mutation', (t) => {
  const f = fixture(t);
  const project = f.read();
  project.hash.project.objects.XCBuildConfiguration[ids.appRelease].name =
    'Profile';
  f.write(project);
  expectRejected(f);
});

test('shared application configuration lists are rejected', (t) => {
  const f = fixture(t);
  const project = f.read();
  project.hash.project.objects.PBXProject[ids.project].buildConfigurationList =
    ids.appList;
  f.write(project);
  expectRejected(f);
});

test('shared Release configuration objects are rejected', (t) => {
  const f = fixture(t);
  const project = f.read();
  project.hash.project.objects.XCConfigurationList[
    ids.libraryList
  ].buildConfigurations.push({ value: ids.appRelease, comment: 'Release' });
  f.write(project);
  expectRejected(f);
});

test('uncommented shared Release references are rejected', (t) => {
  const f = fixture(t);
  const project = f.read();
  project.hash.project.objects.XCConfigurationList[
    ids.libraryList
  ].buildConfigurations.push(ids.appRelease);
  f.write(project);
  const references =
    f.read().hash.project.objects.XCConfigurationList[ids.libraryList]
      .buildConfigurations;
  assert.equal(references.at(-1), ids.appRelease);
  expectRejected(f);
});

test('conditional production bundle identities are rejected', (t) => {
  const f = fixture(t);
  const project = f.read();
  project.hash.project.objects.XCBuildConfiguration[
    ids.appRelease
  ].buildSettings['"PRODUCT_BUNDLE_IDENTIFIER[sdk=iphonesimulator*]"'] =
    'com.propulse.businessos';
  f.write(project);
  expectRejected(f);
});

test('conflicting simulator signing settings are rejected', (t) => {
  const f = fixture(t);
  const project = f.read();
  project.hash.project.objects.XCBuildConfiguration[
    ids.appRelease
  ].buildSettings['"CODE_SIGNING_ALLOWED[sdk=iphonesimulator*]"'] = 'NO';
  f.write(project);
  expectRejected(f);
});

test('escaping, macro and malformed entitlement paths are rejected', (t) => {
  const f = fixture(t);
  for (const source of [
    '../outside.entitlements',
    '/outside.entitlements',
    '$(SRCROOT)/App.entitlements',
    'App/./App.entitlements',
    'App//App.entitlements',
    'App/App.plist',
  ]) {
    const project = f.read();
    project.hash.project.objects.XCBuildConfiguration[
      ids.appRelease
    ].buildSettings.CODE_SIGN_ENTITLEMENTS = '"' + source + '"';
    f.write(project);
    expectRejected(f);
  }
});

test('source entitlement symlinks are rejected and not overwritten', (t) => {
  const f = fixture(t);
  const outside = path.join(f.root, 'outside.entitlements');
  const original = readFileSync(f.source, 'utf8');
  writeFileSync(outside, original);
  rmSync(f.source);
  symlinkSync(outside, f.source);
  expectRejected(f);
  assert.equal(readFileSync(outside, 'utf8'), original);
});

test('oversized and non-dictionary entitlements are rejected', (t) => {
  const f = fixture(t);
  for (const invalid of [
    ' '.repeat(64 * 1024 + 1),
    tools.plist.build(['unexpected']),
    tools.plist.build('unexpected'),
  ]) {
    writeFileSync(f.source, invalid);
    expectRejected(f);
  }
});

test('foreign app, keychain and team entitlements are rejected', (t) => {
  const f = fixture(t);
  for (const entitlement of [
    { 'application-identifier': 'foreign.app' },
    { 'com.apple.application-identifier': 'foreign.app' },
    { 'keychain-access-groups': ['foreign.app'] },
    { 'keychain-access-groups': [SIMULATOR_BUNDLE_ID, 'foreign.app'] },
    { 'com.apple.developer.team-identifier': 'EXAMPLE' },
  ]) {
    writeFileSync(f.source, tools.plist.build(entitlement));
    expectRejected(f);
  }
});

test('matching identity and unrelated capabilities are preserved', () => {
  const original = {
    'application-identifier': SIMULATOR_BUNDLE_ID,
    'com.apple.application-identifier': SIMULATOR_BUNDLE_ID,
    'keychain-access-groups': [SIMULATOR_BUNDLE_ID],
    'aps-environment': 'development',
  };
  const before = structuredClone(original);
  assert.deepEqual(mergeSimulatorEntitlements(original), before);
  assert.deepEqual(original, before);
});

test('an existing altered CI copy is rejected without replacing it', (t) => {
  const f = fixture(t);
  const before = readFileSync(f.projectFile, 'utf8');
  writeFileSync(f.copy, 'unrelated fixture');
  assert.throws(() => configureGeneratedSimulator(f.root, tools));
  assert.equal(readFileSync(f.copy, 'utf8'), 'unrelated fixture');
  assert.equal(readFileSync(f.projectFile, 'utf8'), before);
});

test('a CI copy symlink cannot write through to another file', (t) => {
  const f = fixture(t);
  const outside = path.join(f.root, 'outside.entitlements');
  writeFileSync(outside, 'do not overwrite');
  symlinkSync(outside, f.copy);
  const before = readFileSync(f.projectFile, 'utf8');
  assert.throws(() => configureGeneratedSimulator(f.root, tools));
  assert.equal(readFileSync(outside, 'utf8'), 'do not overwrite');
  assert.equal(readFileSync(f.projectFile, 'utf8'), before);
});

test('planning is pure and every new key is simulator-qualified', (t) => {
  const f = fixture(t);
  const project = f.read();
  const before = f.read().hash;
  const plan = planSimulatorSigning(project, 'Preview');
  assert.deepEqual(project.hash, before);
  assert.equal(plan.source, 'App/App.entitlements');
  assert.ok(
    Object.keys(plan.settings).every((key) =>
      /^"[A-Z_]+\[sdk=iphonesimulator\*\]"$/.test(key),
    ),
  );
  for (const [key, value] of [
    ['CODE_SIGNING_ALLOWED', 'YES'],
    ['CODE_SIGNING_REQUIRED', 'YES'],
    ['CODE_SIGN_IDENTITY', '"-"'],
    ['CODE_SIGN_STYLE', 'Manual'],
    ['CODE_SIGN_INJECT_BASE_ENTITLEMENTS', 'YES'],
    ['DEVELOPMENT_TEAM', '""'],
  ]) {
    assert.equal(plan.settings['"' + key + '[sdk=iphonesimulator*]"'], value);
  }
  assert.equal(
    plan.settings['"PROVISIONING_PROFILE[sdk=iphonesimulator*]"'],
    '""',
  );
});
