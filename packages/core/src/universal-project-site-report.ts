import { z } from 'zod';
import {
  projectDailyReportCommandSchema,
  projectDailyReportDatabaseReceiptSchema,
  projectDailyReportReceiptSchema,
  type ProjectDailyReportCommand,
  type ProjectDailyReportReceipt,
} from './project-daily-report';
import {
  universalLeadIdentitySchema as uuid,
  universalLeadScopeSchema as scope,
} from './universal-lead-snapshot';

export const UNIVERSAL_SITE_REPORT_REQUEST_MAX_BYTES = 131072;
export const UNIVERSAL_SITE_REPORT_RESPONSE_MAX_BYTES = 262144;
export const UNIVERSAL_SITE_REPORT_ORIGINAL_MAX_UNITS = 65536;

function invalid(): never {
  throw new TypeError('Invalid exact daily-report contract');
}
function bounded(value: unknown, limit: number): void {
  const encoded = JSON.stringify(value);
  if (
    encoded === undefined ||
    new TextEncoder().encode(encoded).byteLength > limit
  )
    invalid();
}
function sameValues(
  left: ProjectDailyReportCommand,
  right: ProjectDailyReportCommand,
): boolean {
  return (
    left.projectId === right.projectId &&
    left.target.context === right.target.context &&
    Object.entries(left.values).every(
      ([key, value]) =>
        right.values[key as keyof typeof right.values] === value,
    )
  );
}
export const universalSiteReportOriginalSchema = z
  .object({
    scope,
    id: uuid,
    operation: z.literal('site_report'),
    body: z
      .string()
      .refine(
        (value) =>
          value.length > 0 &&
          value.length <= UNIVERSAL_SITE_REPORT_ORIGINAL_MAX_UNITS,
      ),
  })
  .strict();
const requestSchema = z
  .object({
    version: z.literal(1),
    original: universalSiteReportOriginalSchema,
  })
  .strict();
export type UniversalSiteReportRequest = z.infer<typeof requestSchema>;
export type UniversalSiteReportOriginal =
  UniversalSiteReportRequest['original'];

/** Validate without trimming, remapping or rebuilding the retained body. SQL
 * retains the exact decoded strings; HTTP preserves the serialized original. */
export function parseUniversalSiteReportBody(
  body: string,
): ProjectDailyReportCommand {
  if (
    typeof body !== 'string' ||
    !body.length ||
    body.length > UNIVERSAL_SITE_REPORT_ORIGINAL_MAX_UNITS
  )
    invalid();
  return projectDailyReportCommandSchema.parse(JSON.parse(body));
}
export function decodeUniversalSiteReportRequest(
  raw: unknown,
): UniversalSiteReportRequest {
  bounded(raw, UNIVERSAL_SITE_REPORT_REQUEST_MAX_BYTES);
  const parsed = requestSchema.parse(raw);
  parseUniversalSiteReportBody(parsed.original.body);
  return parsed;
}

/** The same receipt check is used by the cookie and bearer entry points. */
export function decodeProjectSiteReportDatabaseReceipt(
  raw: unknown,
  organizationId: string,
  submissionId: string,
  command: ProjectDailyReportCommand,
): ProjectDailyReportReceipt {
  const receipt = projectDailyReportDatabaseReceiptSchema.parse(raw);
  if (
    receipt.organization_id !== organizationId ||
    receipt.project_id !== command.projectId ||
    receipt.submission_id !== submissionId ||
    !sameValues(command, {
      operation: 'site_report',
      projectId: receipt.project_id,
      target: receipt.target,
      values: receipt.values,
    })
  )
    invalid();
  return {
    ok: true,
    operation: 'site_report',
    projectId: command.projectId,
    submissionId,
    reportId: receipt.report_id,
    target: command.target,
    values: command.values,
  };
}
const responseBase = z.object({
  version: z.literal(1),
  original: universalSiteReportOriginalSchema,
});
const responseSchema = z.discriminatedUnion('outcome', [
  responseBase
    .extend({
      outcome: z.literal('confirmed'),
      receipt: projectDailyReportReceiptSchema,
    })
    .strict(),
  responseBase
    .extend({ outcome: z.literal('unknown'), receipt: z.null() })
    .strict(),
]);
export type UniversalSiteReportResponse = z.infer<typeof responseSchema>;
export function decodeUniversalSiteReportResponse(
  raw: unknown,
  expected: UniversalSiteReportRequest,
): UniversalSiteReportResponse {
  bounded(raw, UNIVERSAL_SITE_REPORT_RESPONSE_MAX_BYTES);
  expected = decodeUniversalSiteReportRequest(expected);
  const parsed = responseSchema.parse(raw);
  const original = expected.original;
  if (
    parsed.original.id !== original.id ||
    parsed.original.scope.userId !== original.scope.userId ||
    parsed.original.scope.organizationId !== original.scope.organizationId ||
    parsed.original.body !== original.body
  )
    invalid();
  if (parsed.outcome === 'confirmed') {
    const command = parseUniversalSiteReportBody(original.body);
    if (
      parsed.receipt.submissionId !== original.id ||
      !sameValues(command, parsed.receipt)
    )
      invalid();
  }
  return parsed;
}
