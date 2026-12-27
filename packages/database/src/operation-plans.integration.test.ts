import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains all execution plan originals through canonical effects, complete review and real competing PostgreSQL sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-plans.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 1800000,
        maxBuffer: 24 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'applied execution plan RPC types match the generated catalog',
      'complete canonical project source includes current physical review and frozen approved history',
      'complete context and unknown receipt reads have no business reservation numbering or financial effects',
      'one plan per contract retains exact original creation and initial draft without borrowing existing writer returns',
      'independently queued creations on unchanged different contracts remain eligible after another plan is created',
      'refresh advances only revision version and preserves exact physical plan snapshot',
      'revise creates a new draft while approval preserves plan version and every previous approved snapshot version',
      'status advances only the physical plan and never implies payment commercial acceptance or a revision change',
      'raw notes UUID spelling blank optional choices and complete Gregorian dates survive canonical conversion exactly',
      'unfinished dates oversized notes invalid managers missing hosted reasons and surplus identities cannot mutate or reserve originals',
      'old generic canonical effects including existing plan and draft returns never become invented retained acknowledgments',
      'receipt completion failure rolls back every canonical action revision numbering event and original reservation atomically',
      'original receipts recover exact raw commands and historical effects after later revisions approvals and terminal states',
      'actual canonical contexts and all five stored original outcomes satisfy the shared application contract',
      'inconsistent canonical versions raw values and approval effects cannot publish a synthetic execution plan receipt',
      'profile project actor revision physical review and epoch rollover ABA invalidate old sources without erasing original proof',
      'current read scope preserves original proof after write revocation while read loss and foreign actors cannot recover it',
      'same original concurrent deliveries share one canonical effect and receipt-only recovery stays nonblocking',
      'concurrent UUID reuse cannot substitute raw notes reasons actions or exact original sources',
      'different identities serialize unchanged independent contracts and reject stale competing plan sources',
      'rolled back first deliveries leave no phantom receipt duplicate plan revision or extra number',
      'legacy and retained plan writers share organization-first serialization without inventing proof for reused IDs',
      'current write membership and project grants are rechecked after actual competing revocations',
      'manager profile changes serialize creation review while exact stored receipt lookup remains nonblocking',
      'task milestone package and dependency changes serialize complete approval review in commit and rollback races',
      'a newly approved estimate invalidates captured basis while a reviewed refresh records the exact new estimate without changing plan version',
      'retained approval preserves the established canonical rule without inventing an extra closed-plan restriction',
      'task inspection and critical snag races recheck complete physical readiness before plan status changes',
      'current agreement advance waiver and schedule authority bind physical start without creating financial acceptance or payment proof',
      'recorded advance void races invalidate physical start authority while unchanged rolled back payment evidence remains eligible',
      'physical completion requires the canonical approved handover and records only the exact plan version status and date',
      'inverse project contract plan revision task and source epoch locks fail safely without deadlock or partial effects',
      'old direct insertions acquire organization authority before unique keys so competing creations cannot invert locks or borrow their rows',
      'foreign scopes anonymous access private proof edits and incomplete reservations cannot forge an original acknowledgment',
      'aggregate one-MiB review overflow oversized physical inventories and malformed approved history close all editable sources without truncation or receipt loss',
      'original receipt recovery survives privileged physical record removal without recreating a plan or revision',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
    expect(result.stdout).toMatch(
      /PASS: \d+ real competing PostgreSQL sessions cases including \d+ observed lock waits completed without deadlocks/,
    );
  },
  1810000,
);
