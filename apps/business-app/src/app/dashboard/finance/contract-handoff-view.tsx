import Link from 'next/link';
import { FinanceForm } from './form';
import type { ContractHandoffData } from './contract-handoff-types';

export function ContractHandoffView({
  data,
}: {
  data: ContractHandoffData | null;
}) {
  if (!data) return null;
  if (data.kind === 'contract')
    return (
      <p className="my-4">
        <Link
          className="underline"
          href={`/dashboard/finance/contracts/${data.contract.id}`}
        >
          Open contract {data.contract.number}
        </Link>
      </p>
    );
  if (data.kind === 'prepare-in-project')
    return (
      <section className="my-5 rounded border p-4">
        <h2 className="text-lg font-semibold">
          Next: prepare signed agreement
        </h2>
        <p className="mt-2 text-sm">
          No separate online customer approval is required. Once the owner has
          finalized and issued this quotation, open the converted Won
          lead&apos;s project, choose <strong>Quote &amp; Agreement</strong>,
          and select
          <strong> Prepare agreement</strong> for the correct issued quotation.
          Then upload the signed PDF as the customer&apos;s acceptance evidence.
        </p>
        <Link
          className="mt-3 inline-block underline"
          href="/dashboard/projects"
        >
          Open Projects
        </Link>
      </section>
    );
  return (
    <section className="my-5 rounded border p-4">
      <h2 className="text-xl">Quotation accepted — prepare agreement</h2>
      <p className="mt-2 text-sm text-slate-600">
        Your accepted quotation supplies the project scope. Construction stages
        follow quoted floors; interior stages follow the room-wise BOQ, included
        trades, materials and specifications. Creating the agreement prepares
        the corresponding timeline automatically. Work cannot begin until
        agreement and design approvals are recorded.
      </p>
      <FinanceForm
        title="Create agreement and prepare timeline"
        initial={{
          action: 'create_contract',
          revision_id: data.scope.revisionId,
        }}
      />
    </section>
  );
}
