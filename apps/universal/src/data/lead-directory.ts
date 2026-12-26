import type { Scope } from './outbox.ts';

export type LeadCategory =
  'construction' | 'interior' | 'technology' | 'combined' | null;
export type LeadSummary = Readonly<{
  id: string;
  version: number;
  name: string;
  number: string;
  phone: string;
  location: string;
  category: LeadCategory;
  requirement: string;
  stageName: string;
  lifecycle: string;
  priority: string;
  assignedName: string;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fields = [
  'name',
  'number',
  'phone',
  'location',
  'requirement',
  'stageName',
  'lifecycle',
  'priority',
  'assignedName',
] as const;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid lead directory object');
  return value as Record<string, unknown>;
}

export function decodeLeadSummary(value: unknown): LeadSummary {
  const row = object(value);
  const { id, version, category } = row;
  if (
    typeof id !== 'string' ||
    !uuid.test(id) ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1
  ) {
    throw Error('Invalid lead identity');
  }
  if (
    category !== null &&
    category !== 'construction' &&
    category !== 'interior' &&
    category !== 'technology' &&
    category !== 'combined'
  ) {
    throw Error('Invalid lead category');
  }
  const text = {} as Record<(typeof fields)[number], string>;
  for (const field of fields) {
    const value = row[field];
    if (typeof value !== 'string') throw Error('Invalid lead field: ' + field);
    text[field] = value;
  }
  if (!text.name.trim()) throw Error('Missing lead name');
  return { id, version, category, ...text };
}

// Consumes the existing full /api/mobile/modules?module=leads response with
// X-Device-Directory: 1. The caller must establish authenticated scope and
// current read permission first. The module digest is NOT a feed revision.
export function decodeLeadDirectory(value: unknown, scope: Scope) {
  const envelope = object(value);
  if (
    envelope.mobileScope !== scope.userId + ':' + scope.organizationId ||
    typeof envelope.version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(envelope.version)
  ) {
    throw Error('Lead directory scope or version mismatch');
  }
  const options = object(envelope.options);
  if (options.module !== 'leads') throw Error('Unexpected module');
  const props = object(options.props);
  if (
    props.directoryComplete !== true ||
    !Array.isArray(props.rows) ||
    props.count !== props.rows.length
  ) {
    throw Error('Incomplete lead directory');
  }
  const rows = props.rows.map(decodeLeadSummary);
  if (new Set(rows.map((row) => row.id)).size !== rows.length)
    throw Error('Duplicate lead identity');
  return { version: envelope.version, rows };
}

// Local search only: do not issue another request when the user types.
export function filterLeads(
  rows: readonly LeadSummary[],
  query: string,
  lifecycle: string | null = null,
): LeadSummary[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (lifecycle !== null && row.lifecycle !== lifecycle) return false;
    const haystack = [
      row.name,
      row.number,
      row.phone,
      row.location,
      row.category ?? '',
      row.stageName,
      row.requirement,
      row.assignedName,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
