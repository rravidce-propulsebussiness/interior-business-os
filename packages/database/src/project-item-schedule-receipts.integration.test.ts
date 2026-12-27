import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'attributes accepted project schedules to exact original submissions under current read access',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-item-schedule-receipts.mjs'],
      { encoding: 'utf8', env: process.env, timeout: 90000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'receipt lookup is a stable read-only function',
      'missing schedule receipt is unknown',
      'missing receipt lookup never invokes the writer',
      'lost response is recovered from the exact accepted receipt',
      'equal retry returns the original receipt with canonical title normalization',
      'equal retry creates one version and preserves the original untrimmed note',
      'changed payload and target cannot reuse an accepted submission',
      'same submission cannot move to another accessible project',
      'later independent versions do not replace the original receipt',
      'historical receipt lookup and duplicate commit do not rewrite later work',
      'canonical source failure rolls back the receipt claim',
      'failed canonical write leaves no authoritative receipt',
      'receipt and business history remain atomic after a post-write failure',
      'another authorized actor cannot read the originating actor receipt',
      'another actor cannot borrow the originating receipt to bypass the canonical version',
      'assigned engineer receives a receipt under current planning authority',
      'revoked write permission still permits exact own receipt under current read access',
      'revoked write permission cannot create another receipt or mutation',
      'revoked project read access hides an accepted receipt',
      'receipt read rechecks active membership',
      'receipt read rechecks current projects entitlement',
      'receipt read requires the current active project',
      'receipt lookup cannot cross organization scope',
      'receipt lookup cannot cross unavailable project scope',
      'receipt table denies direct authenticated access',
      'receipt table denies direct authenticated mutation',
      'completed receipts cannot be rewritten',
      'receipt wrappers leave the canonical schedule writer unchanged',
      'all accepted receipts are complete and failed claims leave no placeholder',
      'anonymous execution cannot read or commit a receipt',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
  },
  100000,
);

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'serializes same-submission schedule commits and keeps in-flight receipt lookup read-only',
  () => {
    const result = spawnSync(
      process.execPath,
      [
        'packages/database/scripts/test-project-item-schedule-receipts.mjs',
        '--concurrency',
      ],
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
      'in-flight receipt lookup is nonblocking unknown and performs no mutation',
      'concurrent identical submissions produce one canonical write and one original receipt',
      'rolled-back claim lets its identical waiter commit exactly once',
      'concurrent changed-payload collision preserves the original write and receipt',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
