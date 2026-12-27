import type { Scope } from './outbox.ts';

export type EmployeeSummary = Readonly<{
  id: string;
  code: string;
  name: string;
  role: string;
  department: string;
  workLocation: string;
  status: string;
  salary: string | number | null;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const textFields = [
  'code',
  'name',
  'role',
  'department',
  'workLocation',
  'status',
] as const;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Error('Invalid employee directory object');
  }
  return value as Record<string, unknown>;
}

export function decodeEmployeeSummary(
  value: unknown,
  canViewSalary: boolean,
): EmployeeSummary {
  const row = object(value);
  const { id } = row;
  if (typeof id !== 'string' || !uuid.test(id))
    throw Error('Invalid employee identity');
  const text = {} as Record<(typeof textFields)[number], string>;
  for (const field of textFields) {
    const fieldValue = row[field];
    if (typeof fieldValue !== 'string')
      throw Error('Invalid employee field: ' + field);
    text[field] = fieldValue;
  }
  if (!text.name.trim()) throw Error('Missing employee name');
  // Defense in depth: never retain salary fields when payment.view is absent.
  const rawSalary = canViewSalary ? row.salary : null;
  const salary =
    rawSalary === null || rawSalary === undefined
      ? null
      : typeof rawSalary === 'string' ||
          (typeof rawSalary === 'number' && Number.isFinite(rawSalary))
        ? rawSalary
        : (() => {
            throw Error('Invalid employee salary');
          })();
  return { id, ...text, salary };
}

// Consumes /api/mobile/modules?module=employees envelopes.
// Excludes private emergency contacts and personal documents from the summary projection.
export function decodeEmployeeDirectory(value: unknown, scope: Scope) {
  const envelope = object(value);
  if (
    envelope.mobileScope !== scope.userId + ':' + scope.organizationId ||
    typeof envelope.version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(envelope.version)
  ) {
    throw Error('Employee directory scope or version mismatch');
  }
  const options = object(envelope.options);
  if (options.module !== 'employees') throw Error('Unexpected module');
  const props = object(options.props);
  if (!Array.isArray(props.employees)) throw Error('Missing employee rows');
  const canViewSalary = props.canViewSalary === true;
  const rows = props.employees.map((row) =>
    decodeEmployeeSummary(row, canViewSalary),
  );
  if (new Set(rows.map((r) => r.id)).size !== rows.length) {
    throw Error('Duplicate employee identity');
  }
  return { version: envelope.version, canViewSalary, rows };
}

export function filterEmployees(
  rows: readonly EmployeeSummary[],
  query: string,
  status: string | null = null,
): EmployeeSummary[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (status !== null && row.status !== status) return false;
    const haystack = [
      row.name,
      row.code,
      row.role,
      row.department,
      row.workLocation,
      row.status,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
