import { z } from 'zod';
import { notFound } from 'next/navigation';
import { financeServices } from '../../service';
import { Metrics, RecordList, titles } from '../../presentation';
import {
  PageHeader,
  Pager,
  Panel,
  SegmentedNav,
  humanize,
} from '../../../premium-page';

export default async function CustomerStatement({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; page?: string }>;
}) {
  const { id } = await params,
    q = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const s = await financeServices('financial_report.view', true);
  const sections = [
    ['contracts', 'contract.view'],
    ['invoices', 'invoice.view'],
    ['payments', 'payment.view'],
    ['payment_allocations', 'payment.view'],
    ['receipts', 'receipt.view'],
    ['change_orders', 'change_order.view'],
  ].filter(([, permission]) => s.allowed(permission!));
  const tab =
    sections.find(([entity]) => entity === q.tab)?.[0] ?? sections[0]?.[0];
  const page = Math.max(1, Number(q.page) || 1);
  const summary = await s.finance.summary(undefined, id);
  const result = tab
    ? await s.finance.search(tab, { customer_id: id }, page)
    : { rows: [], total: 0 };
  return (
    <main id="main-content" tabIndex={-1} className="bos-page bos-scope">
      <PageHeader
        crumbs={[
          { label: 'Finance', href: '/dashboard/finance' },
          { label: 'Customer account statement' },
        ]}
        icon="file"
        eyebrow="Finance"
        title="Customer account statement"
        description="Current commercial position, grouped by currency. Invoices and allocations determine outstanding balances; receipts preserve the original payment acknowledgment."
      />
      <Metrics data={summary} />
      {sections.length > 0 && (
        <SegmentedNav
          label="Statement sections"
          items={sections.map(([entity]) => ({
            href: `?tab=${entity}`,
            label: titles[entity!] ?? humanize(entity),
            current: entity === tab,
          }))}
        />
      )}
      {tab && (
        <Panel
          title={titles[tab] ?? humanize(tab)}
          description={`${result.total} records`}
          flush
        >
          <RecordList entity={tab} rows={result.rows} />
        </Panel>
      )}
      {tab && (
        <Pager
          label="Statement pages"
          previousHref={page > 1 ? `?tab=${tab}&page=${page - 1}` : undefined}
          nextHref={
            page * 25 < result.total
              ? `?tab=${tab}&page=${page + 1}`
              : undefined
          }
        />
      )}
    </main>
  );
}
