import {
  projectGateAdmissionFixture,
  projectGateIds,
} from './universal-project-gate-admission.test-support';
import {
  projectSiteReportAdmissionCorrelation,
  universalProjectSiteReportAdmissionHttpSchema,
  type UniversalProjectSiteReportPurpose,
  type UniversalProjectSiteReportV2Request,
} from './universal-project-site-report-admission';
import {
  PROJECT_DAILY_REPORT_FIELDS,
  type ProjectDailyReportCommand,
} from './project-daily-report';

export const projectSiteReportIds = {
  ...projectGateIds,
  reportContext: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  reportEnrollment: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
} as const;
export function projectSiteReportAdmissionFixture(
  purpose: UniversalProjectSiteReportPurpose = 'command',
) {
  const gate = projectGateAdmissionFixture('receipt-recovery');
  const readAuthority = gate.authority.readAuthority;
  const capability = {
    domain: 'project',
    operation: 'site_report',
    scope: readAuthority.capabilities[0].scope,
  };
  return universalProjectSiteReportAdmissionHttpSchema.parse({
    version: 1,
    requestId: projectSiteReportIds.request,
    scope: gate.scope,
    purpose,
    authority: {
      issuer: 'business-os/universal-project-site-report-admission-v1',
      scope: gate.scope,
      fingerprint: (purpose === 'command' ? 'e' : 'f').repeat(64),
      readAuthority,
      target: readAuthority.target,
      enrollment: {
        ...readAuthority.enrollment,
        generation: projectSiteReportIds.reportEnrollment,
      },
      access: { read: true, submit: purpose === 'command' },
      reportTarget:
        purpose === 'command'
          ? { context: projectSiteReportIds.reportContext }
          : null,
      policy:
        purpose === 'command'
          ? {
              today: '2026-12-25',
              minDate: '2026-12-18',
              maxDate: '2026-12-26',
            }
          : null,
      policyExpiresAt:
        purpose === 'command' ? '2026-12-26T00:00:00.000Z' : null,
      observedAt: readAuthority.observedAt,
      expiresAt: readAuthority.expiresAt,
      capabilities: [
        purpose === 'command'
          ? {
              ...capability,
              actions: ['draft:read', 'draft:write', 'command:create'],
              fields: [...PROJECT_DAILY_REPORT_FIELDS],
            }
          : { ...capability, actions: ['receipt:read'] },
      ],
    },
  });
}
export function projectSiteReportCommandFixture(): ProjectDailyReportCommand {
  return {
    operation: 'site_report' as const,
    projectId: projectSiteReportIds.project,
    target: { context: projectSiteReportIds.reportContext },
    values: {
      report_date: '2026-12-25',
      worker_count: '  +0008\t',
      completed_work: '  Build brick wall 🧱\n',
      tomorrow_plan: '  Prepare slab shuttering  ',
      tomorrow_workers: '',
      blockers: '  Rain ',
      checks_done: 'Steel checked',
      checks_required: 'Curing check',
    },
  };
}
export function projectSiteReportV2Fixture(
  purpose: UniversalProjectSiteReportPurpose = 'command',
): UniversalProjectSiteReportV2Request {
  const admission = projectSiteReportAdmissionFixture(purpose);
  return {
    version: 2,
    original: {
      scope: admission.scope,
      id: projectSiteReportIds.submission,
      operation: 'site_report',
      body: JSON.stringify(projectSiteReportCommandFixture(), null, 2),
    },
    origin: {
      projectId: projectSiteReportIds.project,
      projectIncarnation: projectSiteReportIds.incarnation,
    },
    expected: projectSiteReportAdmissionCorrelation(admission),
  };
}
