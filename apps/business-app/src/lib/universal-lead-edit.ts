import 'server-only';
import { canAccess } from '@business-os/auth';
import {
  UNIVERSAL_LEAD_EDIT_REQUEST_MAX_BYTES,
  UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES,
  sameUniversalLeadEditOriginal,
  universalLeadEditConfirmedSchema,
  universalLeadEditOriginalSchema,
  universalLeadEditRequestSchema,
  type UniversalLeadEditOriginal,
  type UniversalLeadEditResponse,
} from '@business-os/core/universal-lead-edit';
import { universalLeadIdentitySchema } from '@business-os/core/universal-lead-snapshot';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  readUniversalJsonBody,
  UniversalBodyError,
} from './universal-json-body';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
  type UniversalServices,
} from './universal-request';

export class UniversalLeadEditRpcError extends Error {
  readonly code: string | undefined;

  constructor(code?: string) {
    super('The original lead edit has not been confirmed');
    this.name = 'UniversalLeadEditRpcError';
    this.code = code;
  }
}

/** This context must come from the request's verified bearer boundary.
 * It is not a client-issued capability, a directory grant, or a cached lease. */
export type UniversalLeadEditExecutionContext = Readonly<{
  client: Pick<UniversalServices['client'], 'rpc'>;
  userId: string;
  organizationId: string;
}>;

/** The fixed caller chooses commit versus read-only lookup. A missing receipt,
 * a transport failure, or any HTTP error never invokes a writer or a retry. */
export async function executeUniversalLeadEditInContext(
  retained: UniversalLeadEditOriginal,
  context: UniversalLeadEditExecutionContext,
  mode: 'commit' | 'receipt',
): Promise<UniversalLeadEditResponse> {
  const original = universalLeadEditOriginalSchema.parse(retained);
  if (
    original.scope.userId !== context.userId ||
    original.scope.organizationId !== context.organizationId
  )
    throw new DomainError('FORBIDDEN');
  if (mode !== 'commit' && mode !== 'receipt')
    throw new DomainError('VALIDATION_FAILED');
  const result = await context.client.rpc(
    mode === 'commit'
      ? 'universal_lead_edit_commit'
      : 'universal_lead_edit_receipt_read',
    {
      p_org: context.organizationId,
      p_submission: original.id,
      p_original: original.body,
    },
  );
  if (result.error) throw new UniversalLeadEditRpcError(result.error.code);
  if (result.data === null && mode === 'receipt')
    return { version: 1, outcome: 'unknown', original, receipt: null };
  if (
    new TextEncoder().encode(JSON.stringify(result.data)).byteLength >
    UNIVERSAL_LEAD_EDIT_RESPONSE_MAX_BYTES
  )
    throw new DomainError('INTERNAL_ERROR');
  const confirmed = universalLeadEditConfirmedSchema.safeParse(result.data);
  if (
    !confirmed.success ||
    !sameUniversalLeadEditOriginal(confirmed.data.original, original)
  )
    throw new DomainError('INTERNAL_ERROR');
  // Both the exact retained text and result come from SQL's immutable receipt.
  // Do not replace its original with an HTTP echo or rebuild its JSON body.
  return confirmed.data;
}

function stagingOrganizations() {
  requireUniversalStaging();
  if (process.env.BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ENABLED !== 'true')
    throw new DomainError('INTERNAL_ERROR');
  const ids =
    process.env.BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS?.split(
      ',',
    ).map((value) => value.trim()) ?? [];
  if (
    ids.length === 0 ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    ids.some((value) => !universalLeadIdentitySchema.safeParse(value).success)
  )
    throw new DomainError('INTERNAL_ERROR');
  return ids;
}

export async function universalLeadEdit(
  request: Request,
  mode: 'commit' | 'receipt',
) {
  try {
    const enrolled = stagingOrganizations();
    universalQuery(request, []);
    const { original } = universalLeadEditRequestSchema.parse(
      await readUniversalJsonBody(
        request,
        UNIVERSAL_LEAD_EDIT_REQUEST_MAX_BYTES,
      ),
    );
    if (!enrolled.includes(original.scope.organizationId))
      throw new DomainError('FORBIDDEN');
    const services = await universalServices(request);
    if (original.scope.userId !== services.user.id)
      throw new DomainError('FORBIDDEN');
    const context = await universalOrganization(
      services,
      original.scope.organizationId,
    );
    if (
      context.userId !== services.user.id ||
      context.organizationId !== original.scope.organizationId ||
      !canAccess(context, {
        organizationId: original.scope.organizationId,
        permission: 'lead.view',
        moduleKey: 'crm',
      }) ||
      (mode === 'commit' &&
        !canAccess(context, {
          organizationId: original.scope.organizationId,
          permission: 'lead.manage',
          moduleKey: 'crm',
        }))
    )
      throw new DomainError('FORBIDDEN');
    // SQL repeats the canonical permission checks and exact current row/branch
    // checks after the canonical lock. The HTTP context alone cannot authorize.
    return universalJson(
      await executeUniversalLeadEditInContext(
        original,
        {
          client: services.client,
          userId: services.user.id,
          organizationId: context.organizationId,
        },
        mode,
      ),
    );
  } catch (error) {
    if (error instanceof UniversalBodyError)
      return universalJson({ error: error.code }, error.status);
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return universalFailure(new DomainError('VALIDATION_FAILED'));
    if (error instanceof UniversalLeadEditRpcError) {
      if (error.code === '42501')
        return universalFailure(new DomainError('FORBIDDEN'));
      if (error.code === 'PGRST301')
        return universalFailure(new DomainError('UNAUTHENTICATED'));
      if (error.code === '40001' || error.code === '23505')
        return universalJson({ error: 'CONFLICT' }, 409);
      if (error.code?.startsWith('22') || error.code === 'P0001')
        return universalJson({ error: 'VALIDATION_FAILED' }, 422);
    }
    // Even an error after dispatch may follow a committed edit. It supplies no
    // evidence of non-commit and never enables automatic command replay.
    return universalFailure(error);
  }
}
