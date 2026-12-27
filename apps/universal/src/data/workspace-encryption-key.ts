/**
 * Read the durable key before opening SQLite. Even opening and closing an
 * existing database can touch its journal. Missing keys must never trigger
 * SQLite access, replacement keys, or deletion of encrypted workspace files.
 */
export async function withWorkspaceEncryptionKey<T>(options: {
  assertCurrent(): void;
  readKey(): Promise<string | null>;
  hasLocalFiles(): boolean;
  generateKey(): Promise<string>;
  saveKey(key: string): Promise<void>;
  open(key: string): Promise<T>;
}): Promise<T> {
  options.assertCurrent();
  let key = await options.readKey();
  options.assertCurrent();
  if (key === null) {
    if (options.hasLocalFiles())
      throw new Error('Workspace encryption key is missing; data is preserved');
    options.assertCurrent();
    key = await options.generateKey();
    options.assertCurrent();
    if (!/^[0-9a-f]{64}$/.test(key))
      throw new Error('Invalid workspace encryption key');
    // Persist before creating any database file. A failed first open can
    // retry with the same key instead of leaving an unkeyed orphan file.
    await options.saveKey(key);
    options.assertCurrent();
  }
  if (!/^[0-9a-f]{64}$/.test(key))
    throw new Error('Invalid workspace encryption key');
  options.assertCurrent();
  return options.open(key);
}

export type WorkspaceInitializationStage =
  | 'key-storage'
  | 'workspace-identity'
  | 'key-read'
  | 'key-file-inspection'
  | 'key-generation'
  | 'key-persistence'
  | 'database-open'
  | 'cipher-check'
  | 'key-application'
  | 'key-validation'
  | 'schema'
  | 'store';

/** A fixed diagnostic code only: never publish a native exception, file path,
 * database statement, key, or account identifier in the workspace UI. */
export class WorkspaceInitializationError extends Error {
  readonly stage: WorkspaceInitializationStage;

  constructor(stage: WorkspaceInitializationStage) {
    super('Local workspace initialization failed');
    this.name = 'WorkspaceInitializationError';
    this.stage = stage;
  }
}
