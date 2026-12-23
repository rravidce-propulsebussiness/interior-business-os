import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains exact physical handover originals through canonical transactions and real competing PostgreSQL sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-handovers.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 900000,
        maxBuffer: 24 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'applied handover RPC types match the generated catalog',
      'complete context and unknown original receipt reads have no business or reservation effects',
      'one handover per plan preserves its exact original creation receipt and unchanged physical plan',
      'independently queued creations for different unchanged plans remain eligible',
      'raw results notes and blank dates preserve frozen checklist order and explicit saved-date semantics',
      'approval acknowledges both canonical records and preserves private notes without inventing payment or customer acceptance',
      'unfinished invalid duplicate and incomplete checklist originals remain recoverable but cannot mutate or reserve handovers',
      'frozen handover checklists survive current template edits while creation review detects catalog ABA',
      'legacy matching creations remain unacknowledged and are never converted into synthetic retained receipts',
      'receipt completion failure rolls back the handover plan numbering events and original reservation atomically',
      'borrowed existing rows and inconsistent canonical plan effects cannot publish a handover acknowledgment',
      'plan record readiness document project and actor ABA invalidate old review without erasing original proof',
      'write grant loss preserves frozen readable evidence and original receipts while read revocation and foreign actors cannot recover proof',
      'original receipt recovery survives privileged deletion of its draft without recreating the business row',
      'same original concurrent deliveries share one canonical effect and pending receipt lookup remains nonblocking',
      'concurrent submission UUID reuse cannot replace original raw values action or plan source',
      'distinct identities serialize unchanged independent plans successfully and reject competing actions on a stale plan source',
      'rolled back first deliveries leave no phantom receipt extra number or duplicate handover',
      'legacy and retained writers share canonical organization-first serialization in both directions',
      'current write membership and project grants are rechecked after real competing revocations',
      'document profile changes serialize new approval while stored original receipt reads remain nonblocking',
      'task inspection and critical snag races recheck complete readiness and rolled back changes remain approvable',
      'physical plan state races serialize approval and cannot acknowledge a plan that did not advance',
      'creation catalog races invalidate stale choices while existing handovers retain their own frozen checklist source',
      'inverse project plan and handover maintenance locks hold safely without lock inversion or partial effects',
      'direct task readiness writers cannot invert locks and an unchanged rolled back source can be delivered afterward',
      'foreign scopes anonymous access direct proof edits and incomplete reservations cannot forge original handover receipts',
      'over-capacity templates and frozen checklists close the entire source instead of returning truncated editable handovers',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
    expect(result.stdout).toMatch(
      /PASS: \d+ real competing PostgreSQL sessions cases including \d+ observed lock waits completed without deadlocks/,
    );
  },
  910000,
);
