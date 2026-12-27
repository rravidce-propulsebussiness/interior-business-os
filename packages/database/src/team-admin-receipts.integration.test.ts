import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';

const enabled = Boolean(process.env.TEST_DATABASE_URL);

describe.skipIf(!enabled)('team administration receipt contracts', () => {
  it('enforces idempotent canonical team and role receipts', () => {
    execFileSync(
      process.execPath,
      ['packages/database/scripts/test-team-admin-receipts.mjs'],
      { stdio: 'inherit', env: process.env },
    );
  }, 300_000);
});
