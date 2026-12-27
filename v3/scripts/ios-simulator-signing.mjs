import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SIMULATOR_BUNDLE_ID = 'in.sghomes.businessos.v3development';
export const SIMULATOR_ENTITLEMENTS = '.business-os-v3-simulator.entitlements';
const SDK = '[sdk=iphonesimulator*]';
const MAX_PROJECT_BYTES = 4 * 1024 * 1024;
const MAX_ENTITLEMENT_BYTES = 64 * 1024;
const APPLICATION_TYPE = 'com.apple.product-type.application';

function unquote(value) {
  assert.equal(typeof value, 'string', 'Expected a generated Xcode string');
  return value.startsWith('"') && value.endsWith('"')
    ? value.slice(1, -1)
    : value;
}

function referenceId(reference) {
  return typeof reference === 'string' ? reference : reference?.value;
}

function entries(section) {
  assert.ok(section && typeof section === 'object', 'Missing Xcode section');
  return Object.entries(section).filter(([key]) => !key.endsWith('_comment'));
}

function readRegular(file, maximum) {
  const stat = lstatSync(file);
  assert.ok(
    stat.isFile() && !stat.isSymbolicLink() && stat.size <= maximum,
    'Expected a bounded generated regular file',
  );
  return readFileSync(file, 'utf8');
}

function isRelativePart(part) {
  return /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..';
}

function confinedFile(root, relative) {
  assert.ok(
    typeof relative === 'string' &&
      relative.length <= 256 &&
      relative.endsWith('.entitlements') &&
      relative.split('/').length <= 8 &&
      relative.split('/').every(isRelativePart),
    'Expected a relative generated entitlement file',
  );
  let current = root;
  const parts = relative.split('/');
  parts.forEach((part, index) => {
    current = path.join(current, part);
    const stat = lstatSync(current);
    assert.ok(
      !stat.isSymbolicLink() &&
        (index === parts.length - 1 ? stat.isFile() : stat.isDirectory()),
      'Generated entitlement paths must not contain links',
    );
  });
  return current;
}

export function simulatorBuildSettings() {
  return Object.fromEntries(
    Object.entries({
      CODE_SIGNING_ALLOWED: 'YES',
      CODE_SIGNING_REQUIRED: 'YES',
      CODE_SIGN_IDENTITY: '"-"',
      CODE_SIGN_STYLE: 'Manual',
      AD_HOC_CODE_SIGNING_ALLOWED: 'YES',
      CODE_SIGN_INJECT_BASE_ENTITLEMENTS: 'YES',
      DEVELOPMENT_TEAM: '""',
      PROVISIONING_PROFILE: '""',
      PROVISIONING_PROFILE_SPECIFIER: '""',
      CODE_SIGN_ENTITLEMENTS: '"' + SIMULATOR_ENTITLEMENTS + '"',
    }).map(([key, value]) => ['"' + key + SDK + '"', value]),
  );
}

export function planSimulatorSigning(project, projectName) {
  const objects = project.hash?.project?.objects;
  assert.ok(objects, 'Missing generated Xcode project');
  const targets = entries(objects.PBXNativeTarget).filter(
    ([, target]) => unquote(target.productType) === APPLICATION_TYPE,
  );
  assert.equal(targets.length, 1, 'Expected one generated application target');
  const [, target] = targets[0];
  assert.equal(
    unquote(target.name),
    projectName,
    'Application target mismatch',
  );
  const listId = target.buildConfigurationList;
  const list = objects.XCConfigurationList?.[listId];
  assert.ok(Array.isArray(list?.buildConfigurations), 'Missing configurations');
  assert.equal(
    Object.values(objects)
      .flatMap((section) => entries(section))
      .filter(([, item]) => item.buildConfigurationList === listId).length,
    1,
    'Application configuration list must not be shared',
  );
  const configurations = list.buildConfigurations.map((reference) => {
    const value = referenceId(reference);
    const configuration = objects.XCBuildConfiguration?.[value];
    assert.equal(configuration?.isa, 'XCBuildConfiguration');
    assert.equal(
      unquote(configuration.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER),
      SIMULATOR_BUNDLE_ID,
      'Only the isolated application identifier is permitted',
    );
    for (const [key, entry] of Object.entries(configuration.buildSettings)) {
      if (unquote(key).startsWith('PRODUCT_BUNDLE_IDENTIFIER['))
        assert.equal(
          unquote(entry),
          SIMULATOR_BUNDLE_ID,
          'Conditional application identifiers must remain isolated',
        );
    }
    return [value, configuration];
  });
  const releases = configurations.filter(
    ([, configuration]) => unquote(configuration.name) === 'Release',
  );
  assert.equal(releases.length, 1, 'Expected one application Release config');
  const [releaseId, release] = releases[0];
  assert.equal(
    entries(objects.XCConfigurationList).filter(([, item]) =>
      item.buildConfigurations?.some(
        (reference) => referenceId(reference) === releaseId,
      ),
    ).length,
    1,
    'Application Release config must not be shared',
  );
  const settings = simulatorBuildSettings();
  for (const [key, value] of Object.entries(release.buildSettings)) {
    const name = unquote(key);
    if (!name.includes('[')) continue;
    const base = name.split('[')[0];
    if (!Object.hasOwn(settings, '"' + base + SDK + '"')) continue;
    if (name.includes('sdk=iphoneos')) continue;
    assert.equal(name, base + SDK, 'Unexpected conditional signing setting');
    assert.equal(
      value,
      settings['"' + name + '"'],
      'Conflicting simulator setting',
    );
  }
  const source = unquote(release.buildSettings.CODE_SIGN_ENTITLEMENTS);
  assert.notEqual(
    source,
    SIMULATOR_ENTITLEMENTS,
    'Source entitlement copy required',
  );
  return { release, settings, source };
}

export function mergeSimulatorEntitlements(entitlements) {
  assert.ok(
    entitlements &&
      typeof entitlements === 'object' &&
      !Array.isArray(entitlements) &&
      [null, Object.prototype].includes(Object.getPrototypeOf(entitlements)),
    'Expected an entitlement dictionary',
  );
  for (const key of [
    'application-identifier',
    'com.apple.application-identifier',
  ]) {
    if (Object.hasOwn(entitlements, key))
      assert.equal(
        entitlements[key],
        SIMULATOR_BUNDLE_ID,
        'Conflicting existing application entitlement',
      );
  }
  if (Object.hasOwn(entitlements, 'keychain-access-groups'))
    assert.deepEqual(
      entitlements['keychain-access-groups'],
      [SIMULATOR_BUNDLE_ID],
      'Conflicting existing keychain entitlement',
    );
  assert.ok(
    !Object.hasOwn(entitlements, 'com.apple.developer.team-identifier'),
    'Simulator fixture must not contain a team entitlement',
  );
  return {
    ...entitlements,
    'application-identifier': SIMULATOR_BUNDLE_ID,
    'keychain-access-groups': [SIMULATOR_BUNDLE_ID],
  };
}

export function loadExpoProjectTools(projectRoot) {
  const appRequire = createRequire(path.join(projectRoot, 'package.json'));
  const expoRequire = createRequire(appRequire.resolve('expo/package.json'));
  const pluginRequire = createRequire(
    expoRequire.resolve('@expo/config-plugins/package.json'),
  );
  const plistModule = pluginRequire('@expo/plist');
  return {
    IOSConfig: appRequire('expo/config-plugins').IOSConfig,
    plist: plistModule.default ?? plistModule,
    xcode: pluginRequire('xcode'),
  };
}

/** Configure the isolated generated Release simulator target. Xcode signs
 * during its build; this helper does not invoke codesign or read secrets.
 * Simulator application entitlements are embedded in __TEXT sections.
 */
export function configureGeneratedSimulator(projectRoot, tools) {
  const root = realpathSync(projectRoot);
  const config = JSON.parse(
    readRegular(path.join(root, 'app.json'), MAX_ENTITLEMENT_BYTES),
  );
  assert.equal(config.expo?.ios?.bundleIdentifier, SIMULATOR_BUNDLE_ID);
  assert.equal(config.expo?.android?.package, SIMULATOR_BUNDLE_ID);
  const ios = path.join(root, 'ios');
  const iosStat = lstatSync(ios);
  assert.ok(iosStat.isDirectory() && !iosStat.isSymbolicLink());
  const projects = readdirSync(ios).filter(
    (name) => name.endsWith('.xcodeproj') && name !== 'Pods.xcodeproj',
  );
  assert.equal(
    projects.length,
    1,
    'Expected one generated application project',
  );
  const name = projects[0];
  assert.match(name, /^[A-Za-z0-9_-]+\.xcodeproj$/);
  const projectDirectory = path.join(ios, name);
  const projectStat = lstatSync(projectDirectory);
  assert.ok(projectStat.isDirectory() && !projectStat.isSymbolicLink());
  const projectFile = path.join(projectDirectory, 'project.pbxproj');
  const original = readRegular(projectFile, MAX_PROJECT_BYTES);
  const dependencies = tools ?? loadExpoProjectTools(root);
  const project = dependencies.IOSConfig.XcodeUtils.getPbxproj(root);
  assert.equal(path.resolve(project.filepath), projectFile);
  const plan = planSimulatorSigning(project, name.slice(0, -10));
  const source = confinedFile(ios, plan.source);
  const originalEntitlements = readRegular(source, MAX_ENTITLEMENT_BYTES);
  const merged = mergeSimulatorEntitlements(
    dependencies.plist.parse(originalEntitlements),
  );
  const serialized = dependencies.plist.build(merged);
  assert.ok(Buffer.byteLength(serialized) <= MAX_ENTITLEMENT_BYTES);
  const copy = path.join(ios, SIMULATOR_ENTITLEMENTS);
  try {
    assert.equal(
      readRegular(copy, MAX_ENTITLEMENT_BYTES),
      serialized,
      'Existing simulator entitlement copy differs',
    );
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    writeFileSync(copy, serialized, { flag: 'wx', mode: 0o600 });
  }
  Object.assign(plan.release.buildSettings, plan.settings);
  const updated = project.writeSync();
  assert.ok(Buffer.byteLength(updated) <= MAX_PROJECT_BYTES);
  assert.equal(readRegular(projectFile, MAX_PROJECT_BYTES), original);
  assert.equal(
    readRegular(source, MAX_ENTITLEMENT_BYTES),
    originalEntitlements,
  );
  if (updated !== original) writeFileSync(projectFile, updated);
  return {
    configured: true,
    bundleIdentifier: SIMULATOR_BUNDLE_ID,
    configuration: 'Release',
    platform: 'iphonesimulator',
    signing: 'ad-hoc',
    productionSigningConfigured: false,
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    assert.equal(process.env.GITHUB_ACTIONS, 'true');
    const root = fileURLToPath(
      new URL('../../apps/universal/', import.meta.url),
    );
    console.log(JSON.stringify(configureGeneratedSimulator(root)));
  } catch {
    console.error('Isolated simulator signing configuration failed.');
    process.exitCode = 1;
  }
}
