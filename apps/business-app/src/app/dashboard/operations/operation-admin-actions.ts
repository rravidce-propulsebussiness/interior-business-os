'use server';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { revalidatePath } from 'next/cache';
import {
  operationAdminContextSchema,
  operationAdminOriginalSchema,
  operationAdminReceiptMatches,
  operationAdminScopeSchema,
  operationAdminUuid,
  operationAdminInput,
  type OperationAdminCommand,
  type OperationAdminReceipt,
} from './operation-admin-model';

export async function loadOperationAdmin(value: unknown) {
  const scope = operationAdminScopeSchema.parse(value);
  const services = await serverServices();
  const user = await services.authorization.requireAuthenticatedUser();
  const active = await activeOrganization();
  if (!active) throw Error('Select an active company.');
  const { data, error } = await services.client.rpc('operation_admin_context', {
    p_org: active.organizationId,
    p_action: scope.operation,
    p_project: scope.projectId,
    p_record: scope.recordId,
  });
  if (error) throw Error('The complete administration source is unavailable.');
  const context = operationAdminContextSchema.parse(data);
  if (
    context.organizationId !== active.organizationId ||
    context.actorId !== user.id ||
    context.operation !== scope.operation ||
    context.projectId !== scope.projectId ||
    context.target.recordId !== scope.recordId
  )
    throw Error('Administration scope changed. Reopen the saved form.');
  await services.authorization.requireOrganizationMembership(
    active.organizationId,
  );
  const fresh = await activeOrganization();
  const currentUser = await services.authorization.requireAuthenticatedUser();
  const authority = (v: NonNullable<typeof active>) =>
    JSON.stringify({
      organizationId: v.organizationId,
      userId: v.userId,
      membershipId: v.membershipId,
      status: v.membershipStatus,
      roles: (v.roles ?? [])
        .map((r) => JSON.stringify([r.id, r.name, r.branchId]))
        .sort(),
      grants: (v.grants ?? [])
        .map((g) =>
          JSON.stringify([
            g.permission,
            g.scope.kind,
            g.scope.kind === 'branch' ? g.scope.branchId : '',
          ]),
        )
        .sort(),
      entitlements: [...(v.entitlements ?? [])].sort(),
    });
  if (
    !fresh ||
    currentUser.id !== user.id ||
    authority(active) !== authority(fresh)
  )
    throw Error(
      'Administration authority changed while loading the source. Reopen the form.',
    );
  return context;
}
async function deliver(
  value: unknown,
  submissionId: string,
  readOnly: boolean,
): Promise<OperationAdminReceipt | { ok: false; message: string }> {
  try {
    const command = operationAdminOriginalSchema.parse(
      value,
    ) as OperationAdminCommand;
    operationAdminUuid.parse(submissionId);
    const services = await serverServices();
    const user = await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw Error('Select an active company.');
    const args = {
      p_org: active.organizationId,
      p_action: command.operation,
      p_project: command.projectId,
      p_target: command.target,
      p_values: command.values,
      p_submission: submissionId,
    };
    const existing = await services.client.rpc(
      'operation_admin_receipt_read',
      args,
    );
    if (existing.error) throw Error(existing.error.message);
    let data: unknown = existing.data;
    if (data === null) {
      if (readOnly)
        return {
          ok: false,
          message:
            'The exact original administration receipt is not confirmed. The saved submission remains held.',
        };
      operationAdminInput(command);
      const result = await services.client.rpc('operation_admin_commit', args);
      if (result.error) throw Error(result.error.message);
      data = result.data;
    }
    if (
      !operationAdminReceiptMatches(
        data,
        command,
        submissionId,
        `${user.id}:${active.organizationId}`,
      )
    )
      throw Error(
        'The acknowledgment does not match the exact original administration change.',
      );
    try {
      if (!readOnly) revalidatePath('/dashboard/operations', 'layout');
    } catch {
      /* A cache refresh cannot erase an exact receipt. */
    }
    return data;
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message.slice(0, 300)
          : 'Administration change needs review.',
    };
  }
}
export async function submitOperationAdmin(
  value: unknown,
  submissionId: string,
) {
  return deliver(value, submissionId, false);
}
export async function lookupOperationAdmin(
  value: unknown,
  submissionId: string,
) {
  return deliver(value, submissionId, true);
}
