import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains exact supplier requests and recovers original orders through real database races',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-marketplace-request.mjs'],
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
      'supplier source and receipt reads are strictly read-only',
      'source refresh and unknown receipt never seed epochs or orders',
      'material ABA cannot reuse its prior version',
      'offer price ABA cannot reuse its earlier version',
      'seller ABA cannot reuse the old offer context',
      'seller organization ABA cannot restore an old offer grant',
      'industry ABA cannot restore an old offer grant',
      'product deletion and reinsertion creates a new generation',
      'material deletion and reinsertion creates a new generation',
      'receipt failure rolls back the canonical supplier order',
      'atomic rejection preserves demand offer epochs audit and original receipt state',
      'canonical supplier receipt freezes the exact source offer total and original request',
      'request acknowledgment is neither seller acceptance payment nor material receipt',
      'retry after seller rejection recovers the original order and never places another',
      'current project read scope still recovers the actors historical receipt',
      'foreign company cannot read a project supplier receipt',
      'no failed supplier request leaves a committed placeholder',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
    for (const label of [
      'in-flight supplier receipt lookup is nonblocking unknown and creates nothing',
      'equal concurrent supplier submissions create one canonical order and original receipt',
      'later seller rejection recovers the immutable original request without a new order',
      'rolled back supplier request leaves no receipt or epoch gap and one waiting request saves',
      'concurrent changed supplier input cannot replace an original submission',
      'committed canonical product edit rejects a waiting stale frozen offer',
      'rolled back canonical product edit preserves an explicit waiting original offer',
      'canonical seller product writer waits beyond receipt creation until request commit',
      'canonical outside purchase blocks a stale supplier request for the same material',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
