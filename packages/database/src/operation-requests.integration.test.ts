import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains exact material request originals through canonical transactions and competing PostgreSQL sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-requests.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 480000,
        maxBuffer: 24 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'applied request RPC types match the generated catalog',
      'context and unknown original receipt reads do not reserve mutate or normalize requests',
      'creation stores exact raw inputs once and only its original identity recovers the created record',
      'independent queued creations and unrelated request changes preserve unchanged authority and record review sources',
      'all four transitions use canonical status quantity and version rules and preserve later receipt recovery',
      'unfinished invalid duplicate and foreign-choice requests leave no reservations or business effects',
      'receipt completion failure rolls back every canonical request mutation and numbering effect',
      'an existing matching row returned by a writer is never invented as a new creation receipt',
      'project store variant unit and complete item inventory ABA invalidate unchanged visible review targets',
      'write permission loss preserves original receipts while current read revocation and foreign actors cannot recover them',
      'receipt recovery is independent of later target deletion or terminal source state',
      'same original concurrent commands share one canonical event and receipt lookup remains nonblocking',
      'concurrent UUID reuse cannot replace the original action target or raw values',
      'distinct identities serialize independent creations successfully and reject competing transitions on one stale source',
      'rolled back first deliveries leave no phantom receipt or duplicate request',
      'legacy and retained request writers share the canonical organization-first lock order in both directions',
      'a project-first writer cannot deadlock a retained request through its project foreign key',
      'direct item changes cannot invert request generation locks and rolled back inventory changes remain eligible',
      'global authority changes serialize new review while stored receipt recovery remains read-only',
      'current write membership and project grants are rechecked after real competing revocations',
      'complete creation choice changes wait and fail stale while rolled back choice changes remain eligible',
      'stock issue and reversal invalidate approval review while canonical additional approval preserves issued demand',
      'foreign scopes anonymous access direct receipt writes and incomplete reservation rows cannot forge proof',
      'over-capacity choices or request items are incomplete and never become truncated editable sources',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  490000,
);
