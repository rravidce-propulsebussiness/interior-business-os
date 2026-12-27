/// <reference types="node" />
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decodeUniversalProjectGateV2Request } from '@business-os/core/universal-project-gate-admission';
import {
  decodeUniversalProjectSiteReportV2Request,
  type UniversalProjectSiteReportPurpose,
  type UniversalProjectSiteReportV2Request,
} from '@business-os/core/universal-project-site-report-admission';
import {
  projectSiteReportAdmissionFixture,
  projectSiteReportCommandFixture,
  projectSiteReportIds as ids,
} from '../../../../packages/core/src/universal-project-site-report-admission.test-support';
import type { ProjectDailyReportReceipt } from '@business-os/core/project-daily-report';
import { parseUniversalSiteReportBody } from '@business-os/core/universal-project-site-report';
import {
  configuration,
  projectAuthFixture,
} from '../auth/project-gate-fixture.test-support';
import { ProjectGateV2Transport } from '../auth/project-gate-v2-transport';
import { ProjectSiteReportV2Transport } from '../auth/project-site-report-v2-transport';
import { ProjectSiteReportAdmissionTransport } from '../auth/project-site-report-admission-transport';
import type { ProjectGateReadAdmission } from '../auth/project-gate-admission-transport';
import { sameOriginal } from './outbox';
import { openProjectGateWorkspace } from './project-gate-workspace';
import {
  openProjectSiteReportWorkspace,
  type ProjectSiteReportEnvironment,
} from './project-site-report-workspace';
import type { WorkspaceCommandEnvelope } from './workspace-command-types';
import { openTestWorkspace } from './workspace-test-fixture.mjs';

export { ids };
export const reportFields = Object.freeze(
  projectSiteReportCommandFixture().values,
);
/** Real admission/HTTP clients, registry, worker and disk-backed SQLite. HTTP
 * authority and canonical receipts are synthetic; this is not a server or
 * SQLCipher acceptance fixture. */
export function createProjectSiteReportWorkspaceFixture() {
  const auth = projectAuthFixture();
  const directory = mkdtempSync(join(tmpdir(), 'site-report-workspace-'));
  const file = join(directory, 'workspace.sqlite');
  const base = Date.parse('2026-12-25T10:00:00.000Z');
  let clock = 1000;
  let online = true;
  let held = 0;
  let commitMode: 'confirmed' | 'unknown' | 'lost-after-commit' = 'confirmed';
  let receiptVisible = true;
  let incarnation: string = ids.incarnation;
  let maySubmit = true;
  let maySubmitGate = false;
  let siteStage: ReturnType<
    typeof projectSiteReportAdmissionFixture
  >['authority']['target']['siteStage'] = 'execution';
  let context: string = ids.reportContext;
  let enrollment: string = ids.reportEnrollment;
  let serverDay = '2026-12-25';
  let head = 9007199254740995n;
  let afterRun:
    ((sql: string, params: unknown[]) => Promise<void> | void) | undefined;
  const connections: Awaited<ReturnType<typeof openTestWorkspace>>[] = [];
  const parents: ProjectGateReadAdmission[] = [];
  const releases: (() => void)[] = [];
  const receipts = new Map<
    string,
    {
      original: UniversalProjectSiteReportV2Request['original'];
      receipt: ProjectDailyReportReceipt;
    }
  >();
  const instant = () => base + clock - 1000;
  const date = (offset: number) => {
    const value = new Date(serverDay + 'T00:00:00.000Z');
    value.setUTCDate(value.getUTCDate() + offset);
    return value.toISOString().slice(0, 10);
  };
  const gateWire = (url: string) => {
    const value = auth.wire(url);
    for (const grant of [value.authority, value.authority.readAuthority]) {
      grant.observedAt = new Date(instant()).toISOString();
      grant.expiresAt = new Date(instant() + 300000).toISOString();
      grant.target.projectIncarnation = incarnation;
      grant.target.siteStage = siteStage;
    }
    value.authority.readAuthority.enrollment.reviewedUntil = new Date(
      instant() + 3600000,
    ).toISOString();
    value.authority.access.submit = maySubmitGate;
    value.snapshot.cursor.generation = incarnation;
    value.snapshot.cursor.revision = head.toString();
    value.snapshot.records[0].site_stage = siteStage;
    return value;
  };
  auth.request.mockImplementation(async (url, init) => {
    const location = new URL(url);
    const report = location.pathname.includes('/project-site-report/');
    if (location.pathname.endsWith('/admission')) {
      const purpose = location.searchParams.get(
        'purpose',
      ) as UniversalProjectSiteReportPurpose;
      if (purpose === 'command' && !(report ? maySubmit : maySubmitGate))
        return new Response('', { status: 403 });
      if (!report) return Response.json(gateWire(url));
      const parentUrl = new URL(url);
      parentUrl.searchParams.set('purpose', 'receipt-recovery');
      const parent = gateWire(parentUrl.toString());
      const value = projectSiteReportAdmissionFixture(purpose);
      value.requestId = location.searchParams.get('requestId')!;
      value.authority.readAuthority = parent.authority.readAuthority;
      value.authority.target = parent.authority.target;
      value.authority.observedAt = parent.authority.observedAt;
      value.authority.expiresAt = parent.authority.expiresAt;
      value.authority.enrollment.generation = enrollment;
      value.authority.enrollment.reviewedUntil =
        parent.authority.readAuthority.enrollment.reviewedUntil;
      if (value.purpose === 'command') {
        value.authority.reportTarget.context = context;
        value.authority.policy = {
          today: serverDay,
          minDate: date(-7),
          maxDate: date(1),
        };
        value.authority.policyExpiresAt = date(1) + 'T00:00:00.000Z';
      }
      return Response.json(value);
    }
    const mode = location.pathname.endsWith('/v2/commit')
      ? 'commit'
      : location.pathname.endsWith('/v2/receipt')
        ? 'receipt'
        : null;
    if (!mode) throw new Error('Unexpected synthetic project route');
    if (!report) {
      const input = decodeUniversalProjectGateV2Request(
        JSON.parse(String(init.body)),
        mode,
      );
      return Response.json({
        ...input,
        outcome: 'confirmed',
        receipt: {
          ok: true,
          operation: 'gate_add',
          projectId: ids.project,
          entryId: ids.entry,
          submissionId: input.original.id,
        },
      });
    }
    const input = decodeUniversalProjectSiteReportV2Request(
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
    const body = parseUniversalSiteReportBody(input.original.body);
    const retained = {
      original: input.original,
      receipt: {
        ok: true as const,
        operation: 'site_report' as const,
        projectId: body.projectId,
        reportId: ids.entry,
        submissionId: input.original.id,
        target: body.target,
        values: body.values,
      },
    };
    receipts.set(input.original.id, retained);
    if (commitMode === 'lost-after-commit')
      throw new Error('Synthetic lost report response');
    return response(retained);
  });
  const environment: ProjectSiteReportEnvironment = {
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
    setGateMaySubmit(value: boolean) {
      maySubmitGate = value;
    },
    setSiteStage(value: typeof siteStage) {
      siteStage = value;
      head++;
    },
    setReportContext(value: string) {
      context = value;
    },
    setReportEnrollment(value: string) {
      enrollment = value;
    },
    setServerDay(value: string) {
      serverDay = value;
    },
    afterRun(callback: typeof afterRun) {
      afterRun = callback;
    },
    releaseOnCleanup(callback: () => void) {
      releases.push(callback);
    },
    calls(
      action: 'admission' | 'commit' | 'receipt',
      family: 'report' | 'gate' = 'report',
    ) {
      return auth.request.mock.calls.filter(([url]) => {
        const path = new URL(url).pathname;
        return (
          path.includes(
            family === 'report' ? '/project-site-report/' : '/project-gate/',
          ) && path.endsWith('/' + action)
        );
      });
    },
    savedCommands(): WorkspaceCommandEnvelope[] {
      const raw = new DatabaseSync(file, { readOnly: true });
      try {
        return raw
          .prepare(
            "SELECT json FROM v3_workspace_rows WHERE namespace='verified' AND kind='draft' AND module='workspace-commands' ORDER BY id",
          )
          .all()
          .map(
            (row) => JSON.parse(String(row.json)) as WorkspaceCommandEnvelope,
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
      const reportAdmissions = new ProjectSiteReportAdmissionTransport(
        configuration,
        auth.tokens,
        parent,
        auth.dependencies,
      );
      const dependencies = {
        store,
        parent,
        requestId: auth.requestId,
        now: parent.options.now!,
      };
      const coordinator = openProjectSiteReportWorkspace({
        ...dependencies,
        loadAdmission: (purpose) => reportAdmissions.admit(purpose),
        createTransport: (authorize) =>
          new ProjectSiteReportV2Transport(
            configuration,
            auth.tokens,
            auth.lifecycle,
            authorize,
            auth.request,
          ),
      });
      return {
        parent,
        store,
        connection,
        coordinator,
        gate: () =>
          openProjectGateWorkspace({
            ...dependencies,
            loadAdmission: (purpose) => admissions.admit(parent, purpose),
            createTransport: (authorize) =>
              new ProjectGateV2Transport(
                configuration,
                auth.tokens,
                auth.lifecycle,
                authorize,
                auth.request,
              ),
          }),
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
