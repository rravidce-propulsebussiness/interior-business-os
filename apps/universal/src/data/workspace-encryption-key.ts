/**
 * Read the durable key before opening SQLite. Even opening and closing an
 * existing database can touch its journal. Missing keys must never trigger
 * SQLite access, replacement keys, or deletion of encrypted workspace files.
 */
export async function withWorkspaceEncryptionKey<T>(options: {
  readKey(): Promise<string | null>;
  hasLocalFiles(): boolean;
  generateKey(): Promise<string>;
  saveKey(key: string): Promise<void>;
  open(key: string): Promise<T>;
}): Promise<T> {
  let key = await options.readKey();
  if (key === null) {
    if (options.hasLocalFiles())
      throw new Error('Workspace encryption key is missing; data is preserved');
    key = await options.generateKey();
    if (!/^[0-9a-f]{64}$/.test(key))
      throw new Error('Invalid workspace encryption key');
    // Persist before creating any database file. A failed first open can
    // retry with the same key instead of leaving an unkeyed orphan file.
    await options.saveKey(key);
  }
  if (!/^[0-9a-f]{64}$/.test(key))
    throw new Error('Invalid workspace encryption key');
  return options.open(key);
}
