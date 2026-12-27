import 'server-only';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import type { TenantAccessContext } from '@business-os/core';
import { createFinanceRepository } from '@business-os/database/finance';
import { DomainError, idSchema } from '@business-os/shared';
import type {
  ContractHandoffData,
  ContractHandoffScope,
} from './contract-handoff-types';

function permissions(context: TenantAccessContext | null) {
  if (
    !context ||
    !context.entitlements.includes('projects') ||
    !canAccess(context, {
      organizationId: context.organizationId,
      permission: 'quotation.view',
      moduleKey: 'quotation',
    })
  )
    return null;
  const allowed = (permission: string) =>
    canAccess(context, {
      organizationId: context.organizationId,
      permission,
      moduleKey: 'billing',
    });
  const result = {
    view: allowed('contract.view'),
    create: allowed('contract.create'),
  };
  return result.view || result.create ? result : null;
}

/** Read only: loading a handoff never prepares or changes an agreement. */
export async function loadContractHandoff(
  revisionId: string,
): Promise<ContractHandoffData | null> {
  idSchema.parse(revisionId);
  const context = await activeOrganization();
  const allowed = permissions(context);
  if (!context || !allowed) return null;
  const s = await serverServices();
  const user = await s.authorization.requireAuthenticatedUser();
  if (user.id !== context.userId) throw new DomainError('FORBIDDEN');

  const { data: revision, error: revisionError } = await s.client
    .from('quotation_revisions')
    .select('id,organization_id,quotation_id,project_id,version')
    .eq('organization_id', context.organizationId)
    .eq('id', revisionId)
    .maybeSingle();
  // A failed read cannot stand in for an absent or revoked saved handoff.
  if (revisionError) throw new DomainError('INTERNAL_ERROR');
  if (!revision) return null;
  if (
    revision.id !== revisionId ||
    revision.organization_id !== context.organizationId ||
    !Number.isSafeInteger(revision.version) ||
    revision.version < 1
  )
    throw new DomainError('FORBIDDEN');
  const scope: ContractHandoffScope = {
    userId: user.id,
    organizationId: context.organizationId,
    revisionId,
    quotationId: idSchema.parse(revision.quotation_id),
    projectId: idSchema.parse(revision.project_id),
    revisionVersion: revision.version,
    permissions: allowed,
  };
  const finish = async (data: ContractHandoffData) => {
    // activeOrganization is request-cached. Read fresh membership/grants here
    // so an in-flight transfer cannot publish permissions revoked during I/O.
    const current = await s.authorization.requirePermission(
      scope.organizationId,
      'quotation.view',
      { moduleKey: 'quotation' },
    );
    const currentPermissions = permissions(current);
    if (
      !current ||
      current.userId !== scope.userId ||
      current.organizationId !== scope.organizationId ||
      !currentPermissions ||
      currentPermissions.view !== allowed.view ||
      currentPermissions.create !== allowed.create
    )
      throw new DomainError('FORBIDDEN');
    return data;
  };

  if (allowed.view) {
    const finance = createFinanceRepository(s.client, scope.organizationId);
    const contracts = await finance.search('contracts', {
      revision_id: revisionId,
    });
    // A revision has at most one contract. Reject partial or mismatched reads.
    if (
      contracts.page !== 1 ||
      contracts.total !== contracts.rows.length ||
      contracts.rows.length > 1
    )
      throw new DomainError('VALIDATION_FAILED');
    const existing = contracts.rows[0];
    if (existing) {
      if (
        existing.organization_id !== scope.organizationId ||
        existing.revision_id !== scope.revisionId ||
        existing.project_id !== scope.projectId
      )
        throw new DomainError('FORBIDDEN');
      if (typeof existing.contract_number !== 'string')
        throw new DomainError('VALIDATION_FAILED');
      return finish({
        kind: 'contract',
        scope,
        contract: {
          id: idSchema.parse(existing.id),
          number: existing.contract_number,
        },
      });
    }
  }
  if (!allowed.create) return null;

  const { data: response, error: responseError } = await s.client
    .from('quotation_customer_responses')
    .select('id,organization_id,quotation_id,revision_id,action')
    .eq('organization_id', scope.organizationId)
    .eq('quotation_id', scope.quotationId)
    .eq('revision_id', scope.revisionId)
    .maybeSingle();
  if (responseError) throw new DomainError('INTERNAL_ERROR');
  if (response) {
    if (
      response.organization_id !== scope.organizationId ||
      response.quotation_id !== scope.quotationId ||
      response.revision_id !== scope.revisionId
    )
      throw new DomainError('FORBIDDEN');
    idSchema.parse(response.id);
    if (
      response.action !== 'approved' &&
      response.action !== 'changes_requested' &&
      response.action !== 'declined'
    )
      throw new DomainError('VALIDATION_FAILED');
    if (response.action === 'approved')
      return finish({ kind: 'accepted', scope, responseId: response.id });
  }
  return finish({ kind: 'prepare-in-project', scope });
}
