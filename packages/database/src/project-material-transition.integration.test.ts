import { spawnSync } from 'node:child_process';
import { it, expect } from 'vitest';
it.skipIf(!process.env.TEST_DATABASE_URL)(
  'keeps canonical material decisions and optional delivery details atomic through real races',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-material-transition.mjs'],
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
      'unknown material receipt lookup performs no reservation or mutation',
      'canonical material transition invalidates the existing project change feed',
      'approval commits the decision and reason while preserving all original raw values',
      'accepted material receipt retry and lookup preserve the original result without another event',
      'same material submission cannot replace any original raw field',
      'material rejection retains its canonical reason',
      'outside order amount and delivery details commit in one canonical transaction',
      'ETA only changes its selected delivery fields',
      'physical receipt stores only the explicitly entered quantity',
      'later outside amount correction preserves the original exact decimal spelling',
      'original decision receipt is immutable after later delivery and amount changes',
      'blank optional amount and received quantity stay unknown instead of inventing full delivery',
      'invalid optional amount cannot partially order material',
      'aged fresh delivery dates leave the complete material unchanged',
      'detail writer failure rolls back the earlier canonical order and audit events',
      'receipt failure rolls back material state and details atomically',
      'engineering read access cannot approve or invent ordering permission',
      'ordering delegation invalidates project sources without granting material approval',
      'material ABA invalidates an otherwise identical retained target',
      'pending supplier request cannot be replaced with an outside material order',
      'outside replacement preserves the rejected original supplier identity without accepting or paying it',
      'accepted supplier pricing remains separate from outside amount correction and physical receipt',
      'India material policy midnight expires projection even when project timezone differs',
      'material policy boundary never shortens the independent authorization expiry',
      'removed material still exposes only its immutable original receipt under current project read access',
      'supplier account cannot inspect another company material receipt',
      'in-flight material receipt lookup remains unknown and nonblocking',
      'equal material submissions share one original receipt and canonical transition',
      'concurrent original raw replacement is rejected',
      'distinct material receipts serialize project-first without foreign-key deadlock',
      'rolled-back delivery leaves no phantom material receipt',
      'hosted details writer and typed command share safe project-first locking',
      'committed linked supplier ABA holds the material command without lock inversion',
      'rolled-back linked supplier ABA permits the unchanged original material command',
      'standalone supplier source generation invalidates the projected material inventory',
      'new material source metadata is registered in the existing feed dependency inventory',
      'no failed material command leaves an accepted-looking placeholder',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
