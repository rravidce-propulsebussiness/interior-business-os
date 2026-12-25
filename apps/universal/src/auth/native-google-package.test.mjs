import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repository = fileURLToPath(new URL('../../../../', import.meta.url));
const appPath = 'apps/universal';
const modulePath = `${appPath}/modules/business-google-credentials`;
const nativeFiles = [
  `${modulePath}/android/build.gradle`,
  `${modulePath}/android/src/main/AndroidManifest.xml`,
  `${modulePath}/android/src/main/java/com/businessos/googlecredentials/BusinessGoogleCredentialsModule.kt`,
  `${modulePath}/expo-module.config.json`,
  `${modulePath}/ios/BusinessGoogleCredentials.podspec`,
  `${modulePath}/ios/BusinessGoogleCredentialsAppDelegateSubscriber.swift`,
  `${modulePath}/ios/BusinessGoogleCredentialsModule.swift`,
];
let snapshot;
let app;

beforeAll(() => {
  snapshot = mkdtempSync(path.join(tmpdir(), 'businessos-tracked-native-'));
  app = path.join(snapshot, appPath);
  // Every application/module byte comes from HEAD. Ignored local source files
  // cannot make either platform's discovery test pass. Only installed third-party
  // dependencies are reused; no generated native project is needed.
  for (const name of [`${appPath}/package.json`, ...nativeFiles]) {
    const target = path.join(snapshot, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(
      target,
      execFileSync('git', ['show', `HEAD:${name}`], { cwd: repository }),
    );
  }
  symlinkSync(
    path.join(repository, 'node_modules'),
    path.join(snapshot, 'node_modules'),
    'dir',
  );
  symlinkSync(
    path.join(repository, appPath, 'node_modules'),
    path.join(app, 'node_modules'),
    'dir',
  );
});
afterAll(() => {
  if (snapshot) rmSync(snapshot, { recursive: true, force: true });
});

describe('tracked native Google module packaging', () => {
  it('ignores generated projects without ignoring local Android or iOS implementation', () => {
    const result = spawnSync(
      'git',
      ['check-ignore', '--no-index', ...nativeFiles],
      { cwd: repository, encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    const generated = [
      `${appPath}/android/app/build.gradle`,
      `${appPath}/ios/Podfile`,
    ];
    const ignored = execFileSync(
      'git',
      ['check-ignore', '--no-index', ...generated],
      { cwd: repository, encoding: 'utf8' },
    );
    expect(ignored.trim().split('\n')).toEqual(generated);
  });

  it.each(['android', 'apple'])(
    'autolinks %s exclusively from the tracked local module snapshot',
    (platform) => {
      const output = execFileSync(
        process.execPath,
        [
          'node_modules/expo/bin/autolinking',
          'resolve',
          '--platform',
          platform,
          '--json',
        ],
        { cwd: app, encoding: 'utf8', timeout: 20_000 },
      );
      const candidates = JSON.parse(output).modules.filter(
        (module) => module.packageName === 'business-google-credentials',
      );
      expect(candidates).toHaveLength(1);
      const nativeModule = candidates[0];
      if (platform === 'android') {
        expect(nativeModule.projects).toHaveLength(1);
        expect(nativeModule.projects[0].sourceDir).toBe(
          path.join(snapshot, modulePath, 'android'),
        );
        expect(nativeModule.projects[0].modules).toEqual([
          {
            classifier:
              'com.businessos.googlecredentials.BusinessGoogleCredentialsModule',
            name: null,
          },
        ]);
      } else {
        expect(nativeModule.pods).toEqual([
          {
            podName: 'BusinessGoogleCredentials',
            podspecDir: path.join(snapshot, modulePath, 'ios'),
          },
        ]);
        expect(nativeModule.modules).toEqual([
          { name: null, class: 'BusinessGoogleCredentialsModule' },
        ]);
        expect(nativeModule.appDelegateSubscribers).toEqual([
          'BusinessGoogleCredentialsAppDelegateSubscriber',
        ]);
      }
    },
    25_000,
  );
});
