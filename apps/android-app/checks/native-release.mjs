import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function positiveInteger(value, maximum, field) {
  if (
    !['number', 'string'].includes(typeof value) ||
    !/^[1-9][0-9]*$/.test(String(value))
  )
    throw new Error(`Invalid native release ${field}`);
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result > maximum)
    throw new Error(`Invalid native release ${field}`);
  return result;
}

/** Select only artifacts produced by the existing Original signing channel. */
export function selectNativeRelease(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('Invalid native release manifest');
  const code = positiveInteger(manifest.code, 2_100_000_000, 'code');
  const run = positiveInteger(manifest.run, Number.MAX_SAFE_INTEGER, 'run');
  if (code < 31) throw new Error('Invalid native release code');
  // Older hosted release manifests did not contain a mode or installed code.
  const mode = manifest.mode === undefined ? 'hosted' : manifest.mode;
  if (!['hosted', 'workspace', 'recovery'].includes(mode))
    throw new Error('Invalid native release mode');
  if (mode === 'hosted') {
    if (manifest.installedCode !== undefined)
      throw new Error('An installed code requires an explicit migration mode');
    return {
      code,
      run,
      mode,
      installedCode: null,
      artifact: 'original-release-unsigned.apk',
    };
  }
  const installedCode = positiveInteger(
    manifest.installedCode,
    2_100_000_000,
    'installed code',
  );
  if (
    code <= 37 ||
    installedCode >= code ||
    (mode === 'recovery' && installedCode < 38)
  )
    throw new Error('Native migration must upgrade the installed channel');
  return {
    code,
    run,
    mode,
    installedCode,
    artifact: `original-${mode}-${code}-unsigned.apk`,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.length !== 3)
    throw new Error('Usage: node checks/native-release.mjs RELEASE_MANIFEST');
  const selected = selectNativeRelease(
    JSON.parse(readFileSync(process.argv[2], 'utf8')),
  );
  // Never echo the binary patch or other manifest content into workflow logs.
  process.stdout.write(JSON.stringify(selected) + '\n');
}
