import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains inspection originals through canonical transactions selected proofs private document witnesses current RLS and competing PostgreSQL sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-inspections.mjs'],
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
      'applied inspection RPC types match the generated catalog',
      'complete inspection source and unknown receipt reads do not reserve commands or mutate business records',
      'all three canonical inspection actions retain exact raw originals full physical effects and sealed approval documents without plan axes',
      'independent ordinary creations retain separate preparation and submission identities without invalidating one another',
      'unselected catalog mutations do not stale selected proofs and same-project references preserve canonical eligibility without added active or plan-state rules',
      'reinspection binds the latest failed leaf and inherits its exact frozen checklist and flags despite a changed active template',
      'saved inspection save and approval remain independent of current template activity while new creation still requires an active matched template',
      'blank raw dates and notes preserve canonical delivery defaults or saved values and UUID casing never rewrites the immutable original',
      'PostgreSQL codepoint limits accept padded two-hundred-character names three-hundred-character labels and full astral-character note limits',
      'the canonical JSONB envelope is measured independently from raw retention and accepts large valid input while rejecting over one hundred thousand bytes atomically',
      'unfinished malformed surplus foreign and overflow inputs cannot reserve originals or mutate physical inspection state',
      'all approval decisions require completed required answers passed rejects optional failures and canonical frozen order and final immutability are preserved',
      'receipt completion failures roll back inspection rows numbering events private epochs and original reservations in the same transaction',
      'unexpected canonical physical fields or frozen approval document inputs cannot produce a synthetic retained acknowledgment',
      'current formal read authority recovers only the original actor receipt after write and execution access loss while directories preserve their actual RLS boundaries',
      'saved action authority ignores peer inspector eligibility and exposes hidden canonical profile and header inputs only with the approved document witness',
      'every canonical inspection mutation still invalidates existing plan handover readiness and scoped project feeds without mutating their physical records',
      'same original concurrent deliveries share one canonical effect while receipt lookup remains nonblocking before commit',
      'concurrent reuse of a submission identity cannot substitute the exact raw inspection original',
      'rolled back first deliveries leave no phantom reservation and one waiting original commits exactly once',
      'competing independent creations remain eligible while same-record changes and two children of one failed predecessor reject stale review',
      'selected reference document and permission changes serialize with canonical writers while unrelated mutations preserve independent original proofs',
      'legacy row-first inspection template profile and branding locks hold originals safely without deadlock or speculative writes',
      'selected label and latest-leaf ABA changes and epoch rollover invalidate old review without erasing completed original receipts',
      'complete record selector and aggregate byte caps fail closed without truncated authority or invalidating otherwise unchanged selected originals',
      'original recovery survives physical record removal and source reset while backfill future inserts private proof mutation anonymous and cross-company paths remain guarded',
      'a complete near-one-MiB physical source preserves historical padding and exact canonical effects without reconstructing or truncating its evidence',
      'a real owner business-data reset retains company and template epochs and a new project can immediately create a canonical retained inspection',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
    expect(result.stdout).toMatch(
      /PASS: \d+ real competing PostgreSQL session cases including \d+ observed lock waits completed without deadlocks/,
    );
  },
  1810000,
);
