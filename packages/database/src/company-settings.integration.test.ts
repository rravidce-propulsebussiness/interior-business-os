import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains atomic company settings receipts and serializes authoritative website and template changes',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-company-settings.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 300000,
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    const evidence = result.stdout + result.stderr;
    for (const section of [
      'company',
      'branding',
      'billing',
      'invoice_template',
      'workflow',
      'draft_branding',
    ]) {
      expect(evidence).toContain(
        'PASS: ' +
          section +
          ' save binds exact original raw values target and canonical next version',
      );
      expect(evidence).toContain(
        'PASS: ' +
          section +
          ' lost reply recovers the original without another write',
      );
    }
    for (const label of [
      'Settings RPC generated types match the applied schema',
      'unknown Settings receipt does not dispatch or allocate a source',
      'invalid settings leave business rows generations audit and receipts unchanged',
      'a fresh UUID cannot replay a stale settings source',
      'in-flight Settings receipt lookup is nonblocking unknown and performs no write',
      'equal concurrent Settings submissions recover one original receipt',
      'rolled-back Settings delivery admits the waiting original exactly once',
      'distinct Settings submissions serialize before receipt FKs and reject only the stale source',
      'independent company and workflow settings both commit under one company lock',
      'committed website settings invalidate the waiting retained source',
      'rolled-back website settings preserve the waiting retained source',
      'website changes wait beyond retained receipt creation until the original transaction commits',
      'committed shared-template ABA rejects the waiting frozen selection',
      'rolled-back shared-template ABA preserves the waiting frozen selection',
      'shared template mutation waits beyond selection receipt creation until commit',
    ])
      expect(evidence).toContain('PASS: ' + label);
  },
  310000,
);
