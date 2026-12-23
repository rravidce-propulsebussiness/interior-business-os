import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'keeps all six lifecycle commands canonical, durable and serialized with changing agreement scope',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-stage-lifecycle.mjs'],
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
      'context and receipt lookup are read-only stable functions',
      'source reads and unknown lookups never seed sources or dispatch work',
      'accepted start binds exact scope actor submission and next revision',
      'lost lifecycle response recovers its original durable receipt',
      'accepted retry and historical lookup add no execution revision or audit',
      'revoked write authority retains own historical receipt under current read access',
      'watchman visibility removes hidden stage definitions and every lifecycle action',
      'each accepted lifecycle action advances the source exactly once',
      'scope restoration keeps the original agreement fingerprint',
      'mark_complete uses canonical site-preparation completion',
      'canonical completion records exactly one lifecycle revision',
      'completed site preparation releases its genuine Foundation prerequisite',
      'submit_for_qc preserves canonical complete-work and check gates',
      'reopen remains an explicit canonical field correction',
      'failed receipt storage rolls back execution journal audit and placeholder',
      'explicit later send after rollback uses the next committed count not sequence gaps',
      'formal current certification removes every lifecycle transition',
      'rejected stale native correction preserves certification execution and audit',
      'deletion and reinsertion of a stage cannot restore its source generation',
      'failed lifecycle operations leave no committed placeholder',
      'guarded reset inventory includes lifecycle sources revisions and receipts',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
    for (const label of [
      'in-flight lifecycle lookup is nonblocking unknown and creates nothing',
      'equal concurrent lifecycle submissions transition and audit exactly once',
      'rolled-back lifecycle claim leaves no revision gap and its waiter saves once',
      'concurrent changed lifecycle input cannot replace its original receipt',
      'rolled-back agreement mutation preserves one explicit waiting lifecycle action',
      'committed agreement mutation rejects a waiting stale lifecycle source',
      'scope mutation waits beyond receipt creation until lifecycle transaction commits',
      'later scope mutation preserves the exact accepted lifecycle receipt without replay',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
