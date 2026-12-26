import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains all ten stock actions with exact canonical effects private bounded journals sparse balances current RLS and real competing sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-stock.mjs'],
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
      'applied stock RPC types match the generated catalog',
      'the exact 520-effect and eight-MiB private journal boundaries retain all entries and reject overflow atomically without whole-tenant materialization',
      'complete selector caps fail closed without truncated or empty grants while previously reviewed unchanged selected originals remain deliverable',
      'a complete near-one-MiB physical location source preserves historical padding and exact public receipt effects without reconstruction or truncation',
      'a real owner business-data reset retains company authority and a new project immediately accepts a canonical retained purchase after fresh approved procurement',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
    const summary: unknown = JSON.parse(
      result.stdout.trim().split(/\r?\n/).at(-1) ?? '',
    );
    expect(summary).toMatchObject({
      groups: 31,
      competingCases: 24,
      lockWaits: 14,
    });
    expect(result.stdout).toContain(
      '24 real competing PostgreSQL session cases including 14 observed lock waits completed without deadlocks',
    );
  },
  1810000,
);
