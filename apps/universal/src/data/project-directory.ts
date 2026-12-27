import type { Scope } from './outbox.ts';

export type ProjectSummary = Readonly<{
  id: string;
  name: string;
  code: string;
  status: string;
  projectType: string;
  address: string;
  createdAt: string;
  client: string;
  industry: string;
  progress: number | null;
  customerId: string | null;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const textFields = [
  'name',
  'code',
  'status',
  'projectType',
  'address',
  'createdAt',
  'client',
  'industry',
] as const;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Error('Invalid project directory object');
  }
  return value as Record<string, unknown>;
}

export function decodeProjectSummary(value: unknown): ProjectSummary {
  const row = object(value);
  const { id, progress, customerId } = row;
  if (typeof id !== 'string' || !uuid.test(id)) {
    throw Error('Invalid project identity');
  }
  if (
    progress !== null &&
    (typeof progress !== 'number' ||
      !Number.isFinite(progress) ||
      progress < 0 ||
      progress > 100)
  ) {
    throw Error('Invalid project progress');
  }
  if (
    customerId !== null &&
    (typeof customerId !== 'string' || !uuid.test(customerId))
  ) {
    throw Error('Invalid project customer identity');
  }
  const text = {} as Record<(typeof textFields)[number], string>;
  for (const field of textFields) {
    const fieldValue = row[field];
    if (typeof fieldValue !== 'string')
      throw Error('Invalid project field: ' + field);
    text[field] = fieldValue;
  }
  if (!text.name.trim()) throw Error('Missing project name');
  return { id, progress, customerId, ...text };
}

// Consumes /api/mobile/modules?module=projects envelopes. The caller must
// establish authenticated scope and current read permission before decoding.
export function decodeProjectDirectory(value: unknown, scope: Scope) {
  const envelope = object(value);
  if (
    envelope.mobileScope !== scope.userId + ':' + scope.organizationId ||
    typeof envelope.version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(envelope.version)
  ) {
    throw Error('Project directory scope or version mismatch');
  }
  const options = object(envelope.options);
  if (options.module !== 'projects') throw Error('Unexpected module');
  const props = object(options.props);
  if (!Array.isArray(props.projects)) throw Error('Missing project rows');
  const rows = props.projects.map(decodeProjectSummary);
  if (new Set(rows.map((row) => row.id)).size !== rows.length) {
    throw Error('Duplicate project identity');
  }
  return { version: envelope.version, rows };
}

// Local search only: never issues a network request while typing.
export function filterProjects(
  rows: readonly ProjectSummary[],
  query: string,
  status: string | null = null,
): ProjectSummary[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (status !== null && row.status !== status) return false;
    const haystack = [
      row.name,
      row.code,
      row.client,
      row.address,
      row.projectType,
      row.industry,
      row.status,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
