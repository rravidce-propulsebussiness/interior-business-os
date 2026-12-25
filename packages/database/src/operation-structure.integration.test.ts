import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.skipIf(!process.env.TEST_DATABASE_URL)(
  'retains schedule structure originals through canonical transactions current RLS and competing PostgreSQL sessions',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-operation-structure.mjs'],
      {
        encoding: 'utf8',
        env: process.env,
        timeout: 1800000,
        maxBuffer: 24 * 1024 * 1024,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    for (const label of [
      'applied structure RPC types match the generated catalog',
      'complete current entity sources and unknown receipt reads do not reserve commands or mutate business records',
      'all five canonical actions retain exact original receipts and change only their physical record version',
      'independent unchanged creations for one plan remain eligible and keep separate command identities',
      'existing configuration changes keep immutable original effects and reject stale row sources',
      'padded two-hundred-codepoint physical names and titles preserve their exact canonical text across all entities',
      'historical descriptions and block reasons above twenty thousand characters remain complete through source reads and canonical blank edits',
      'blank optional edits preserve saved references dates and numbers while exact raw text survives canonical conversion',
      'unfinished invalid overflow foreign reference and surplus inputs cannot reserve an original or mutate canonical state',
      'dependency cycles and self references are rejected while canonical add remove and no-op row effects remain exact',
      'current estimate scope normalizes its authoritative commercial source without rewriting the retained original',
      'receipt completion failure rolls back every physical mutation event epoch and original reservation atomically',
      'incorrect canonical field or parent effects cannot produce a synthetic acknowledgment and roll back atomically',
      'independent entity read authority recovers originals after write and execution access loss without granting authoring or another actor proof',
      'reference directories honor current RLS visibility while narrow unchanged reference eligibility preserves authorized saved relationships',
      'same original concurrent deliveries share one canonical effect and receipt lookup remains nonblocking',
      'concurrent reuse of a submission identity cannot substitute raw values or predecessor relationships',
      'rolled back first deliveries leave no phantom reservation and one competing delivery commits exactly once',
      'competing independent creations remain eligible while edits to the same row reject stale original sources',
      'current permissions are rechecked after competing revocations and inverse row locks fail safely without deadlock',
      'physical source ABA changes and epoch rollover invalidate old review without erasing original receipt evidence',
      'complete source count and aggregate byte bounds fail closed without truncated authority or original loss',
      'original receipt recovery survives record removal while cross-company anonymous and private-proof mutation paths stay closed',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
    expect(result.stdout).toMatch(
      /PASS: \d+ real competing PostgreSQL sessions cases including \d+ observed lock waits completed without deadlocks/,
    );
  },
  1810000,
);
