import type { Scope } from './outbox.ts';

export type QuotationSummary = Readonly<{
  id: string;
  quotationNumber: string;
  createdAt: string;
  customerId: string;
  customerName: string;
  projectName: string;
  latestRevisionId: string;
  revisionNumber: number | null;
  status: string;
  amount: string | null;
  currency: string;
  industry: string;
  hasIssued: boolean;
  shared: boolean;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Error('Invalid quotation directory object');
  }
  return value as Record<string, unknown>;
}

export function decodeQuotationRecord(value: unknown): QuotationSummary {
  const record = object(value);
  const { id, quotationNumber, createdAt, customerId, hasIssued } = record;
  if (typeof id !== 'string' || !uuid.test(id))
    throw Error('Invalid quotation identity');
  if (typeof customerId !== 'string' || !uuid.test(customerId))
    throw Error('Invalid customer identity');
  if (typeof quotationNumber !== 'string' || !quotationNumber.trim())
    throw Error('Missing quotation number');
  if (typeof createdAt !== 'string') throw Error('Invalid quotation createdAt');
  if (typeof hasIssued !== 'boolean')
    throw Error('Invalid quotation issued flag');
  const latest = object(record.latest);
  const row = object(latest.row);
  const revision = object(latest.revision);
  if (typeof revision.id !== 'string' || !uuid.test(revision.id))
    throw Error('Invalid revision identity');
  if (typeof row.status !== 'string') throw Error('Invalid quotation status');
  const amount =
    row.amount === null || row.amount === undefined ? null : row.amount;
  if (amount !== null && typeof amount !== 'string')
    throw Error('Invalid quotation amount');
  const revNum = row.revision_number === undefined ? null : row.revision_number;
  if (
    revNum !== null &&
    (typeof revNum !== 'number' || !Number.isSafeInteger(revNum) || revNum < 0)
  ) {
    throw Error('Invalid revision number');
  }
  return {
    id,
    quotationNumber,
    createdAt,
    customerId,
    customerName:
      typeof row.customer_name === 'string' ? row.customer_name : '',
    projectName: typeof row.project_name === 'string' ? row.project_name : '',
    latestRevisionId: revision.id,
    revisionNumber: revNum,
    status: row.status,
    amount,
    currency: typeof row.currency === 'string' ? row.currency : '',
    industry: typeof latest.industry === 'string' ? latest.industry : '',
    hasIssued,
    shared: latest.shared === true,
  };
}

// Consumes /api/mobile/modules?module=quotations&format=quotation-directory-v1.
// Caller must establish authenticated scope and quotation.view permission first.
export function decodeQuotationDirectory(value: unknown, scope: Scope) {
  const envelope = object(value);
  if (
    envelope.mobileScope !== scope.userId + ':' + scope.organizationId ||
    typeof envelope.version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(envelope.version)
  ) {
    throw Error('Quotation directory scope or version mismatch');
  }
  const options = object(envelope.options);
  if (options.module !== 'quotations') throw Error('Unexpected module');
  const props = object(options.props);
  if (
    props.directoryComplete !== true ||
    props.organizationId !== scope.organizationId ||
    !Array.isArray(props.records)
  ) {
    throw Error('Incomplete or cross-tenant quotation directory');
  }
  const rows = props.records.map(decodeQuotationRecord);
  if (new Set(rows.map((row) => row.id)).size !== rows.length) {
    throw Error('Duplicate quotation identity');
  }
  return { version: envelope.version, rows };
}

export function filterQuotations(
  rows: readonly QuotationSummary[],
  query: string,
  status: string | null = null,
): QuotationSummary[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (status === 'shared' && !row.shared) return false;
    if (status === 'issued' && !row.hasIssued) return false;
    if (
      status !== null &&
      status !== 'shared' &&
      status !== 'issued' &&
      row.status !== status
    )
      return false;
    const haystack = [
      row.quotationNumber,
      row.customerName,
      row.projectName,
      row.industry,
      row.status,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
