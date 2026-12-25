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
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation);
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
    transaction: <T>(work: (transaction: WorkspaceSqlExecutor) => Promise<T>) =>
      enqueue(async () => {
        await connection.exec('BEGIN IMMEDIATE');
        try {
          // The callback receives only the raw connection. Re-enqueueing here would deadlock.
          const result = await work(connection);
          await connection.exec('COMMIT');
          return result;
        } catch (error) {
          try {
            await connection.exec('ROLLBACK');
          } catch {
            /* Preserve the original failure. */
          }
          throw error;
        }
      }),
    close: () => enqueue(closeConnection),
  };
}
