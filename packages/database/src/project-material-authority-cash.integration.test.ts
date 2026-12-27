import { spawnSync } from 'node:child_process';
import { it, expect } from 'vitest';
it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains exact ordering authority and cash receipts across canonical PostgreSQL transactions and competing sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-material-authority-cash.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 480000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'unknown authority receipt lookup never reserves or mutates',
      'canonical delegation creates an exact original receipt without granting manager authority',
      'accepted no-op delegation invalidates another command identity against the old review',
      'legacy no-op delegation also invalidates a previously reviewed command',
      'cash evidence preserves raw date amount and reason while creating no company Finance entry',
      'accepted cash is recovered only by its original receipt and cannot be relabeled or paid twice',
      'original receipts survive removed write grants source rows and eligible members under current project read scope',
      'receipt completion failure rolls back both canonical delegation and cash side effects atomically',
      'authority membership material and global generation ABA invalidate unchanged visible retained forms',
      'same original concurrent authority and cash commands share one canonical event while lookup remains read-only and nonblocking',
      'concurrent raw-field replacement cannot overwrite either original receipt',
      'distinct new identities serialize current source review and reject a stale delegation or paid material without deadlock',
      'rolled-back first delivery leaves no phantom original receipt or duplicate cash event',
      'legacy authority and cash writers use the same lock order with commit invalidation and rollback recovery',
      'linked supplier ABA waits in order-first sequence and never confirms stale cash evidence',
      'authority is rechecked after a concurrent organization membership revocation',
      'receipt storage rejects direct mutation and every new source dependency participates in project invalidation',
      'over-capacity eligible team is incomplete and never exposed as a truncated editable list',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  490000,
);
