import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';

const enabled = Boolean(process.env.TEST_DATABASE_URL);

describe.skipIf(!enabled)(
  'project curing and material request receipt contracts',
  () => {
    it('enforces idempotent canonical receipts and concurrent deduplication', () => {
      execFileSync(
        process.execPath,
        ['packages/database/scripts/test-project-curing-material-receipts.mjs'],
        { stdio: 'inherit', env: process.env },
      );
    }, 300_000);
  },
);
