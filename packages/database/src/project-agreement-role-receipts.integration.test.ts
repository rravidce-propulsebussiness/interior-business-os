import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';

const enabled = Boolean(process.env.TEST_DATABASE_URL);

describe.skipIf(!enabled)(
  'project agreement and role receipt contracts',
  () => {
    it('enforces idempotent canonical agreement and role receipts', () => {
      execFileSync(
        process.execPath,
        ['packages/database/scripts/test-project-agreement-role-receipts.mjs'],
        { stdio: 'inherit', env: process.env },
      );
    }, 300_000);
  },
);
