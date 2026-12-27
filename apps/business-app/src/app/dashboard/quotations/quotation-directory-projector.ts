import { currencyValue } from './quote-money';
import type {
  QuotationDirectoryData,
  QuotationDirectoryProps,
  QuotationDirectoryQuery,
  QuotationDirectorySelection,
  VisibleQuotation,
} from './quotation-directory-types';

/** Search remains the commercial RPC's literal quotation-number prefix. */
export function quotationDirectoryQuery(
  params: Record<string, unknown> = {},
): QuotationDirectoryQuery {
  if (Object.keys(params).some((key) => !['q', 'page', 'status'].includes(key)))
    throw Error('Invalid quotation directory query');
  for (const value of Object.values(params))
    if (
      value !== undefined &&
      (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value))
    )
      throw Error('Invalid quotation directory query');
  const query = String(params.q ?? '').trim();
  const status = params.status ?? '';
  const rawPage = params.page ?? '1';
  const page = Number(rawPage);
  if (
    query.length > 100 ||
    (status !== '' && status !== 'shared') ||
    typeof rawPage !== 'string' ||
    !/^[0-9]+$/.test(rawPage) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 200
  )
    throw Error('Invalid quotation directory query');
  return { query, page, viewStatus: status };
}

/** The server writes records in root-created order; native preserves this order
 * while selecting encrypted rows, so pagination has one consistent definition. */
export function selectQuotationDirectory(
  data: QuotationDirectoryData,
  query: QuotationDirectoryQuery,
): { data: QuotationDirectoryData; selection: QuotationDirectorySelection } {
  if (data.directoryComplete !== true)
    throw Error('Quotation directory needs a complete sync');
  const prefix = query.query.toLowerCase();
  const records = data.records.filter(
    (record) =>
      record.quotationNumber.toLowerCase().startsWith(prefix) &&
      (query.viewStatus !== 'shared' ||
        (record.hasIssued && (!data.sharingAvailable || record.issuedShared))),
  );
  return {
    data: {
      ...data,
      records: records.slice((query.page - 1) * 25, query.page * 25),
    },
    selection: { ...query, total: records.length },
  };
}

/** Website and packaged app render the same page props after indexed selection. */
export function quotationDirectoryProps(
  data: QuotationDirectoryData,
  selection: QuotationDirectorySelection,
): {
  organization: QuotationDirectoryData['organization'];
  props: QuotationDirectoryProps;
} {
  if (
    data.directoryComplete !== true ||
    data.records.length > 25 ||
    !Number.isSafeInteger(selection.total) ||
    selection.total < 0 ||
    selection.total > 5000 ||
    !Number.isSafeInteger(selection.page) ||
    selection.page < 1 ||
    selection.page > 200 ||
    data.records.length !==
      Math.min(25, Math.max(0, selection.total - (selection.page - 1) * 25))
  )
    throw Error('Quotation directory needs a complete sync');
  const visible: VisibleQuotation[] = data.records.map((record) => {
    if (selection.viewStatus === 'shared') {
      if (!record.hasIssued || (data.sharingAvailable && !record.issuedShared))
        throw Error('Quotation directory selection changed');
      return record.issued ?? record.latest;
    }
    return record.latest;
  });
  const groups = new Map<
    string,
    { id: string; name: string; quotes: VisibleQuotation[] }
  >();
  for (const quote of visible) {
    const group = groups.get(quote.customerId);
    if (group) group.quotes.push(quote);
    else
      groups.set(quote.customerId, {
        id: quote.customerId,
        name: quote.row.customer_name || 'Customer',
        quotes: [quote],
      });
  }
  const finalByCustomer = new Map(data.finalEntries);
  const mobileCustomers = [...groups.values()]
    .map((group) => ({
      ...group,
      quotes: group.quotes.sort(
        (a, b) =>
          (data.finalStatusAvailable
            ? Number(
                b.revision.quotation_id === finalByCustomer.get(group.id),
              ) -
              Number(a.revision.quotation_id === finalByCustomer.get(group.id))
            : 0) ||
          b.createdAt.localeCompare(a.createdAt) ||
          (b.row.quotation_number ?? '').localeCompare(
            a.row.quotation_number ?? '',
          ) ||
          b.row.id.localeCompare(a.row.id),
      ),
    }))
    .sort(
      (a, b) =>
        (b.quotes[0]?.createdAt ?? '').localeCompare(
          a.quotes[0]?.createdAt ?? '',
        ) || a.name.localeCompare(b.name),
    );
  const shared = visible.filter((quote) => quote.shared);
  const values = shared.reduce(
    (sum, quote) => sum + (Number(quote.row.amount) || 0),
    0,
  );
  return {
    organization: data.organization,
    props: {
      filter: {
        query: selection.query,
        page: selection.page,
        status: selection.viewStatus === 'shared' ? 'issued' : '',
        parent_id: null,
      },
      viewStatus: selection.viewStatus,
      cards: [
        {
          label: 'Total Quotations',
          value:
            data.companyQuotationCount === null
              ? '—'
              : data.companyQuotationCount.toLocaleString('en-IN'),
          note: 'Company quotations',
          icon: '▤',
          tone: 'orange',
        },
        {
          label: 'Clients Quoted',
          value: new Set(
            visible.map((quote) => quote.customerId),
          ).size.toLocaleString('en-IN'),
          note: 'On this page',
          icon: '♙',
          tone: 'purple',
        },
        {
          label: 'Shared',
          value: data.sharingAvailable
            ? shared.length.toLocaleString('en-IN')
            : '—',
          note: 'On this page',
          icon: '➤',
          tone: 'green',
        },
        {
          label: 'Shared Value',
          value: data.sharingAvailable
            ? currencyValue(
                data.organization.default_currency || 'INR',
                String(values),
              )
            : '—',
          note: 'Shared quotations on this page',
          icon: '₹',
          tone: 'blue',
        },
      ],
      canCreate: data.canCreate,
      canEdit: data.canEdit,
      canRemove: data.canRemove,
      hasMore: selection.page * 25 < selection.total,
      mobileCustomers,
      quotes: visible.map((quote) => quote.row),
      revisionEntries: visible.map((quote) => [quote.row.id, quote.revision]),
      finalEntries: data.finalEntries,
      finalEligibility: data.finalEligibility,
      finalStatusAvailable: data.finalStatusAvailable,
      manualByCustomer: data.manualByCustomer,
      sharingAvailable: data.sharingAvailable,
    },
  };
}
