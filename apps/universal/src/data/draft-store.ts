import type { Scope } from './outbox.ts';
import type { SqlDriver } from './sqlite-outbox.ts';

export type LocalDraft = Readonly<{ revision: number; body: string }>;

export const draftSchema = `CREATE TABLE IF NOT EXISTS v3_local_draft (
  user_id TEXT NOT NULL, organization_id TEXT NOT NULL,
  draft_key TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0),
  body TEXT NOT NULL,
  PRIMARY KEY (user_id, organization_id, draft_key)
);`;

export function validateDraftWrite(expected: number | null, body: string): void {
  if (expected !== null && (!Number.isSafeInteger(expected) || expected < 1 || expected >= Number.MAX_SAFE_INTEGER)) {
    throw Error('Invalid draft revision');
  }
  if (typeof body !== 'string' || body.length > 65536) throw Error('Invalid draft body size');
  const value: unknown = JSON.parse(body);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Draft must be a JSON object');
}

// Unfinished forms are separate from server projections and immutable commands.
// A stale editor cannot replace another editor's saved work.
export function createDraftStore(db: SqlDriver, scope: Scope) {
  const owner = { ...scope };
  function key(draftKey: string) {
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(draftKey)) throw Error('Invalid draft key');
    return [owner.userId, owner.organizationId, draftKey];
  }
  return {
    initialize: () => db.exec(draftSchema),
    read: (draftKey: string) => db.get<LocalDraft>(
      'SELECT revision, body FROM v3_local_draft WHERE user_id = ? AND organization_id = ? AND draft_key = ?',
      ...key(draftKey),
    ),
    async save(draftKey: string, expected: number | null, body: string): Promise<LocalDraft> {
      validateDraftWrite(expected, body);
      const keys = key(draftKey);
      const row = expected === null
        ? await db.get<LocalDraft>(
          'INSERT INTO v3_local_draft (user_id, organization_id, draft_key, revision, body) VALUES (?, ?, ?, 1, ?) ON CONFLICT DO NOTHING RETURNING revision, body',
          ...keys, body,
        )
        : await db.get<LocalDraft>(
          'UPDATE v3_local_draft SET revision = revision + 1, body = ? WHERE user_id = ? AND organization_id = ? AND draft_key = ? AND revision = ? RETURNING revision, body',
          body, ...keys, expected,
        );
      if (!row) throw Error('Draft changed in another editor; reload before saving');
      return row;
    },
  };
}
