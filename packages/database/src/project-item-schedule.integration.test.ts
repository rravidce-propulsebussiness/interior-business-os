import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'reads exact project schedule sources and preserves canonical planning receipts and history',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-item-schedule.mjs'],
      { encoding: 'utf8', env: process.env, timeout: 90000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'schedule context has exact complete canonical work and check sources',
      'schedule reads never create a plan or execution side effect',
      'schedule source index domain matches the canonical writer',
      'schedule receipt creates exactly one version and immutable history',
      'schedule stale replay preserves the accepted version and history',
      'schedule update appends exact original and current history',
      'schedule work and check references do not share a version',
      'schedule current title changes without manufacturing version zero',
      'schedule removed source is absent rather than a new target',
      'schedule read preserves the maximum existing integer version',
      'schedule malformed canonical source cannot produce a complete grant',
      'schedule assigned engineer can plan future stages without project manage',
      'schedule read-only actor cannot gain planning permission',
      'schedule planning role revocation removes submit permission',
      'schedule removed project access is denied',
      'schedule inactive membership is denied',
      'schedule disabled projects entitlement is denied',
      'schedule inactive project is denied',
      'schedule foreign organization is denied',
      'schedule anonymous execution is denied',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
  },
  100000,
);
