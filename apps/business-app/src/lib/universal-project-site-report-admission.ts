import 'server-only';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  decodeUniversalProjectSiteReportAdmission,
  sameUniversalProjectSiteReportAdmissionIdentity,
  universalProjectSiteReportAdmissionRpcSchema,
  universalProjectSiteReportPurposeSchema,
  UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_BYTES,
  type UniversalProjectSiteReportAdmissionRequest,
} from '@business-os/core/universal-project-site-report-admission';
import { universalLeadIdentitySchema as uuid } from '@business-os/core/universal-lead-snapshot';
import { ProjectSiteReportRpcError } from './project-site-report-executor';
import {
  freshProjectSiteReportOrganization,
  projectSiteReportContextIdentity,
  requireUniversalSiteReportStaging,
  universalProjectSiteReportFailure,
} from './universal-project-site-report';
import {
  universalJson,
  universalQuery,
  universalServices,
  type UniversalServices,
} from './universal-request';

const queryKeys = ['organizationId', 'projectId', 'requestId', 'purpose'];
const inputSchema = z
  .object({
    organizationId: uuid,
    projectId: uuid,
    requestId: uuid,
    purpose: universalProjectSiteReportPurposeSchema,
  })
  .strict();
async function observe(
  services: UniversalServices,
  expected: UniversalProjectSiteReportAdmissionRequest,
) {
  requireUniversalSiteReportStaging(expected.scope.organizationId);
  const result = await services.client.rpc(
    'universal_project_site_report_admission',
    {
      p_org: expected.scope.organizationId,
      p_project: expected.projectId,
      p_purpose: expected.purpose,
    },
  );
  if (result.error)
    throw new ProjectSiteReportRpcError(
      'Current report admission is unavailable',
      result.error.code,
    );
  if (
    new TextEncoder().encode(JSON.stringify(result.data)).byteLength >
    UNIVERSAL_PROJECT_SITE_REPORT_ADMISSION_MAX_BYTES
  )
    throw new ProjectSiteReportRpcError(
      'Report admission exceeds its bound',
      '54000',
    );
  requireUniversalSiteReportStaging(expected.scope.organizationId);
  return decodeUniversalProjectSiteReportAdmission(
    {
      ...universalProjectSiteReportAdmissionRpcSchema.parse(result.data),
      requestId: expected.requestId,
    },
    expected,
  );
}

/** Fresh finite report child only. SQL reobserves the canonical project-read
 * parent and independent report review; neither a context response nor gate
 * submit permission can become report authority. */
export async function universalProjectSiteReportAdmission(request: Request) {
  try {
    requireUniversalSiteReportStaging();
    const parsed = inputSchema.safeParse(universalQuery(request, queryKeys));
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    requireUniversalSiteReportStaging(parsed.data.organizationId);
    const services = await universalServices(request);
    const expected: UniversalProjectSiteReportAdmissionRequest = {
      version: 1,
      requestId: parsed.data.requestId,
      scope: {
        userId: services.user.id,
        organizationId: parsed.data.organizationId,
      },
      projectId: parsed.data.projectId,
      purpose: parsed.data.purpose,
    };
    const before = await freshProjectSiteReportOrganization(
      services,
      expected.scope,
    );
    const issued = await observe(services, expected);
    if (
      projectSiteReportContextIdentity(before) !==
      projectSiteReportContextIdentity(issued.authority.readAuthority.context)
    )
      throw new DomainError('CONFLICT');
    const current = await universalServices(request);
    const after = await freshProjectSiteReportOrganization(
      current,
      expected.scope,
    );
    const latest = await observe(current, expected);
    if (
      projectSiteReportContextIdentity(before) !==
        projectSiteReportContextIdentity(after) ||
      !sameUniversalProjectSiteReportAdmissionIdentity(issued, latest) ||
      Date.parse(latest.authority.observedAt) <
        Date.parse(issued.authority.observedAt) ||
      Date.parse(latest.authority.observedAt) >=
        Date.parse(issued.authority.expiresAt) ||
      Date.parse(latest.authority.expiresAt) <
        Date.parse(issued.authority.expiresAt)
    )
      throw new DomainError('CONFLICT');
    requireUniversalSiteReportStaging(expected.scope.organizationId);
    return universalJson(issued);
  } catch (error) {
    return universalProjectSiteReportFailure(error);
  }
}
