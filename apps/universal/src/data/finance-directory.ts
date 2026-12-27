import type { Scope } from './outbox.ts';

export type FinanceTab = 'invoices' | 'expenses';

export type FinanceDocumentSummary = Readonly<{
  id: string;
  number: string | null;
  partyName: string;
  date: string;
  total: number;
  status: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Error('Invalid finance directory object');
  }
  return value as Record<string, unknown>;
}

export function decodeFinanceDocument(value: unknown): FinanceDocumentSummary {
  const row = object(value);
  const { id, number, partyName, date, total, status } = row;
  if (typeof id !== 'string' || !uuid.test(id))
    throw Error('Invalid finance document identity');
  if (number !== null && typeof number !== 'string')
    throw Error('Invalid document number');
  if (typeof partyName !== 'string') throw Error('Invalid party name');
  if (typeof date !== 'string' || !date.trim())
    throw Error('Invalid document date');
  if (typeof total !== 'number' || !Number.isFinite(total))
    throw Error('Invalid document total');
  if (typeof status !== 'string' || !status.trim())
    throw Error('Invalid document status');
  return { id, number, partyName, date, total, status };
}

// Consumes /api/mobile/modules?module=finance or ?module=expenses envelopes.
// Never mixes sales invoices with purchase bills/expenses.
export function decodeFinanceDirectory(
  value: unknown,
  scope: Scope,
  expectedTab: FinanceTab,
) {
  const envelope = object(value);
  if (
    envelope.mobileScope !== scope.userId + ':' + scope.organizationId ||
    typeof envelope.version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(envelope.version)
  ) {
    throw Error('Finance directory scope or version mismatch');
  }
  const options = object(envelope.options);
  const expectedModule = expectedTab === 'invoices' ? 'finance' : 'expenses';
  if (options.module !== expectedModule)
    throw Error('Unexpected finance module');
  const props = object(options.props);
  if (props.tab !== expectedTab) throw Error('Unexpected finance tab');
  const key = expectedTab === 'invoices' ? 'invoiceRows' : 'expenseRows';
  if (!Array.isArray(props[key])) throw Error('Missing finance rows');
  const rows = (props[key] as unknown[]).map(decodeFinanceDocument);
  if (new Set(rows.map((r) => r.id)).size !== rows.length) {
    throw Error('Duplicate finance document identity');
  }
  return { version: envelope.version, tab: expectedTab, rows };
}

export function filterFinanceDocuments(
  rows: readonly FinanceDocumentSummary[],
  query: string,
  status: string | null = null,
): FinanceDocumentSummary[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (status !== null && row.status !== status) return false;
    const haystack = [row.number ?? '', row.partyName, row.status, row.date]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
