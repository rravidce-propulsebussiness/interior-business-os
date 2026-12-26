import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'reads exact task-note eligibility without plan-view access and preserves canonical note receipts',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operations-task-note.mjs'],
      { encoding: 'utf8', env: process.env, timeout: 90000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'task-only reader has no plan-view permission',
      'task-note projection is exact and omits broader plan data',
      'task-note receipt returns the exact target and increments once',
      'task-note replay preserves the committed event and version',
      'task-note view-only grant cannot submit',
      'task-note view revocation denies the projection',
      'task-note removed project membership denies the projection',
      'task-note suspended company membership denies the projection',
      'task-note disabled projects entitlement denies the projection',
      'task-note completed plan cannot submit',
      'task-note cancelled plan cannot submit',
      'task-note handed-over plan cannot submit',
      'task-note done task remains eligible with an open plan',
      'task-note cancelled task remains eligible with an open plan',
      'task-note other tenant cannot read the target',
      'task-note anonymous execution is denied',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
  },
  100000,
);
