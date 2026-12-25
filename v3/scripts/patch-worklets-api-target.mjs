import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Ensures expo-modules-core@58.2.x defines WORKLETS_STABLE_API_TARGET when
// pnpm resolves react-native-worklets@0.15.x alongside react-native-reanimated@4.9.x.
const target = process.env.WORKLETS_STABLE_API_TARGET || '0.15.0';
const universalRequire = createRequire(
  path.resolve('apps/universal/package.json'),
);
const expoRequire = createRequire(universalRequire.resolve('expo/package.json'));
let corePkgPath;
try {
  corePkgPath = expoRequire.resolve('expo-modules-core/package.json');
} catch {
  console.log('expo-modules-core not resolved; skipping worklets patch.');
  process.exit(0);
}
const coreDir = path.dirname(corePkgPath);

const cmakePath = path.join(coreDir, 'android/CMakeLists.txt');
if (existsSync(cmakePath)) {
  const cmake = readFileSync(cmakePath, 'utf8');
  if (!cmake.includes('WORKLETS_STABLE_API_TARGET')) {
    const line = `add_definitions(-DWORKLETS_STABLE_API_TARGET=\\"${target}\\")\n`;
    const updated = cmake.replace(
      /^(cmake_minimum_required[^\n]*\n)/m,
      `$1${line}`,
    );
    writeFileSync(cmakePath, updated === cmake ? `${line}${cmake}` : updated);
    console.log(`Patched ${cmakePath} with WORKLETS_STABLE_API_TARGET="${target}"`);
  } else {
    console.log(`${cmakePath} already defines WORKLETS_STABLE_API_TARGET`);
  }
}

const podspecPath = path.join(coreDir, 'ExpoModulesCore.podspec');
if (existsSync(podspecPath)) {
  const podspec = readFileSync(podspecPath, 'utf8');
  if (!podspec.includes('WORKLETS_STABLE_API_TARGET')) {
    const needle = /([ \t]*s\.compiler_flags\s*=\s*['"][^'"]*['"])/;
    const flag = ` -DWORKLETS_STABLE_API_TARGET=\\"${target}\\"`;
    const updated = needle.test(podspec)
      ? podspec.replace(needle, (m) => m.slice(0, -1) + flag + m.slice(-1))
      : podspec.replace(
          /(Pod::Spec\.new\s+do\s+\|s\|\s*\n)/,
          `$1  s.compiler_flags = '-DWORKLETS_STABLE_API_TARGET=\\"${target}\\"'\n`,
        );
    writeFileSync(podspecPath, updated);
    console.log(`Patched ${podspecPath} with WORKLETS_STABLE_API_TARGET="${target}"`);
  } else {
    console.log(`${podspecPath} already defines WORKLETS_STABLE_API_TARGET`);
  }
}
