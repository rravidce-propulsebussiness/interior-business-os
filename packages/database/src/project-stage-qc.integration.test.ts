import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains on-site QC findings and exact existing or uploaded evidence through real database races',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-stage-qc.mjs'],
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
      'QC context evidence and original receipt reads are strictly read-only',
      'QC refresh and unknown recovery leave all canonical evidence unchanged',
      'field-check ABA cannot revive the original QC target',
      'changed early-QC guidance cannot reuse an original finding',
      'photo deletion and reinsertion creates a new evidence generation',
      'QC receipt retains original source finding and exact photo after canonical commit',
      'accepted QC receipt recovery makes no second finding or media',
      'recorded QC photo bytes cannot be replaced',
      'referenced original QC evidence cannot be discarded',
      'failed QC reopens exactly the field item through the canonical writer',
      'formal certification removes every retained QC mutation source',
      'canonical certified-stage correction guard remains mandatory',
      'formal certification never changes an accepted original QC receipt',
      'failed QC accepts an unperformed field check without null self-review evidence',
      'canonical independent inspector guard remains unchanged',
      'canonical owner self-review exception retains explicit audit evidence',
      'ordered early QC preserves completed physical checks and nonphysical payment material markers',
      'canonical early QC order still rejects unfinished physical work',
      'current project read access can recover the original inspectors receipt after write revocation',
      'receipt persistence failure rolls back new media and canonical finding',
      'failed upload commit preserves exact prior media field source and receipt state',
      'PostgreSQL upload registration QC finding and original receipt commit atomically',
      'empty legacy bytes cannot be mistaken for an R2 object',
      'empty-byte R2 identity must match exact organization and project',
      'R2 preparation UUID alone cannot fabricate uploaded inspection evidence',
      'only the server verification role can attest object bytes',
      'authenticated direct RPC cannot mark an upload verified',
      'trusted upload proof is bound to exact descriptor and original submission',
      'verified retained R2 registration transfers exact current media proof atomically',
      'R2 registration internal revisions preserve the original target receipt',
      'legacy QC cannot accept fabricated R2 metadata without verified bytes',
      'existing-photo retained command cannot bypass trusted R2 evidence proof',
      'any current media identity change invalidates old server proof',
      'no rejected QC attempt leaves an accepted-looking placeholder',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
    for (const label of [
      'in-flight QC receipt lookup remains unknown nonblocking and read-only',
      'equal concurrent QC submissions retain one finding photo and original receipt',
      'rolled-back QC delivery leaves no receipt or source revision gap',
      'concurrent changed QC input cannot replace an immutable original finding',
      'committed field-check ABA rejects a waiting stale QC finding',
      'rolled-back field-check ABA permits the exact waiting QC finding',
      'committed ordered QC guidance rejects a waiting stale QC finding',
      'rolled-back ordered QC guidance permits the exact waiting QC finding',
      'guidance writer waits beyond QC receipt creation until the original transaction commits',
      'photo identity writer cannot cross the original QC evidence and receipt commit',
      'equal concurrent upload commits register one photo and one canonical QC finding',
      'distinct fresh QC submissions serialize before receipt foreign-key locks',
      'distinct fresh stage lifecycle submissions serialize before receipt foreign-key locks',
      'distinct fresh supplier request submissions serialize before receipt foreign-key locks',
      'distinct fresh gate entry submissions serialize before receipt foreign-key locks',
      'distinct fresh gate submissions each retain their own canonical entry exactly once',
      'distinct fresh item schedule submissions serialize before receipt foreign-key locks',
      'distinct same-source schedule submissions retain one exact versioned planning history',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
