import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'serializes stage corrections against committed and rolled-back certification in independent sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-construction-stage-recovery.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 300000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'reopen waits for the exact uncommitted canonical certification',
      'rolled-back certification allows one explicit engineer correction',
      'committed certification rejects the waiting stale reopen with 23514',
      'rejected reopen preserves certified execution and creates no audit',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
