import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains all eight work-order and measurement actions through canonical effects and competing transactions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-work-orders.mjs'],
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
      'complete sources and unknown receipts are read-only and satisfy the shared contract',
      'raw creation and canonical costs commit once with an immutable original receipt',
      'all eight actions preserve canonical rounding evidence documents and exact parent version effects',
      'unfinished invalid out-of-scope and over-quantity commands reserve nothing and leave all effects unchanged',
      'private cost ABA invalidates review and receipt failure rolls back the entire canonical transaction',
      'competing same-original deliveries share one effect while uncertain receipt reads remain nonblocking',
      'concurrent UUID reuse cannot replace raw values or manufacture another original',
      'independent creations serialize without collapsing their preparation identities',
      'rolled back attempts leave no phantom receipt and a matching retry commits once',
      'read-only actors receive no private costs or another actors original receipts',
      'capacity overflow is explicit and never truncates an editable source',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  490000,
);
