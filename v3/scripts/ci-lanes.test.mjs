import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) =>
  readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('ordinary V3 pushes use a separate supersedable source validation lane', () => {
  const fast = read('.github/workflows/v3-development.yml');
  assert.match(fast, /branches: \[business-os-v3\]/);
  assert.match(fast, /paths-ignore:\n\s+- 'v3\/release-checkpoint.json'/);
  assert.match(fast, /group: v3-development-/);
  assert.doesNotMatch(fast, /github\.sha/);
  assert.match(fast, /cancel-in-progress: true/);
  assert.match(fast, /uses: \.\/\.github\/actions\/v3-source-validation/);
  assert.doesNotMatch(
    fast,
    /android-development-compile:|ios-simulator-compile:/,
  );
});

test('full checkpoints keep native, browser and canonical release gates', () => {
  const full = read('.github/workflows/v3-universal.yml');
  const foundation = read('.github/workflows/ci.yml');
  const shared = read('.github/actions/v3-source-validation/action.yml');
  assert.match(full, /push:[\s\S]*?paths:\n\s+- 'v3\/release-checkpoint.json'/);
  assert.match(full, /pull_request:/);
  assert.match(full, /workflow_dispatch:/);
  assert.match(full, /group: v3-universal-.*github\.sha/);
  assert.match(full, /uses: \.\/\.github\/actions\/v3-source-validation/);
  assert.match(full, /uses: \.\/\.github\/workflows\/ci\.yml/);
  for (const job of [
    'universal-bundles',
    'android-development-compile',
    'ios-simulator-compile',
    'android-emulator-offline',
  ])
    assert.match(full, new RegExp('^  ' + job + ':', 'm'));
  assert.match(foundation, /branches-ignore: \[business-os-v3\]/);
  assert.match(foundation, /pull_request:/);
  assert.match(foundation, /workflow_call:/);
  assert.match(foundation, /pnpm db:verify/);
  assert.match(foundation, /run: pnpm check/);
  assert.match(shared, /run: pnpm format:check(?:\n|$)/);
  assert.match(
    shared,
    /name: Check lint\n\s+if: \$\{\{ !cancelled\(\) \}\}\n\s+shell: bash\n\s+run: pnpm lint(?:\n|$)/,
  );
  assert.doesNotMatch(shared, /continue-on-error:/);
  assert.match(shared, /apps\/universal\/src\/data\/\*\.test\.mjs/);
  assert.match(shared, /pnpm --filter @business-os\/universal typecheck/);
});
