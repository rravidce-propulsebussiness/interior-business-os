import type {
  WorkspaceSqlDriver,
  WorkspaceSqlExecutor,
} from './workspace-sqlite.ts';

// Keep all public operations on the same private keyed SQLCipher connection. Expo exclusive
// transactions open a separate connection and do not inherit PRAGMA key from this connection.
export function createSerializedWorkspaceDriver(
  connection: WorkspaceSqlExecutor,
  closeConnection: () => Promise<void>,
): WorkspaceSqlDriver {
  let tail: Promise<unknown> = Promise.resolve();
  let closing: Promise<void> | undefined;
  let rollbackFailed = false;
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    if (closing) return Promise.reject(new Error('Workspace is closing'));
    const result = tail.then(() => {
      // Check at dispatch, including work queued before rollback failed.
      if (rollbackFailed) throw new Error('Workspace must be reopened');
      return operation();
    });
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  return {
    exec: (sql) => enqueue(() => connection.exec(sql)),
    run: (sql, ...params) => enqueue(() => connection.run(sql, ...params)),
    get: <T>(sql: string, ...params: (string | number | null)[]) =>
      enqueue(() => connection.get<T>(sql, ...params)),
    all: <T>(sql: string, ...params: (string | number | null)[]) =>
      enqueue(() => connection.all<T>(sql, ...params)),
    transaction: <T>(
      work: (transaction: WorkspaceSqlExecutor) => Promise<T>,
      guard?: () => void,
    ) =>
      enqueue(async () => {
        guard?.();
        await connection.exec('BEGIN IMMEDIATE');
        try {
          guard?.();
          // The callback receives only the raw connection. Re-enqueueing here would deadlock.
          const result = await work(connection);
          guard?.();
          // COMMIT dispatch is the linearization boundary. Retirement observed above
          // rolls back; JS cannot cancel a COMMIT already dispatched to the native DB.
          // Scope guards still hide late results, and revocation owns cache erasure.
          await connection.exec('COMMIT');
          return result;
        } catch (error) {
          try {
            await connection.exec('ROLLBACK');
          } catch {
            // A later write could otherwise join an uncertain transaction.
            rollbackFailed = true;
          }
          throw error;
        }
      }),
    close() {
      // Drain accepted operations and allow cleanup even after rollback failure.
      closing ??= tail.then(closeConnection);
      return closing;
    },
  };
}
