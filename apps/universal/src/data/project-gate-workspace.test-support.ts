/// <reference types="node" />
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  decodeUniversalProjectGateV2Request,
  type UniversalProjectGateV2Request,
} from '@business-os/core/universal-project-gate-admission';
import {
  configuration,
  projectAuthFixture,
  projectGateIds as ids,
} from '../auth/project-gate-fixture.test-support';
import { ProjectGateV2Transport } from '../auth/project-gate-v2-transport';
import type { ProjectGateReadAdmission } from '../auth/project-gate-admission-transport';
import { sameOriginal } from './outbox';
import {
  openProjectGateWorkspace,
  type ProjectGateEnvironment,
} from './project-gate-workspace';
import type { WorkspaceProjectGateCommandEnvelope } from './workspace-command-types';
import { openTestWorkspace } from './workspace-test-fixture.mjs';

export { ids };
export const gateFields = Object.freeze({
  kind: 'security_round',
  description: '  Door check 🪵  ',
  notes: 'Raw\n  保留  ',
});
/** Actual client transports/controller + disk-backed SQLite, with explicitly
 * synthetic HTTP admission and receipt services. This is not SQLCipher proof. */
export function createProjectGateWorkspaceFixture() {
  const auth = projectAuthFixture();
  const directory = mkdtempSync(join(tmpdir(), 'gate-workspace-'));
  const file = join(directory, 'workspace.sqlite');
  const base = Date.parse('2026-12-25T10:00:00.000Z');
  let clock = 1000;
  let online = true;
  let held = 0;
  let commitMode: 'confirmed' | 'unknown' | 'lost-after-commit' = 'confirmed';
  let receiptVisible = true;
  let incarnation: string = ids.incarnation;
  let maySubmit = true;
  let head = 9007199254740995n;
  let afterRun:
    ((sql: string, params: unknown[]) => Promise<void> | void) | undefined;
  const connections: Awaited<ReturnType<typeof openTestWorkspace>>[] = [];
  const parents: ProjectGateReadAdmission[] = [];
  const releases: (() => void)[] = [];
  const receipts = new Map<
    string,
    {
      original: UniversalProjectGateV2Request['original'];
      receipt: {
        ok: true;
        operation: 'gate_add';
        projectId: string;
        entryId: string;
        submissionId: string;
      };
    }
  >();
  const instant = () => base + clock - 1000;
  auth.request.mockImplementation(async (url, init) => {
    const location = new URL(url);
    if (location.pathname.endsWith('/admission')) {
      if (!maySubmit && location.searchParams.get('purpose') === 'command')
        return new Response('', { status: 403 });
      const value = auth.wire(url);
      for (const grant of [value.authority, value.authority.readAuthority]) {
        grant.observedAt = new Date(instant()).toISOString();
        grant.expiresAt = new Date(instant() + 300000).toISOString();
        grant.target.projectIncarnation = incarnation;
        grant.target.siteStage = maySubmit ? 'execution' : 'handover';
      }
      value.authority.access.submit = maySubmit;
      value.snapshot.cursor.generation = incarnation;
      value.snapshot.cursor.revision = head.toString();
      value.snapshot.records[0].site_stage = maySubmit
        ? 'execution'
        : 'handover';
      return Response.json(value);
    }
    const mode = location.pathname.endsWith('/v2/commit')
      ? 'commit'
      : location.pathname.endsWith('/v2/receipt')
        ? 'receipt'
        : null;
    if (!mode) throw new Error('Unexpected synthetic project-gate route');
    const input = decodeUniversalProjectGateV2Request(
      JSON.parse(String(init.body)),
      mode,
    );
    const old = receipts.get(input.original.id);
    if (old && !sameOriginal(old.original, input.original))
      return new Response('', { status: 409 });
    const response = (receipt: typeof old) =>
      Response.json({
        ...input,
        outcome: receipt ? 'confirmed' : 'unknown',
        receipt: receipt?.receipt ?? null,
      });
    if (mode === 'receipt') return response(receiptVisible ? old : undefined);
    if (old) return response(old);
    if (commitMode === 'unknown') return response(undefined);
    const retained = {
      original: input.original,
      receipt: {
        ok: true as const,
        operation: 'gate_add' as const,
        projectId: ids.project,
        entryId: ids.entry,
        submissionId: input.original.id,
      },
    };
    receipts.set(input.original.id, retained);
    if (commitMode === 'lost-after-commit')
      throw new Error('Synthetic lost response after canonical append');
    return response(retained);
  });
  const environment: ProjectGateEnvironment = {
    online: () => online,
    holdTransaction() {
      held++;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          held--;
        }
      };
    },
  };
  return {
    auth,
    file,
    environment,
    held: () => held,
    advance(ms: number) {
      clock += ms;
      auth.clock(clock);
    },
    setOnline(value: boolean) {
      online = value;
    },
    setCommitMode(value: typeof commitMode) {
      commitMode = value;
    },
    showReceipts(value: boolean) {
      receiptVisible = value;
    },
    setIncarnation(value: string) {
      incarnation = value;
    },
    setMaySubmit(value: boolean) {
      maySubmit = value;
      head++;
    },
    afterRun(callback: typeof afterRun) {
      afterRun = callback;
    },
    releaseOnCleanup(callback: () => void) {
      releases.push(callback);
    },
    calls(action: 'admission' | 'commit' | 'receipt') {
      return auth.request.mock.calls.filter(([url]) =>
        new URL(url).pathname.endsWith('/' + action),
      );
    },
    savedCommands(): WorkspaceProjectGateCommandEnvelope[] {
      const raw = new DatabaseSync(file, { readOnly: true });
      try {
        return raw
          .prepare(
            "SELECT json FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' AND module='workspace-commands' ORDER BY id",
          )
          .all()
          .map(
            (row) =>
              JSON.parse(
                String(row.json),
              ) as WorkspaceProjectGateCommandEnvelope,
          );
      } finally {
        raw.close();
      }
    },
    async open() {
      clock++;
      auth.clock(clock);
      const admissions = auth.create();
      const parent = await admissions.load(ids.project);
      parents.push(parent);
      const connection = await openTestWorkspace(file, parent.options, {
        afterRun: (sql: string, params: unknown[]) => afterRun?.(sql, params),
      });
      connections.push(connection);
      const store = connection.workspace;
      await parent.install(store);
      const coordinator = openProjectGateWorkspace({
        store,
        parent,
        requestId: auth.requestId,
        now: parent.options.now!,
        loadAdmission: (purpose) => admissions.admit(parent, purpose),
        createTransport: (authorize) =>
          new ProjectGateV2Transport(
            configuration,
            auth.tokens,
            auth.lifecycle,
            authorize,
            auth.request,
          ),
      });
      return { parent, store, connection, coordinator };
    },
    async close() {
      for (const release of releases) release();
      for (const parent of parents) parent.close();
      for (const connection of connections)
        await connection.close().catch(() => undefined);
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
