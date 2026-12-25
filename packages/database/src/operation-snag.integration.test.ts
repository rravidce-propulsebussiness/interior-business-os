import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains all seven snag actions with exact canonical row events private handover witnesses selected reference authority reset and real competing sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-snags.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 1800000,
        maxBuffer: 32 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'applied snag RPC types match the generated catalog',
      'all seven actions preserve exact canonical state transitions evidence version advances events and unrelated physical records',
      'creation binds approved-handover membership and ABA privately while draft handover edits remain independent',
      'a complete near-one-MiB historical snag source yields exact unchanged large-field receipts without truncation or reconstruction',
      'a real owner business-data reset preserves company authority clears business references and receipts and immediately accepts a new-project retained snag',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
    const summary: unknown = JSON.parse(
      result.stdout.trim().split(/\r?\n/).at(-1) ?? '',
    );
    expect(summary).toMatchObject({
      groups: 19,
      competingCases: 20,
      lockWaits: 14,
    });
    expect(result.stdout).toContain(
      '20 real competing PostgreSQL session cases including 14 observed lock waits completed without deadlocks',
    );
  },
  1810000,
);
