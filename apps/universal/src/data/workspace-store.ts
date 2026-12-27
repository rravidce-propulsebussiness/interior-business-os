import type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
} from './workspace-types.ts';
export type {
  ScopedWorkspaceStore,
  WorkspaceOptions,
  WorkspaceRecord,
  WorkspaceDraft,
  WorkspaceData,
} from './workspace-types.ts';

// Metro resolves .native.ts or .web.ts. Unsupported runtimes must not fall back to volatile storage.
export async function openWorkspaceStore(
  _options: WorkspaceOptions,
): Promise<ScopedWorkspaceStore> {
  void _options;
  throw new Error('No persistent workspace adapter for this platform');
}
