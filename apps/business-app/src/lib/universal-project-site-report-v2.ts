import 'server-only';
import { DomainError } from '@business-os/shared';
import {
  decodeUniversalProjectSiteReportV2Request,
  decodeUniversalProjectSiteReportV2Response,
  type UniversalProjectSiteReportV2Response,
} from '@business-os/core/universal-project-site-report-admission';
import {
  decodeProjectSiteReportDatabaseReceipt,
  parseUniversalSiteReportBody,
  UNIVERSAL_SITE_REPORT_REQUEST_MAX_BYTES,
} from '@business-os/core/universal-project-site-report';
import {
  ProjectSiteReportRpcError,
  refreshProjectSiteReportViews,
} from './project-site-report-executor';
import { readUniversalJsonBody } from './universal-json-body';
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
} from './universal-request';

/** One versioned wrapper around the established canonical report transaction.
 * SQL verifies current admission atomically; an error never proves non-commit.
 * Receipt recovery never calls the command writer or current-date context. */
export async function universalProjectSiteReportV2(
  request: Request,
  mode: 'commit' | 'receipt',
) {
  try {
    requireUniversalSiteReportStaging();
    universalQuery(request, []);
    const raw = await readUniversalJsonBody(
      request,
      UNIVERSAL_SITE_REPORT_REQUEST_MAX_BYTES,
    );
    let input;
    try {
      input = decodeUniversalProjectSiteReportV2Request(raw, mode);
    } catch {
      throw new DomainError('VALIDATION_FAILED');
    }
    const original = input.original;
    requireUniversalSiteReportStaging(original.scope.organizationId);
    const command = parseUniversalSiteReportBody(original.body);
    const services = await universalServices(request);
    if (services.user.id !== original.scope.userId)
      throw new DomainError('FORBIDDEN');
    const before = await freshProjectSiteReportOrganization(
      services,
      original.scope,
    );
    const result = await services.client.rpc(
      mode === 'commit'
        ? 'universal_project_site_report_commit_v2'
        : 'universal_project_site_report_receipt_v2',
      {
        p_org: original.scope.organizationId,
        p_project: command.projectId,
        p_target: command.target,
        p_values: command.values,
        p_submission: original.id,
        p_origin: input.origin.projectIncarnation,
        p_expected: input.expected,
      },
    );
    if (result.error)
      throw new ProjectSiteReportRpcError(
        'Report result is unavailable',
        result.error.code,
      );
    const receipt =
      mode === 'receipt' && result.data === null
        ? null
        : decodeProjectSiteReportDatabaseReceipt(
            result.data,
            original.scope.organizationId,
            original.id,
            command,
          );
    requireUniversalSiteReportStaging(original.scope.organizationId);
    const after = await freshProjectSiteReportOrganization(
      await universalServices(request),
      original.scope,
    );
    if (
      projectSiteReportContextIdentity(before) !==
      projectSiteReportContextIdentity(after)
    )
      throw new DomainError('CONFLICT');
    const echoed = {
      version: 2 as const,
      original,
      origin: input.origin,
      expected: input.expected,
    };
    const response: UniversalProjectSiteReportV2Response = receipt
      ? { ...echoed, outcome: 'confirmed', receipt }
      : { ...echoed, outcome: 'unknown', receipt: null };
    decodeUniversalProjectSiteReportV2Response(response, input);
    if (receipt) refreshProjectSiteReportViews(command.projectId);
    requireUniversalSiteReportStaging(original.scope.organizationId);
    return universalJson(response);
  } catch (error) {
    return universalProjectSiteReportFailure(error);
  }
}
