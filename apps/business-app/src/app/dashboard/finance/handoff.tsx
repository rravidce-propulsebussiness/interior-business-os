import Link from 'next/link';
import { activeOrganization } from '@business-os/auth/server';
import { canAccess } from '@business-os/auth';
import { loadContractHandoff } from './contract-handoff-data';
import { ContractHandoffView } from './contract-handoff-view';
export async function ContractHandoff({ revisionId }: { revisionId: string }) {
  return <ContractHandoffView data={await loadContractHandoff(revisionId)} />;
}
export async function ProjectCommercial({ projectId }: { projectId: string }) {
  const context = await activeOrganization();
  if (
    !context ||
    !canAccess(context, {
      organizationId: context.organizationId,
      permission: 'contract.view',
      moduleKey: 'billing',
    }) ||
    !context.entitlements.includes('projects')
  )
    return null;
  return (
    <p className="my-3">
      <Link
        className="underline"
        href={`/dashboard/finance/contracts?project_id=${projectId}`}
      >
        Commercial: contracts, schedules, invoices and payments
      </Link>
    </p>
  );
}
export async function CustomerStatementLink({
  customerId,
}: {
  customerId: string;
}) {
  const context = await activeOrganization();
  if (
    !context ||
    !canAccess(context, {
      organizationId: context.organizationId,
      permission: 'financial_report.view',
      moduleKey: 'billing',
    })
  )
    return null;
  return (
    <p className="my-3">
      <Link
        className="underline"
        href={`/dashboard/finance/statements/${customerId}`}
      >
        Customer account statement
      </Link>
    </p>
  );
}
