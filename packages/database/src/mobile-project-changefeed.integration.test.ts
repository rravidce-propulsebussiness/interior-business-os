import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'keeps project feed sources complete and commit-ordered through real PostgreSQL changes, races and clock transitions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-mobile-project-changefeed.mjs'],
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
      'feed and field RPC types exactly match the combined applied schema',
      'every transitive source permission and direct-query dependency has active invalidation triggers',
      'out-of-order business starts remain monotonic in actual committed cursor order',
      'rollback after another committed write leaves no sequence gap or phantom event',
      'competing commit-boundary head locks serialize without exposing an uncommitted cursor',
      'authorized context reads never wait for or flush another transactions pending journal',
      'shared profile and cross-project customer changes force explicit epoch resets',
      'a restored counter fork at the same revision has a different committed change identity',
      'bounded committed history advances an explicit reset floor without losing the current head',
      'delete tombstones and same-UUID recreation never revive the original source generation',
      'an independent project write preserves every untouched project cursor component',
      'retired project tombstones stay bounded while the tenant epoch requires complete resync',
      'committed permission revocation denies reuse and retirement never renews an offline grant',
      'curing start and grace transitions expire unchanged projections without any database write',
      'a time-effective entitlement disable refuses cursor reuse without requiring DML at expiry',
      'transactional project truncation retains bounded tombstones and forces a global reset',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
    for (const label of [
      'repeated context reads never create source rows events or editing grants',
      'a read of its own uncommitted business writes cannot earn a checkpoint',
      'many writes in one transaction coalesce to one committed project revision',
      'rolled-back business writes leave no cursor event source or revision gap',
      'missing feed metadata is incomplete and a context read never repairs it',
      'a current assigned watchman can read a project feed without a manager write grant',
      'revision exhaustion rotates the durable source instead of wrapping an old cursor',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
  },
  310000,
);
