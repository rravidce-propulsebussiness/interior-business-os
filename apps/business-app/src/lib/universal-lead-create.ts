import 'server-only';
import {
  UNIVERSAL_LEAD_CREATE_REQUEST_MAX_BYTES,
  UNIVERSAL_LEAD_CREATE_RESPONSE_MAX_BYTES,
  assertUniversalLeadCreateCatalog,
  canonicalLeadCreateValue,
  parseUniversalLeadCreateBody,
  sameUniversalLeadCreateOriginal,
  universalLeadCreateConfirmedSchema,
  universalLeadCreateRequestSchema,
  type UniversalLeadCreateRequest,
  type UniversalLeadCreateResponse,
} from '@business-os/core/universal-lead-create';
import {
  universalLeadCreateExpected,
  type UniversalLeadCreateAdmissionRequest,
} from '@business-os/core/universal-lead-create-admission';
import { universalLeadContextSchema } from '@business-os/core/universal-lead-snapshot';
import { DomainError } from '@business-os/shared';
import {
  readUniversalJsonBody,
  UniversalBodyError,
} from './universal-json-body';
import {
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
  type UniversalServices,
} from './universal-request';
import {
  assertLeadCreateObservation,
  leadCreateContextIdentity,
  leadCreateFailure,
  LeadCreateRpcError,
  observeLeadCreateAdmission,
  requireLeadCreatePurpose,
  requireLeadCreateStaging,
} from './universal-lead-create-admission';

export type UniversalLeadCreateExecutionContext = Readonly<{
  client: Pick<UniversalServices['client'], 'rpc'>;
  userId: string;
  organizationId: string;
}>;
/** Fixed dispatch only. Missing receipts and every failure remain unknown;
 * this function never infers an outcome from a matching contact or latest row. */
export async function executeUniversalLeadCreateInContext(
  supplied: UniversalLeadCreateRequest,
  context: UniversalLeadCreateExecutionContext,
  mode: 'commit' | 'receipt',
): Promise<UniversalLeadCreateResponse> {
  const input = universalLeadCreateRequestSchema.parse(supplied);
  if (
    input.original.scope.userId !== context.userId ||
    input.original.scope.organizationId !== context.organizationId
  )
    throw new DomainError('FORBIDDEN');
  if (
    (mode !== 'commit' && mode !== 'receipt') ||
    input.expected.purpose !==
      (mode === 'commit' ? 'command' : 'receipt-recovery')
  )
    throw new DomainError('VALIDATION_FAILED');
  const result = await context.client.rpc(
    mode === 'commit'
      ? 'universal_lead_create_commit'
      : 'universal_lead_create_receipt_read',
    {
      p_org: context.organizationId,
      p_submission: input.original.id,
      p_original: input.original.body,
      p_origin: input.origin,
      p_expected: input.expected,
    },
  );
  if (result.error) throw new LeadCreateRpcError(result.error.code);
  if (result.data === null && mode === 'receipt')
    return {
      version: 1,
      outcome: 'unknown',
      original: input.original,
      origin: input.origin,
      receipt: null,
    };
  if (
    new TextEncoder().encode(JSON.stringify(result.data)).byteLength >
    UNIVERSAL_LEAD_CREATE_RESPONSE_MAX_BYTES
  )
    throw new DomainError('INTERNAL_ERROR');
  const confirmed = universalLeadCreateConfirmedSchema.safeParse(result.data);
  if (
    !confirmed.success ||
    !sameUniversalLeadCreateOriginal(confirmed.data.original, input.original) ||
    canonicalLeadCreateValue(confirmed.data.origin) !==
      canonicalLeadCreateValue(input.origin)
  )
    throw new DomainError('INTERNAL_ERROR');
  return confirmed.data;
}

export async function universalLeadCreate(
  request: Request,
  mode: 'commit' | 'receipt',
) {
  try {
    const organizations = requireLeadCreateStaging();
    universalQuery(request, []);
    const input = universalLeadCreateRequestSchema.safeParse(
      await readUniversalJsonBody(
        request,
        UNIVERSAL_LEAD_CREATE_REQUEST_MAX_BYTES,
      ),
    );
    if (!input.success || (mode !== 'commit' && mode !== 'receipt'))
      throw new DomainError('VALIDATION_FAILED');
    const command = input.data;
    if (!organizations.includes(command.original.scope.organizationId))
      throw new DomainError('FORBIDDEN');
    const services = await universalServices(request);
    if (services.user.id !== command.original.scope.userId)
      throw new DomainError('FORBIDDEN');
    const expected: UniversalLeadCreateAdmissionRequest = {
      version: 1,
      requestId: command.original.id,
      scope: command.original.scope,
      draftId: command.origin.draftId,
      purpose: mode === 'commit' ? 'command' : 'receipt-recovery',
    };
    const before = universalLeadContextSchema.parse(
      await universalOrganization(services, expected.scope.organizationId),
    );
    requireLeadCreatePurpose(before, expected);
    const admission = await observeLeadCreateAdmission(services, expected);
    if (
      leadCreateContextIdentity(before) !==
        leadCreateContextIdentity(admission.authority.readAuthority.context) ||
      canonicalLeadCreateValue(command.expected) !==
        canonicalLeadCreateValue(universalLeadCreateExpected(admission))
    )
      throw new DomainError('CONFLICT');
    if (Date.now() >= Date.parse(admission.authority.expiresAt))
      throw new DomainError('CONFLICT');
    if (admission.purpose === 'command') {
      try {
        assertUniversalLeadCreateCatalog(
          parseUniversalLeadCreateBody(command.original.body),
          admission.catalog,
        );
      } catch {
        throw new LeadCreateRpcError('22023');
      }
    }
    const response = await executeUniversalLeadCreateInContext(
      command,
      { client: services.client, ...command.original.scope },
      mode,
    );
    const current = await universalServices(request);
    if (current.user.id !== expected.scope.userId)
      throw new DomainError('UNAUTHENTICATED');
    const after = universalLeadContextSchema.parse(
      await universalOrganization(current, expected.scope.organizationId),
    );
    requireLeadCreatePurpose(after, expected);
    const latest = await observeLeadCreateAdmission(current, expected);
    if (
      leadCreateContextIdentity(after) !== leadCreateContextIdentity(before) ||
      leadCreateContextIdentity(after) !==
        leadCreateContextIdentity(latest.authority.readAuthority.context)
    )
      throw new DomainError('CONFLICT');
    assertLeadCreateObservation(admission, latest);
    return universalJson(response);
  } catch (error) {
    if (error instanceof UniversalBodyError)
      return universalJson(
        {
          error:
            error.status === 413 ? 'CREATE_TOO_LARGE' : 'VALIDATION_FAILED',
        },
        error.status,
      );
    return leadCreateFailure(error);
  }
}
