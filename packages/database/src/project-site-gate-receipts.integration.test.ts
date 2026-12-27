import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'keeps gate eligibility canonical and binds accepted entries to original submissions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-site-gate-receipts.mjs'],
      { encoding: 'utf8', env: process.env, timeout: 90000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'gate context and receipt lookup are stable reads',
      'gate context is the exact complete current capability',
      'missing gate receipt is unknown',
      'context and missing lookup never create an entry or claim',
      'lost gate response is recovered from its exact original entry receipt',
      'identical gate retry returns the original entry',
      'one canonical entry and audit preserve trimmed description and exact notes',
      'raw identity changes cannot reuse an accepted gate submission',
      'accepted gate submission cannot move to another accessible project',
      'later independent entries do not replace or duplicate the original receipt',
      'historical gate receipt reads do not append another entry or audit',
      'all five existing canonical gate kinds retain their behavior',
      'gate canonical trimming removes spaces while retaining tabs and newlines',
      'gate description bounds count Unicode code points and retain nonbreaking spaces',
      'two Unicode code points do not satisfy the three-character gate minimum',
      'gate maximum is fifteen hundred Unicode code points',
      'gate accepts the exact canonical JSON byte limit without trimming request identity',
      'one byte above the canonical gate JSON budget is rejected',
      'canonical gate JSON accepts control characters and literal slashes at sixteen thousand bytes',
      'one extra slash exceeds the canonical gate JSON byte budget',
      'post-write receipt storage failure rejects the operation',
      'entry audit and receipt roll back together after a post-write failure',
      'assigned watchman can append but cannot read another actors receipt',
      'same submission UUID belongs independently to each originating actor',
      'revoked gate write permission retains exact own receipt under current site read access',
      'read-only site engineer cannot append a new gate entry',
      'revoked site read access hides the accepted gate receipt',
      'execution phase changes hold new entries without hiding an accepted receipt',
      'canonical phase failure leaves no new receipt',
      'failed gate claim remains unknown rather than accepted',
      'assigned site engineer does not gain watchman permission',
      'assigned manager retains canonical gate permission',
      'company admin retains all-rounder gate permission with an assigned role',
      'gate context adds no construction-only restriction',
      'gate receipt requires current active membership',
      'gate receipt requires current projects entitlement',
      'gate receipt requires the canonical active project scope',
      'gate receipt cannot cross organization scope',
      'gate receipt cannot cross unavailable project scope',
      'canonical gate input limits also bind read lookup identity',
      'gate receipt table denies direct authenticated reads',
      'gate receipt table denies direct authenticated deletion',
      'accepted gate receipts and raw identity cannot be rewritten',
      'gate wrappers leave the canonical site command unchanged',
      'failed gate operations leave no committed placeholder',
      'anonymous callers cannot commit or inspect gate receipts',
      'guarded reset preview includes gate receipts',
      'confirmed owner reset removes its gate receipts',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
  },
  100000,
);

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'serializes gate receipt creation across independent PostgreSQL sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      [
        'packages/database/scripts/test-project-site-gate-receipts.mjs',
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
      'in-flight gate lookup is nonblocking unknown and writes nothing',
      'concurrent equal gate submissions create one entry audit and receipt',
      'rolled-back gate claim allows its waiter to append exactly once',
      'concurrent changed gate payload cannot replace the original receipt',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
