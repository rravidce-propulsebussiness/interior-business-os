import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains exact append-only daily reports through real PostgreSQL transactional and concurrent delivery',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-daily-report.mjs'],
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
      'daily-report context and original receipt reads are strictly read-only',
      'source and unknown receipt reads leave report evidence and generation unchanged',
      'invalid daily reports leave no accepted-looking placeholders or side effects',
      'signed padded leading-zero and every ASCII int4 whitespace spelling is retained',
      'both inclusive authoritative report date boundaries are accepted',
      'the exact 16000 byte JSONB report input is accepted unchanged',
      'one byte beyond the aggregate canonical report budget is refused',
      'accepted receipt retains all eight exact raw strings and original source',
      'same submission cannot replace raw spelling even when its integer matches',
      'receipt read binds unknown tomorrow workers separately from zero',
      'accepted original observations cannot be rewritten',
      'explicit independent reports may share project date source and observations',
      'later independent manager review preserves the original receipt and source',
      'current project read scope recovers the actors receipt after write permission loss',
      'site phase ABA creates a fresh report source generation',
      'reading an absent site source never initializes its state or generation',
      'site deletion and recreation never revives the original source',
      'aged report receipt recovery never revalidates a fresh date window',
      'receipt recovery survives a later site phase and source generation',
      'receipt failure rolls back the canonical report atomically',
      'report receipt failure leaves no report event or source change',
      'all report regressions preserve canonical stages QC media and unrelated evidence',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
    for (const label of [
      'daily-report RPC generated types match the applied schema',
      'in-flight report receipt lookup is nonblocking unknown and creates nothing',
      'equal concurrent submissions retain one original report receipt and event',
      'rolled-back report delivery permits one waiting original without a source generation gap',
      'concurrent changed raw report spelling cannot replace the accepted original',
      'distinct same-source reports serialize before receipt foreign keys and both succeed',
      'rolled-back phase ABA preserves the waiting original report source',
      'committed phase ABA rejects the waiting original report source',
      'phase writer waits beyond report receipt creation until original commit',
      'rolled-back write-role revocation preserves current report permission',
      'committed write-role revocation rejects fresh reports while original receipts remain readable',
      'independent actors may report the same day without sharing original receipt authority',
      'canonical website and retained daily reports remain independent without source invalidation',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
