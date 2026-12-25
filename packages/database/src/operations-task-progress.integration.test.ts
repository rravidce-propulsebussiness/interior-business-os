import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'reads scoped task-progress eligibility and preserves canonical version, predecessor and event rules',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operations-task-progress.mjs'],
      { encoding: 'utf8', env: process.env, timeout: 90000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'task-progress projection is exact without plan-view access',
      'task-progress receipt advances once and preserves canonical decimal text',
      'task-progress event and stale replay preserve the committed result',
      'task-progress blocked reason is required',
      'task-progress explicit done normalizes progress to 100',
      'task-progress 100 normalizes a non-cancelled status to done',
      'task-progress normalization precedes the blocked reason check',
      'task-progress cancelled with 100 is refused',
      'task-progress completed source cannot reopen',
      'task-progress cancelled source cannot reopen',
      'task-progress incomplete predecessor permits partial progress',
      'task-progress incomplete predecessor blocks completion',
      'task-progress cancelled predecessor still blocks completion',
      'task-progress predecessor completion changes eligibility without changing target version',
      "task-progress and note commands cannot reuse each other's source version",
      'task-progress manage revocation removes submit permission',
      'task-progress view revocation denies the projection',
      'task-progress removed project membership denies the projection',
      'task-progress disabled projects entitlement denies the projection',
      'task-progress closed plans deny the canonical command',
      'task-progress other tenant cannot read the target',
      'task-progress anonymous execution is denied',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
  },
  100000,
);
