import type { ScopedWorkspaceStore, WorkspaceData } from './workspace-types.ts';

export type LocalDraft = Readonly<{ revision: number; body: string }>;

export function validateDraftWrite(
  expected: number | null,
  body: string,
): void {
  if (
    expected !== null &&
    (!Number.isSafeInteger(expected) ||
      expected < 1 ||
      expected >= Number.MAX_SAFE_INTEGER)
  ) {
    throw Error('Invalid draft revision');
  }
  if (typeof body !== 'string' || body.length > 65536)
    throw Error('Invalid draft body size');
  const value: unknown = JSON.parse(body);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Draft must be a JSON object');
}

// The incoming draft API is retained as a facade. It cannot open a second database or bypass the
// workspace lease, transactional CAS, durable write drain or scope retirement.
export function createDraftStore(
  workspace: ScopedWorkspaceStore,
  module = 'drafts',
) {
  function key(draftKey: string): string {
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(draftKey))
      throw Error('Invalid draft key');
    return draftKey;
  }
  return {
    initialize: async () => {
      await workspace.getSettings();
    },
    async read(draftKey: string): Promise<LocalDraft | null> {
      const draft = await workspace.getDraft(module, key(draftKey));
      return draft
        ? { revision: draft.revision, body: JSON.stringify(draft.data) }
        : null;
    },
    async save(
      draftKey: string,
      expected: number | null,
      body: string,
    ): Promise<LocalDraft> {
      validateDraftWrite(expected, body);
      const draft = await workspace.saveDraft(
        module,
        key(draftKey),
        JSON.parse(body) as WorkspaceData,
        expected,
      );
      return { revision: draft.revision, body: JSON.stringify(draft.data) };
    },
  };
}
