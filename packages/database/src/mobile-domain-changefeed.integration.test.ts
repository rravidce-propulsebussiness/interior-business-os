import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';

const enabled = Boolean(process.env.TEST_DATABASE_URL);

describe.skipIf(!enabled)(
  'mobile domain incremental changefeed contracts',
  () => {
    it('tracks commit-ordered lead, quotation and customer deltas and tombstones', () => {
      execFileSync(
        process.execPath,
        ['packages/database/scripts/test-mobile-domain-changefeed.mjs'],
        { stdio: 'inherit', env: process.env },
      );
    }, 300_000);
  },
);
