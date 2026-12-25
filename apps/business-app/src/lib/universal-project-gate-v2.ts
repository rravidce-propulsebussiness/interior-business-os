import 'server-only';
import { revalidatePath } from 'next/cache';
import {
  decodeUniversalProjectGateV2Request,
  decodeUniversalProjectGateV2Response,
  parseUniversalProjectGateBody,
  type UniversalProjectGateV2Request,
  type UniversalProjectGateV2Response,
} from '@business-os/core/universal-project-gate-admission';
import { PROJECT_GATE_REQUEST_MAX_BYTES } from '@business-os/core/project-gate';
import {
  universalLeadContextSchema as contextSchema,
  universalLeadIdentitySchema as uuid,
} from '@business-os/core/universal-lead-snapshot';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  readUniversalJsonBody,
  UniversalBodyError,
} from './universal-json-body';
import {
  projectGateContextIdentity,
  requireUniversalProjectGateStaging,
  UniversalProjectGateRpcError,
  universalProjectGateFailure,
} from './universal-project-gate-admission';
import {
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
} from './universal-request';

const receiptSchema = z
  .object({ id: uuid, action: z.literal('gate_add') })
  .strict();

/** Current-authority v2 gateway only. The fixed route chooses writer or
 * receipt, and the SQL wrapper enforces current enrollment/incarnations in
 * the same transaction as the canonical operation. Correlation is not an
 * issuance-time credential. No failure proves non-commit or permits replay. */
export async function universalProjectGateV2(
  request: Request,
  mode: 'commit' | 'receipt',
) {
  try {
    requireUniversalProjectGateStaging();
    universalQuery(request, []);
    const raw = await readUniversalJsonBody(
      request,
      PROJECT_GATE_REQUEST_MAX_BYTES,
    );
    let input: UniversalProjectGateV2Request;
    try {
      input = decodeUniversalProjectGateV2Request(raw, mode);
    } catch {
      throw new DomainError('VALIDATION_FAILED');
    }
    const original = input.original;
    const command = parseUniversalProjectGateBody(original.body);
    const services = await universalServices(request);
    if (services.user.id !== original.scope.userId)
      throw new DomainError('FORBIDDEN');
    const before = contextSchema.parse(
      await universalOrganization(services, original.scope.organizationId),
    );
    const result = await services.client.rpc(
      mode === 'commit'
        ? 'universal_project_gate_commit_v2'
        : 'universal_project_gate_receipt_v2',
      {
        p_org: original.scope.organizationId,
        p_project: command.projectId,
        p_kind: command.values.kind,
        p_description: command.values.description,
        p_notes: command.values.notes,
        p_submission: original.id,
        p_origin: input.origin.projectIncarnation,
        p_expected: input.expected,
      },
    );
    if (result.error) throw new UniversalProjectGateRpcError(result.error.code);
    const accepted =
      mode === 'receipt' && result.data === null
        ? null
        : receiptSchema.parse(result.data);
    requireUniversalProjectGateStaging();
    const current = await universalServices(request);
    if (current.user.id !== original.scope.userId)
      throw new DomainError('UNAUTHENTICATED');
    const after = contextSchema.parse(
      await universalOrganization(current, original.scope.organizationId),
    );
    if (
      projectGateContextIdentity(before) !== projectGateContextIdentity(after)
    )
      throw new DomainError('CONFLICT');
    const echoed = {
      version: 2 as const,
      original,
      origin: input.origin,
      expected: input.expected,
    };
    const response: UniversalProjectGateV2Response = accepted
      ? {
          ...echoed,
          outcome: 'confirmed',
          receipt: {
            ok: true,
            operation: 'gate_add',
            projectId: command.projectId,
            entryId: accepted.id,
            submissionId: original.id,
          },
        }
      : { ...echoed, outcome: 'unknown', receipt: null };
    decodeUniversalProjectGateV2Response(response, input);
    if (accepted) {
      try {
        for (const suffix of ['', '/labour', '/site'])
          revalidatePath('/dashboard/projects/' + command.projectId + suffix);
      } catch {
        // A cache failure cannot erase a legitimate retained receipt.
      }
    }
    // Canonical SQL binds exact decoded raw strings. This echo preserves the
    // current serialized request; it does not assert lexical SQL retention.
    requireUniversalProjectGateStaging();
    return universalJson(response);
  } catch (error) {
    if (error instanceof UniversalBodyError)
      return universalJson({ error: error.code }, error.status);
    return universalProjectGateFailure(error);
  }
}
