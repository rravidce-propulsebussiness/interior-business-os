import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';

const enabled = Boolean(process.env.TEST_DATABASE_URL);

describe.skipIf(!enabled)('project commercial receipt contracts', () => {
  it('enforces idempotent canonical advance and quotation link receipts', () => {
    execFileSync(
      process.execPath,
      ['packages/database/scripts/test-project-commercial-receipts.mjs'],
      { stdio: 'inherit', env: process.env },
    );
  }, 300_000);
});
