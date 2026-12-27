export type Period = 'month' | 'quarter' | 'year' | 'all';

type DocumentRow = {
  date: string;
  total: number;
  status: string;
  number: string | null;
  partyName: string;
};

type Purchase = { productName: string; sellerName: string };

export function filterFinanceRegister<
  Invoice extends DocumentRow & { href: string },
  Bill extends DocumentRow,
  Order extends Purchase,
>(
  data: {
    invoiceRows: Invoice[];
    expenseRows: Bill[];
    acceptedOrders: Order[];
  },
  params: { period?: string | null; q?: string | null },
  now = new Date(),
) {
  const period: Period =
    params.period === 'month' ||
    params.period === 'quarter' ||
    params.period === 'year'
      ? params.period
      : 'all';
  const q = (params.q ?? '').trim().slice(0, 80).toLowerCase();
  const cutoff =
    period === 'all'
      ? ''
      : new Date(
          Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth() -
              (period === 'month' ? 0 : period === 'quarter' ? 2 : 11),
            1,
          ),
        )
          .toISOString()
          .slice(0, 10);
  const inPeriod = (row: DocumentRow) => !cutoff || row.date >= cutoff;
  const proforma = (row: Invoice) =>
    row.href.startsWith('/dashboard/finance/invoices/');
  const matches = (...values: string[]) =>
    !q || values.join(' ').toLowerCase().includes(q);
  const matchesDocument = (row: DocumentRow) =>
    matches(row.number ?? '', row.partyName, row.status);
  const sales = data.invoiceRows.filter(inPeriod);
  const bills = data.expenseRows.filter(inPeriod);
  // Text search narrows the visible register. Summary amounts always cover
  // the selected date range, excluding advances and unposted documents.
  return {
    period,
    q,
    issuedTotal: sales.reduce(
      (sum, row) =>
        row.status === 'issued' && !proforma(row)
          ? sum + Number(row.total)
          : sum,
      0,
    ),
    recordedTotal: bills.reduce(
      (sum, row) => (row.status === 'recorded' ? sum + Number(row.total) : sum),
      0,
    ),
    billCount: bills.length,
    invoiceRows: sales.filter((row) =>
      proforma(row)
        ? matches(
            row.number === 'Project advance' ? '' : (row.number ?? ''),
            row.status,
            'project advance',
            'proforma',
          )
        : matchesDocument(row),
    ),
    expenseRows: bills.filter(matchesDocument),
    acceptedOrders: data.acceptedOrders.filter((row) =>
      matches(row.productName, row.sellerName),
    ),
  };
}
