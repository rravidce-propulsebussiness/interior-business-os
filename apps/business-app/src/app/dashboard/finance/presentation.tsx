import Link from 'next/link';
export const titles: Record<string, string> = {
  contracts: 'Contracts',
  payment_schedules: 'Payment schedules',
  payment_schedule_items: 'Milestones',
  payment_requests: 'Payment requests',
  invoices: 'Invoices and proformas',
  payments: 'Payments',
  payment_allocations: 'Allocations',
  receipts: 'Receipts',
  change_orders: 'Change orders',
  payment_methods: 'Payment methods',
  tax_codes: 'Tax codes',
  organization_billing_settings: 'Billing settings',
};
export const text = (row: Record<string, unknown>, key: string) =>
  typeof row[key] === 'string'
    ? row[key]
    : typeof row[key] === 'number'
      ? String(row[key])
      : '';
type Row = Record<string, unknown>;

/** Field fallbacks shared by every finance record list. */
export const recordFields = {
  reference: (r: Row) =>
    text(r, 'contract_number') ||
    text(r, 'invoice_number') ||
    text(r, 'payment_number') ||
    text(r, 'receipt_number') ||
    text(r, 'change_order_number') ||
    text(r, 'request_number') ||
    text(r, 'label') ||
    text(r, 'name') ||
    text(r, 'code') ||
    'Draft / details',
  party: (r: Row) =>
    text(r, 'customer_name') || text(r, 'description') || text(r, 'reason'),
  status: (r: Row) => text(r, 'effective_status') || text(r, 'status'),
  amount: (r: Row) =>
    text(r, 'current_contract_value') ||
    text(r, 'total') ||
    text(r, 'amount') ||
    text(r, 'net_adjustment') ||
    text(r, 'expected_amount'),
  balance: (r: Row) => text(r, 'balance') || text(r, 'unallocated_amount'),
};
export function RecordList({
  entity,
  rows,
}: {
  entity: string;
  rows: Record<string, unknown>[];
}) {
  if (!rows.length)
    return (
      <p className="bos-table-empty my-4 text-muted-foreground">
        No matching records.
      </p>
    );
  return (
    <div className="bos-table-wrap my-4 overflow-x-auto">
      <table className="bos-table w-full text-left">
        <thead>
          <tr>
            <th className="p-3">Reference</th>
            <th className="p-3">Customer / description</th>
            <th className="p-3">Status</th>
            <th className="p-3">Amount</th>
            <th className="p-3">Balance / unallocated</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr className="border-t" key={text(r, 'id')}>
              <td className="p-3">
                <Link
                  className="underline"
                  href={`/dashboard/finance/${entity}/${text(r, 'id')}`}
                >
                  {recordFields.reference(r)}
                </Link>
              </td>
              <td className="p-3">{recordFields.party(r)}</td>
              <td className="p-3">{recordFields.status(r)}</td>
              <td className="p-3">
                {text(r, 'currency')} {recordFields.amount(r)}
              </td>
              <td className="p-3">{recordFields.balance(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Metrics({ data }: { data: unknown }) {
  if (!Array.isArray(data)) return null;
  const labels: Record<string, string> = {
    original_contract_value: 'Original contract',
    approved_change_order_value: 'Approved changes',
    current_contract_value: 'Current contract',
    invoiced_amount: 'Invoiced (tax invoices)',
    paid_amount: 'Collected',
    outstanding_invoices: 'Outstanding invoices',
    unallocated_advance: 'Unallocated advance',
    unbilled_contract_value: 'Remaining unbilled',
    overdue: 'Overdue invoices',
    payments_this_month: 'Collected this month',
    schedule_unallocated: 'Unallocated schedule balance',
  };
  return (
    <>
      {data.map((item: Record<string, unknown>, index: number) => (
        <section className="bos-metric-section my-6" key={index}>
          <h2 className="text-xl">
            Financial summary / {text(item, 'currency')}
          </h2>
          <dl className="bos-metrics my-3 grid gap-3 sm:grid-cols-3">
            {Object.entries(labels).map(([key, label]) => (
              <div key={key}>
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-xl">{text(item, key)}</dd>
              </div>
            ))}
          </dl>
          <p className="bos-help text-sm">
            Negative unbilled or schedule balances indicate a deduction that
            needs commercial reconciliation. Refunds and credit notes are
            separate workflows.
          </p>
        </section>
      ))}
    </>
  );
}
