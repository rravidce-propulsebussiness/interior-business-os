import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { vi } from 'vitest';
import type { LeadIntakeRawCapture } from '@business-os/core/lead-intake';
import {
  canonicalLeadCreateValue,
  parseUniversalLeadCreateBody,
  universalLeadCreateRequestSchema,
  type UniversalLeadCreateCatalog,
  type UniversalLeadCreateResponse,
} from '@business-os/core/universal-lead-create';
import {
  universalLeadCreateExpected,
  universalLeadCreateOrigin,
  type UniversalLeadCreateAdmission,
  type UniversalLeadCreatePurpose,
} from '@business-os/core/universal-lead-create-admission';
import {
  leadCreateAdmissionFixture,
  leadCreateCatalog,
  leadCreateIds as ids,
  leadCreateScope,
} from '../../../../packages/core/src/universal-lead-create.test-support';
import {
  parseUniversalLeadEditBody,
  universalLeadEditRequestSchema,
} from '@business-os/core/universal-lead-edit';
import type {
  UniversalLeadEditAdmission,
  UniversalLeadEditAdmissionPurpose,
} from '@business-os/core/universal-lead-edit-admission';
import type { AdmissionLifecycle } from '../auth/admission-lifecycle-types';
import {
  LeadCreateAdmissionTransport,
  type ScopedLeadCreateAdmission,
} from '../auth/lead-create-admission-transport';
import {
  LeadCreateTransport,
  type LeadCreateRequestAuthorityResolver,
} from '../auth/lead-create-transport';
import { LeadEditAdmissionTransport } from '../auth/lead-edit-admission-transport';
import {
  LeadEditTransport,
  type LeadEditRequestAuthorityResolver,
} from '../auth/lead-edit-transport';
import { LeadReadV2Transport } from '../auth/lead-read-v2-transport';
import {
  bootstrapFixture,
  configuration,
  ids as readIds,
} from '../auth/lead-read-v2-fixture.test-support';
import type { UniversalFetch } from '../auth/scoped-api';
import { SessionEpoch } from '../auth/session-epoch';
import {
  openLeadCreateWorkspace,
  type LeadCreateEnvironment,
} from './lead-create-workspace';
import { openLeadEditWorkspace } from './lead-edit-workspace';
import { openLeadCommandRuntime } from './lead-command-runtime';
import { LEAD_CREATE_DRAFT_MODULE } from './lead-create-draft-data';
import { sameOriginal } from './outbox';
import type { WorkspaceCommandEnvelope } from './workspace-command-types';
import { openTestWorkspace } from './workspace-test-fixture.mjs';

export { ids, LEAD_CREATE_DRAFT_MODULE };
export const existingLeadId = readIds.record;
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
export function validCreateRaw(
  catalog: UniversalLeadCreateCatalog = leadCreateCatalog(),
): LeadIntakeRawCapture {
  return {
    name: '  Customer raw input  ',
    phone: ' +91 98765 43210 ',
    email: ' customer@example.invalid ',
    location: ' Chennai ',
    pincode: '600001',
    notes: '  New raw note\n保留🙂  ',
    service: 'construction',
    sourceId: catalog.sources[0]!.id,
    stageId: catalog.stages[0]!.id,
    construction: {
      projectType: 'residential',
      plotArea: '0100.50',
      floors: 'g1',
      builtUpArea: '',
      budget: ' 20 lakh ',
      timeline: '',
    },
    interior: {
      propertyType: 'apartment',
      bhk: '2_bhk',
      scope: 'selected_work',
      selectedWork: ['modular_kitchen'],
      style: '  Retained inactive subform  ',
      budget: '',
      timeline: '',
    },
    customAnswers: {},
  };
}

/** Actual production client admissions, command policies, workflow and SQLite.
 * HTTP issuer/CRM acceptance are synthetic; this is not hosted authorization,
 * server SQL, native encryption, a contact-uniqueness or device acceptance test. */
export function createLeadCreateWorkspaceFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'lead-create-workflow-'));
  const file = join(directory, 'workspace.sqlite');
  const base = Date.parse('2026-12-25T12:00:00.000Z');
  const scope = { ...leadCreateScope };
  const epoch = new SessionEpoch();
  epoch.set(scope.userId, scope.organizationId);
  let clock = 1000,
    sequence = 0,
    serverSequence = 0,
    revision = 4,
    held = 0;
  let online = true,
    foreground = true,
    receiptVisible = true;
  let enrollmentGeneration: string = ids.enrollment;
  let catalogEpoch = 'd'.repeat(64),
    readFingerprint = 'b'.repeat(64);
  let catalog = leadCreateCatalog();
  let mode: 'confirmed' | 'unknown' | 'lost-after-commit' = 'confirmed';
  let afterRun:
    ((sql: string, params: unknown[]) => Promise<void> | void) | undefined;
  let afterGet:
    ((sql: string, params: unknown[]) => Promise<void> | void) | undefined;
  let afterRelease: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const connections: Awaited<ReturnType<typeof openTestWorkspace>>[] = [];
  const parents: { close(): void }[] = [];
  const releases: (() => void)[] = [];
  const receipts = new Map<
    string,
    Extract<UniversalLeadCreateResponse, { outcome: 'confirmed' }>
  >();
  const template = bootstrapFixture().snapshot.records[0]!;
  const lead = {
    version: 7,
    fields: {
      name: '  Existing lead  ',
      phone: '+919888888888',
      location: '  Pune  ',
      notes: 'Existing raw\n',
    },
  };
  const created = new Map<
    string,
    ReturnType<typeof bootstrapFixture>['snapshot']['records'][number]
  >();
  const editReceipts = new Map<
    string,
    {
      original: ReturnType<
        typeof universalLeadEditRequestSchema.parse
      >['original'];
      receipt: {
        operation: 'lead_edit';
        submissionId: string;
        leadId: string;
        baseVersion: number;
        committedVersion: number;
      };
    }
  >();
  const instant = () => base + clock - 1000;
  const nextId = () =>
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
  function readAuthority() {
    const value = leadCreateAdmissionFixture().authority.readAuthority;
    value.fingerprint = readFingerprint;
    value.observedAt = new Date(instant()).toISOString();
    value.expiresAt = new Date(instant() + 900000).toISOString();
    value.context.grants.push({
      permission: 'lead.manage',
      scope: { kind: 'organization' },
    });
    return value;
  }
  function bootstrap() {
    const value = bootstrapFixture();
    value.scope = { ...scope };
    value.authority = readAuthority();
    value.snapshot.cursor.revision = String(revision);
    value.snapshot.records = [
      {
        ...template,
        id: existingLeadId,
        version: lead.version,
        ...lead.fields,
      },
      ...created.values(),
    ].sort((a, b) => a.id.localeCompare(b.id));
    value.snapshot.recordCount = value.snapshot.records.length;
    return value;
  }
  function admission(
    purpose: UniversalLeadCreatePurpose,
    draftId?: string,
    requestId: string = ids.request,
  ): UniversalLeadCreateAdmission {
    const value = leadCreateAdmissionFixture(purpose);
    const read = readAuthority();
    value.requestId = requestId;
    value.authority.readAuthority = read;
    value.authority.observedAt = read.observedAt;
    value.authority.expiresAt = new Date(instant() + 300000).toISOString();
    value.authority.createEnrollment = {
      generation: enrollmentGeneration,
      reviewedUntil: new Date(base + 3600000).toISOString(),
    };
    value.authority.catalogEpoch = catalogEpoch;
    if (value.purpose === 'command' || value.purpose === 'receipt-recovery') {
      if (!draftId) throw new Error('Synthetic capture required');
      value.authority.target.draftId = draftId;
      value.authority.capabilities[0].scope.id = draftId;
    }
    if (value.purpose === 'command') value.catalog = structuredClone(catalog);
    value.authority.fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          purpose,
          draftId ?? null,
          readFingerprint,
          enrollmentGeneration,
          catalogEpoch,
          value.catalog,
        ]),
      )
      .digest('hex');
    return value;
  }
  function editAdmission(
    purpose: UniversalLeadEditAdmissionPurpose,
    requestId: string,
  ): UniversalLeadEditAdmission {
    const read = readAuthority();
    return {
      version: 1,
      requestId,
      scope: { ...scope },
      purpose,
      authority: {
        issuer: 'business-os/universal-lead-edit-admission-v1',
        scope: { ...scope },
        fingerprint: createHash('sha256')
          .update(
            JSON.stringify([
              purpose,
              existingLeadId,
              lead.version,
              purpose === 'command' ? lead.fields : null,
            ]),
          )
          .digest('hex'),
        observedAt: read.observedAt,
        expiresAt: new Date(instant() + 300000).toISOString(),
        readAuthority: read,
        editEnrollment: {
          generation: ids.enrollment,
          reviewedUntil: new Date(base + 3600000).toISOString(),
        },
        target: {
          leadId: existingLeadId,
          branchId: null,
          currentVersion: lead.version,
          lifecycle: 'open',
        },
        capabilities: [
          {
            domain: 'lead',
            operation: 'lead_edit',
            scope: { kind: 'record', id: existingLeadId, branchId: null },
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
          ? {
              leadId: existingLeadId,
              baseVersion: lead.version,
              fields: { ...lead.fields },
            }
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
    if (location.pathname.endsWith('/create/admission'))
      return Response.json(
        admission(
          location.searchParams.get('purpose') as UniversalLeadCreatePurpose,
          location.searchParams.get('draftId') ?? undefined,
          location.searchParams.get('requestId')!,
        ),
      );
    if (location.pathname.endsWith('/edit/admission'))
      return Response.json(
        editAdmission(
          location.searchParams.get(
            'purpose',
          ) as UniversalLeadEditAdmissionPurpose,
          location.searchParams.get('requestId')!,
        ),
      );
    if (
      location.pathname.endsWith('/edit/commit') ||
      location.pathname.endsWith('/edit/receipt')
    ) {
      const input = universalLeadEditRequestSchema.parse(
        JSON.parse(String(init.body)),
      );
      const old = editReceipts.get(input.original.id);
      if (old && !sameOriginal(old.original, input.original))
        return new Response('', { status: 409 });
      if (location.pathname.endsWith('/edit/receipt'))
        return Response.json(
          old
            ? { version: 1, outcome: 'confirmed', ...old }
            : {
                version: 1,
                outcome: 'unknown',
                original: input.original,
                receipt: null,
              },
        );
      if (old)
        return Response.json({ version: 1, outcome: 'confirmed', ...old });
      const body = parseUniversalLeadEditBody(input.original.body);
      if (body.leadId !== existingLeadId || body.baseVersion !== lead.version)
        return new Response('', { status: 409 });
      const receipt = {
        operation: 'lead_edit' as const,
        submissionId: input.original.id,
        leadId: existingLeadId,
        baseVersion: lead.version,
        committedVersion: lead.version + 1,
      };
      lead.fields = { ...body.fields };
      lead.version++;
      revision++;
      const result = { original: input.original, receipt };
      editReceipts.set(input.original.id, result);
      return Response.json({ version: 1, outcome: 'confirmed', ...result });
    }
    if (
      !location.pathname.endsWith('/create/commit') &&
      !location.pathname.endsWith('/create/receipt')
    )
      throw new Error('Unexpected synthetic route');
    const input = universalLeadCreateRequestSchema.parse(
      JSON.parse(String(init.body)),
    );
    const purpose = location.pathname.endsWith('/commit')
      ? 'command'
      : 'receipt-recovery';
    const current = admission(purpose, input.origin.draftId, input.original.id);
    if (
      canonicalLeadCreateValue(input.expected) !==
      canonicalLeadCreateValue(universalLeadCreateExpected(current))
    )
      return new Response('', { status: 409 });
    if (
      purpose === 'command' &&
      canonicalLeadCreateValue(input.origin) !==
        canonicalLeadCreateValue(universalLeadCreateOrigin(current))
    )
      return new Response('', { status: 409 });
    const old = receipts.get(input.original.id);
    if (
      old &&
      (!sameOriginal(old.original, input.original) ||
        canonicalLeadCreateValue(old.origin) !==
          canonicalLeadCreateValue(input.origin))
    )
      return new Response('', { status: 409 });
    const unknown = () =>
      Response.json({
        version: 1,
        outcome: 'unknown',
        original: input.original,
        origin: input.origin,
        receipt: null,
      });
    if (purpose === 'receipt-recovery')
      return old && receiptVisible ? Response.json(old) : unknown();
    if (old) return Response.json(old);
    if (mode === 'unknown') return unknown();
    const body = parseUniversalLeadCreateBody(input.original.body);
    const leadId = `77777777-7777-4777-8777-${String(++serverSequence).padStart(12, '0')}`;
    const leadNumber = 'LEAD-2026-' + String(serverSequence).padStart(6, '0');
    const accepted: Extract<
      UniversalLeadCreateResponse,
      { outcome: 'confirmed' }
    > = {
      version: 1,
      outcome: 'confirmed',
      original: input.original,
      origin: input.origin,
      receipt: {
        operation: 'lead_create',
        submissionId: input.original.id,
        draftId: input.origin.draftId,
        leadId,
        leadNumber,
        committedVersion: 1,
      },
    };
    receipts.set(input.original.id, accepted);
    created.set(leadId, {
      ...template,
      id: leadId,
      version: 1,
      name: body.name,
      phone: body.phone,
      email: body.email,
      location: body.location,
      notes: body.notes,
      lead_number: leadNumber,
    });
    revision++;
    if (mode === 'lost-after-commit')
      throw new Error('Synthetic lost response after accepted creation');
    return Response.json(accepted);
  });
  const tokens = {
    scope: epoch,
    getAccessToken: vi.fn(async () => 'fixture.access.token'),
  };
  const transportDependencies = {
    request,
    requestId: nextId,
    lifecycle,
    monotonic: () => clock,
  };
  const environment: LeadCreateEnvironment = {
    online: () => online,
    holdTransaction() {
      held++;
      let done = false;
      return () => {
        if (!done) {
          done = true;
          held--;
          afterRelease?.();
        }
      };
    },
  };
  const readRows = (module: string) => {
    const raw = new DatabaseSync(file, { readOnly: true });
    try {
      return raw
        .prepare(
          "SELECT id,revision,deleted,json,authorization_json FROM v3_workspace_rows WHERE namespace='verified' AND user_id=? AND organization_id=? AND kind='draft' AND module=? ORDER BY id",
        )
        .all(scope.userId, scope.organizationId, module);
    } finally {
      raw.close();
    }
  };
  return {
    scope,
    epoch,
    tokens,
    lifecycle,
    request,
    environment,
    lead,
    held: () => held,
    serverCreates: () => serverSequence,
    receipts,
    advance(ms: number) {
      clock += ms;
    },
    setOnline(value: boolean) {
      online = value;
    },
    setCommitMode(value: typeof mode) {
      mode = value;
    },
    showReceipts(value: boolean) {
      receiptVisible = value;
    },
    changeEnrollment(value: string) {
      enrollmentGeneration = value;
    },
    changeCatalog(
      value: UniversalLeadCreateCatalog,
      epochValue: string = 'e'.repeat(64),
    ) {
      catalog = structuredClone(value);
      catalogEpoch = epochValue;
    },
    changeReadFingerprint(value: string) {
      readFingerprint = value;
    },
    transition(value: boolean) {
      foreground = value;
      for (const listener of [...listeners]) listener();
    },
    afterRun(callback: typeof afterRun) {
      afterRun = callback;
    },
    afterGet(callback: typeof afterGet) {
      afterGet = callback;
    },
    afterRelease(callback: typeof afterRelease) {
      afterRelease = callback;
    },
    releaseOnCleanup(callback: () => void) {
      releases.push(callback);
    },
    calls(
      action: 'commit' | 'receipt' | 'admission',
      family: 'create' | 'edit' = 'create',
    ) {
      return request.mock.calls.filter(([url]) =>
        new URL(url).pathname.endsWith('/' + family + '/' + action),
      );
    },
    savedCommands(): WorkspaceCommandEnvelope[] {
      return readRows('workspace-commands').map(
        (row) => JSON.parse(String(row.json)) as WorkspaceCommandEnvelope,
      );
    },
    savedCaptures() {
      return readRows(LEAD_CREATE_DRAFT_MODULE);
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
        afterGet: (sql: string, params: unknown[]) => afterGet?.(sql, params),
      });
      connections.push(connection);
      const store = connection.workspace;
      await parent.install(store);
      const createAdmission = new LeadCreateAdmissionTransport(
        configuration,
        tokens,
        parent,
        transportDependencies,
      );
      const admissions: {
        draftId: string;
        purpose: 'command' | 'receipt-recovery';
        admission: ScopedLeadCreateAdmission;
      }[] = [];
      const dependencies = {
        store,
        parent,
        requestId: nextId,
        now: parent.options.now!,
        loadAdmission: async (
          draftId: string,
          purpose: 'command' | 'receipt-recovery',
        ) => {
          const admission = await createAdmission.load(draftId, purpose);
          admissions.push({ draftId, purpose, admission });
          return admission;
        },
        loadDirectory: (purpose: 'draft-directory' | 'receipt-directory') =>
          createAdmission.directory(purpose),
        createTransport: (authorize: LeadCreateRequestAuthorityResolver) =>
          new LeadCreateTransport(
            configuration,
            tokens,
            lifecycle,
            authorize,
            request,
          ),
      };
      const coordinator = openLeadCreateWorkspace(dependencies);
      const editAdmissionTransport = new LeadEditAdmissionTransport(
        configuration,
        tokens,
        parent,
        transportDependencies,
      );
      const editDependencies = {
        store,
        parent,
        requestId: nextId,
        now: parent.options.now!,
        loadAdmission: (
          id: string,
          purpose: UniversalLeadEditAdmissionPurpose,
        ) => editAdmissionTransport.load(id, purpose),
        createTransport: (authorize: LeadEditRequestAuthorityResolver) =>
          new LeadEditTransport(
            configuration,
            tokens,
            lifecycle,
            request,
            authorize,
          ),
      };
      return {
        store,
        parent,
        connection,
        coordinator,
        dependencies,
        environment,
        admissions,
        runtime: openLeadCommandRuntime(dependencies),
        openEdit: () => openLeadEditWorkspace(editDependencies),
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
