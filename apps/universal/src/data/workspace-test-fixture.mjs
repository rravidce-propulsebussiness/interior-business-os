import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkspaceStore } from './workspace-core.ts';
import { createSqliteWorkspacePersistence } from './workspace-sqlite.ts';
import { createSerializedWorkspaceDriver } from './workspace-connection.ts';

// Deliberately synthetic unit-test authority. No production adapter imports this fixture.
export function testWorkspaceAuthority(scope, overrides = {}) {
  return {
    scope: { ...scope },
    fingerprint: 'a'.repeat(64),
    issuedAt: 0,
    expiresAt: 5000,
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: [
          'record:read',
          'projection:replace',
          'projection:delta',
          'draft:read',
          'draft:write',
          'draft:recover',
        ],
      },
      {
        module: 'workspace',
        scope: { kind: 'organization' },
        actions: ['settings:read', 'settings:write'],
      },
    ],
    ...overrides,
  };
}

// Synthetic Node SQLite fixture. Native encryption is tested separately on a compiled device.
export async function openTestWorkspace(file, options, hooks = {}) {
  const raw = new DatabaseSync(file);
  const executor = {
    async exec(sql) {
      await hooks.beforeExec?.(sql);
      raw.exec(sql);
      await hooks.afterExec?.(sql);
    },
    async get(sql, ...params) {
      const value = raw.prepare(sql).get(...params) ?? null;
      await hooks.afterGet?.(sql, params);
      return value;
    },
    async all(sql, ...params) {
      return raw.prepare(sql).all(...params);
    },
    async run(sql, ...params) {
      raw.prepare(sql).run(...params);
      await hooks.afterRun?.(sql, params);
    },
  };
  const driver = createSerializedWorkspaceDriver(executor, async () =>
    raw.close(),
  );
  try {
    const persistence = await createSqliteWorkspacePersistence(driver, options);
    const workspace = createWorkspaceStore(persistence, options);
    return { workspace, driver, raw, close: () => workspace.close() };
  } catch (error) {
    raw.close();
    throw error;
  }
}
export function workspaceFixture(t, scope, hooks = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'v3-unified-workspace-'));
  const connections = new Set();
  t.after(async () => {
    for (const connection of connections)
      await connection.close().catch(() => undefined);
    rmSync(directory, { recursive: true, force: true });
  });
  return async (owner = scope, extraHooks = {}) => {
    const connection = await openTestWorkspace(
      join(directory, 'workspace.sqlite'),
      {
        scope: owner,
        access: { kind: 'fixture' },
        now: () => 2000,
      },
      { ...hooks, ...extraHooks },
    );
    connections.add(connection);
    return connection;
  };
}
