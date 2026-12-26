import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
it.skipIf(!process.env.TEST_DATABASE_URL)(
  'preserves distinct field writers, original evidence and receipts through real database races',
  () => {
    const result = spawnSync(
      process.execPath,
      ['packages/database/scripts/test-project-stage-field.mjs'],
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
      'work and legacy activity have distinct exact source identities',
      'field context and receipt reads have no write side effects',
      'unknown field lookup does not dispatch or reserve a receipt',
      'same stage index cannot substitute legacy activity writer for work',
      'field title substitution cannot retarget the canonical row',
      'invalid effective measurements remain unsent',
      'rejected field commands leave no placeholder or business mutation',
      'SQL field derivation matches JavaScript UTF16 and whitespace rules',
      'pause retains irrelevant invalid raw fields and unused upload without consuming bytes',
      'lost field response recovers one exact original receipt',
      'accepted field receipt lookup and retry never duplicate work events',
      'same submission cannot replace any original raw text or attachment',
      'work status ABA invalidates the retained source',
      'assignment preserves canonical status and exact raw crew',
      'work measurements normalize only canonical values while originals stay raw',
      'work complete reuses only the exact bound existing photograph',
      'optional work receipt binds the actual newly allocated canonical index',
      'optional work skip preserves the manager reason without inventing a change order',
      'contracted work still requires an approved active-contract change order',
      'passing field check requires explicit photo selection despite previous evidence',
      'failed field check updates its canonical linked record',
      'reopened field check keeps the same canonical record identity',
      'signed preceding work still blocks a field check pass',
      'legacy activity completion retains its own canonical writer and original note',
      'passed field check receipt pins the exact original linked record',
      'recorded field photo bytes cannot be replaced',
      'original field photo cannot be discarded while retained receipt references it',
      'field upload preparation does not mutate its reviewed source',
      'field upload bytes must match the original full descriptor',
      'failed field receipt atomically rolls back media and canonical completion',
      'failed field receipt leaves all prior work evidence and source state unchanged',
      'native field bytes registration completion and exact receipt commit atomically',
      'accepted field upload receipt recovery never needs the original bytes again',
      'field upload UUID cannot fabricate verified R2 evidence',
      'only trusted server verifier can attest field upload bytes',
      'verified field R2 commit transfers proof into exact current media generation',
      'assigned work remains unavailable to another site engineer',
      'retained work cannot bypass canonical assignee restriction',
      'quality inspector cannot mutate engineering work',
      'current quality inspector retains exact canonical field check actions',
      'completed stage removes every legacy checklist mutation grant',
      'hosted legacy checklist cannot alter completed or certified stage',
      'signed field order mutation invalidates existing raw source',
      'no failed field attempt leaves an accepted-looking receipt placeholder',
    ])
      expect(result.stderr).toContain('PASS: ' + label);
    for (const label of [
      'Field RPC generated types match the applied schema',
      'in-flight field receipt lookup remains unknown read-only and nonblocking',
      'equal field submissions retain one canonical event and original receipt',
      'same field submission cannot replace original raw text under concurrency',
      'rolled back field delivery leaves no receipt or lost canonical event',
      'distinct fresh field submissions serialize project-first without foreign-key deadlock',
      'committed field guidance ABA rejects a waiting stale field command',
      'committed field photograph identity ABA rejects a waiting stale field command',
      'committed field assignee ABA rejects a waiting stale field command',
      'rolled-back field guidance ABA permits the exact waiting field command',
      'rolled-back field photograph identity ABA permits the exact waiting field command',
      'rolled-back field assignee ABA permits the exact waiting field command',
    ])
      expect(result.stdout).toContain('PASS: ' + label);
  },
  310000,
);
