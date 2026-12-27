/// <reference types="node" />

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { vi } from 'vitest';
import {
  universalLeadEditRequestSchema,
  parseUniversalLeadEditBody,
  type UniversalLeadEditBody,
  type UniversalLeadEditOriginal,
} from '@business-os/core/universal-lead-edit';
import type {
  UniversalLeadEditAdmission,
  UniversalLeadEditAdmissionPurpose,
} from '@business-os/core/universal-lead-edit-admission';
import type { AdmissionLifecycle } from '../auth/admission-lifecycle-types';
import { LeadEditAdmissionTransport } from '../auth/lead-edit-admission-transport';
import {
  LeadEditTransport,
  type LeadEditRequestAuthorityResolver,
} from '../auth/lead-edit-transport';
import { LeadReadV2Transport } from '../auth/lead-read-v2-transport';
import {
  bootstrapFixture,
  configuration,
  ids,
} from '../auth/lead-read-v2-fixture.test-support';
import type { UniversalFetch } from '../auth/scoped-api';
import { SessionEpoch } from '../auth/session-epoch';
import {
  openLeadEditWorkspace,
  type LeadEditEnvironment,
} from './lead-edit-workspace';
import { sameOriginal } from './outbox';
import type { WorkspaceCommandEnvelope } from './workspace-command-types';
import { openTestWorkspace } from './workspace-test-fixture.mjs';

export const otherLeadId = '77777777-7777-4777-8777-777777777777';
export { ids };
type Fields = UniversalLeadEditBody['fields'];
type FixtureLead = {
  version: number;
  branchId: string | null;
  fields: Fields;
};
type RetainedReceipt = {
  original: UniversalLeadEditOriginal;
  receipt: {
    operation: 'lead_edit';
    submissionId: string;
    leadId: string;
    baseVersion: number;
    committedVersion: number;
  };
};
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Synthetic HTTP issuer and receipt service around the production client
 * transports, coordinator and local SQLite engine. No hosted service, live
 * tenant, production write or device encryption is exercised by this fixture. */
export function createLeadEditWorkspaceFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'lead-edit-workspace-'));
  const file = join(directory, 'workspace.sqlite');
  const base = Date.parse('2026-12-25T12:00:00.000Z');
  const scope = { userId: ids.user, organizationId: ids.organization };
  const epoch = new SessionEpoch();
  epoch.set(scope.userId, scope.organizationId);
  let clock = 1000;
  let sequence = 0;
  let online = true;
  let foreground = true;
  let enrollmentGeneration: string = ids.other;
  let commitMode: 'confirmed' | 'unknown' | 'lost-after-commit' = 'confirmed';
  let receiptVisible = true;
  let held = 0;
  let afterRun:
    ((sql: string, params: unknown[]) => Promise<void> | void) | undefined;
  const listeners = new Set<() => void>();
  const connections: Awaited<ReturnType<typeof openTestWorkspace>>[] = [];
  const parents: { close(): void }[] = [];
  const releases: (() => void)[] = [];
  const receipts = new Map<string, RetainedReceipt>();
  const leads = new Map<string, FixtureLead>([
    [
      ids.record,
      {
        version: 7,
        branchId: null,
        fields: {
          name: '  Fresh baseline  ',
          phone: '+919999999999',
          location: '  Pune  ',
          notes: 'Raw 🧱\n  ',
        },
      },
    ],
    [
      otherLeadId,
      {
        version: 3,
        branchId: ids.other,
        fields: {
          name: '  Other lead  ',
          phone: '+919999999998',
          location: 'Mumbai',
          notes: 'Another exact target',
        },
      },
    ],
  ]);
  const instant = () => base + clock - 1000;
  const requestId = () =>
    `99999999-9999-4999-8999-${String(++sequence).padStart(12, '0')}`;
  const lifecycle: AdmissionLifecycle = {
    isForeground: () => foreground,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  function bootstrap() {
    const value = bootstrapFixture();
    value.authority.observedAt = new Date(instant()).toISOString();
    value.authority.expiresAt = new Date(instant() + 900000).toISOString();
    value.authority.context.grants.push({
      permission: 'lead.manage',
      scope: { kind: 'organization' },
    });
    const row = value.snapshot.records[0]!;
    value.snapshot.records = [...leads.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([leadId, lead]) => ({
        ...row,
        id: leadId,
        version: lead.version,
        branch_id: lead.branchId,
        ...lead.fields,
      }));
    value.snapshot.recordCount = value.snapshot.records.length;
    return value;
  }
  function admission(request: URL): UniversalLeadEditAdmission {
    const leadId = request.searchParams.get('leadId')!;
    const lead = leads.get(leadId);
    if (!lead) throw new Error('Synthetic target missing');
    const purpose = request.searchParams.get(
      'purpose',
    ) as UniversalLeadEditAdmissionPurpose;
    const read = bootstrap().authority;
    // Stable opaque fixture identity only, not a server authority verifier.
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          purpose,
          enrollmentGeneration,
          leadId,
          lead.branchId,
          lead.version,
          purpose === 'command' ? lead.fields : null,
        ]),
      )
      .digest('hex');
    return {
      version: 1,
      scope: { ...scope },
      requestId: request.searchParams.get('requestId')!,
      purpose,
      authority: {
        issuer: 'business-os/universal-lead-edit-admission-v1',
        scope: { ...scope },
        fingerprint,
        observedAt: read.observedAt,
        expiresAt: new Date(instant() + 300000).toISOString(),
        readAuthority: read,
        editEnrollment: {
          generation: enrollmentGeneration,
          reviewedUntil: new Date(base + 3600000).toISOString(),
        },
        target: {
          leadId,
          branchId: lead.branchId,
          currentVersion: lead.version,
          lifecycle: 'open',
        },
        capabilities: [
          {
            domain: 'lead',
            operation: 'lead_edit',
            scope: { kind: 'record', id: leadId, branchId: lead.branchId },
            ...(purpose === 'command'
              ? {
                  actions: ['draft:read', 'draft:write', 'command:create'],
                  baseVersion: lead.version,
                  fields: ['name', 'phone', 'location', 'notes'],
                }
              : { actions: ['receipt:read'] }),
          },
        ],
      },
      baseline:
        purpose === 'command'
          ? { leadId, baseVersion: lead.version, fields: { ...lead.fields } }
          : null,
    } as UniversalLeadEditAdmission;
  }
  const request = vi.fn<UniversalFetch>(async (url, init) => {
    const location = new URL(url);
    if (location.pathname.endsWith('/v2/snapshot')) {
      const value = bootstrap();
      value.requestId = location.searchParams.get('requestId')!;
      return Response.json(value);
    }
    if (location.pathname.endsWith('/edit/admission'))
      return Response.json(admission(location));
    if (
      !location.pathname.endsWith('/edit/commit') &&
      !location.pathname.endsWith('/edit/receipt')
    )
      throw new Error('Unexpected synthetic route');
    const input = universalLeadEditRequestSchema.parse(
      JSON.parse(String(init.body)),
    );
    const original = input.original;
    const old = receipts.get(original.id);
    if (old && !sameOriginal(old.original, original))
      return new Response('', { status: 409 });
    const unknown = () =>
      Response.json({
        version: 1,
        outcome: 'unknown',
        original,
        receipt: null,
      });
    if (location.pathname.endsWith('/edit/receipt'))
      return old && receiptVisible
        ? Response.json({ version: 1, outcome: 'confirmed', ...old })
        : unknown();
    if (old) return Response.json({ version: 1, outcome: 'confirmed', ...old });
    if (commitMode === 'unknown') return unknown();
    const body = parseUniversalLeadEditBody(original.body);
    const lead = leads.get(body.leadId);
    if (!lead || lead.version !== body.baseVersion)
      return new Response('', { status: 409 });
    const receipt: RetainedReceipt['receipt'] = {
      operation: 'lead_edit',
      submissionId: original.id,
      leadId: body.leadId,
      baseVersion: body.baseVersion,
      committedVersion: body.baseVersion + 1,
    };
    receipts.set(original.id, { original, receipt });
    lead.fields = { ...body.fields };
    lead.version++;
    if (commitMode === 'lost-after-commit')
      throw new Error('Synthetic lost response after commit');
    return Response.json({
      version: 1,
      outcome: 'confirmed',
      original,
      receipt,
    });
  });
  const tokens = {
    scope: epoch,
    getAccessToken: vi.fn(async () => 'fixture.access.token'),
  };
  const transportDependencies = {
    request,
    requestId,
    lifecycle,
    monotonic: () => clock,
  };
  const environment: LeadEditEnvironment = {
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
    scope,
    epoch,
    tokens,
    request,
    environment,
    leads,
    held: () => held,
    advance(ms: number) {
      clock += ms;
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
    changeEnrollment(value: string) {
      enrollmentGeneration = value;
    },
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
    afterRun(callback: typeof afterRun) {
      afterRun = callback;
    },
    releaseOnCleanup(callback: () => void) {
      releases.push(callback);
    },
    calls(action: 'commit' | 'receipt' | 'admission') {
      return request.mock.calls.filter(([url]) =>
        new URL(url).pathname.endsWith('/edit/' + action),
      );
    },
    savedCommands(): WorkspaceCommandEnvelope[] {
      const raw = new DatabaseSync(file, { readOnly: true });
      try {
        return raw
          .prepare(
            "SELECT json FROM v3_workspace_rows WHERE namespace='verified' AND user_id=? AND organization_id=? AND kind='draft' AND module='workspace-commands' ORDER BY id",
          )
          .all(scope.userId, scope.organizationId)
          .map(
            (row) => JSON.parse(String(row.json)) as WorkspaceCommandEnvelope,
          );
      } finally {
        raw.close();
      }
    },
    retainPriorQueuedEncoding(id: string, encode: (body: string) => string) {
      // Offline fixture setup for a valid original retained by an earlier
      // serializer. Production code never rewrites an existing original.
      const raw = new DatabaseSync(file);
      try {
        const row = raw
          .prepare(
            "SELECT json FROM v3_workspace_rows WHERE namespace='verified' AND user_id=? AND organization_id=? AND kind='draft' AND module='workspace-commands' AND id=?",
          )
          .get(scope.userId, scope.organizationId, id);
        if (!row) throw new Error('Fixture command missing');
        const value = JSON.parse(String(row.json)) as WorkspaceCommandEnvelope;
        if (value.entry.state !== 'queued' || value.entry.attempts !== 0)
          throw new Error('Fixture must be undispatched');
        const body = encode(value.entry.body);
        parseUniversalLeadEditBody(body);
        raw
          .prepare(
            "UPDATE v3_workspace_rows SET json=? WHERE namespace='verified' AND user_id=? AND organization_id=? AND kind='draft' AND module='workspace-commands' AND id=?",
          )
          .run(
            JSON.stringify({ ...value, entry: { ...value.entry, body } }),
            scope.userId,
            scope.organizationId,
            id,
          );
        return body;
      } finally {
        raw.close();
      }
    },
    async open() {
      clock++;
      const parent = await new LeadReadV2Transport(
        configuration,
        tokens,
        transportDependencies,
      ).load();
      parents.push(parent);
      const connection = await openTestWorkspace(file, parent.options, {
        afterRun: (sql: string, params: unknown[]) => afterRun?.(sql, params),
      });
      connections.push(connection);
      const store = connection.workspace;
      await parent.install(store);
      const editTransport = new LeadEditAdmissionTransport(
        configuration,
        tokens,
        parent,
        transportDependencies,
      );
      const dependencies = {
        store,
        parent,
        requestId,
        now: parent.options.now!,
        loadAdmission: (
          leadId: string,
          purpose: UniversalLeadEditAdmissionPurpose,
        ) => editTransport.load(leadId, purpose),
        createTransport: (authorize: LeadEditRequestAuthorityResolver) =>
          new LeadEditTransport(
            configuration,
            tokens,
            lifecycle,
            request,
            authorize,
          ),
      };
      const coordinator = openLeadEditWorkspace(dependencies);
      return {
        store,
        parent,
        connection,
        coordinator,
        dependencies,
        environment,
      };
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
