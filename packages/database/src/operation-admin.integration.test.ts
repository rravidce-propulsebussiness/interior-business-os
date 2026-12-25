import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains all five administration actions with exact canonical receipts, independent authority, current references and competing transactions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-admin.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 900000,
        maxBuffer: 32 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(
      'Administration contract passed: 10 exact shared receipts',
    );
    expect(result.stdout).toContain(
      'current read authority, independent references, write-revoked receipts, actor/tenant and inactive-profile isolation',
    );
    expect(result.stdout).toContain(
      'real row-lock waits and source-first NOWAIT',
    );
  },
  910000,
);
