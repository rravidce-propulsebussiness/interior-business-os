import type { DocumentSection } from '../platform/device-types.ts';
import { money, paise } from './finance-draft.ts';
import type { JsonValue, WorkspaceData } from './workspace-types.ts';

export const maxBoqAllowances = 50;

export function boqAllowanceRows(
  value: JsonValue | undefined,
): WorkspaceData[] {
  return Array.isArray(value)
    ? value.map((row) =>
        row && typeof row === 'object' && !Array.isArray(row) ? row : {},
      )
    : [];
}

export function reviewBoqAllowances(value: JsonValue | undefined): {
  issue: string;
  total: string;
  section: DocumentSection | null;
} {
  const invalid = (issue: string) => ({ issue, total: '', section: null });
  const allowances = boqAllowanceRows(value);
  if (value !== undefined && !Array.isArray(value))
    return invalid('Review the saved miscellaneous allowances.');
  if (allowances.length > maxBoqAllowances)
    return invalid('Use up to 50 miscellaneous allowances.');
  const rows: string[][] = [];
  let sum = 0;
  for (const row of allowances) {
    const stage = typeof row.stage === 'string' ? row.stage.trim() : '';
    const detail = typeof row.detail === 'string' ? row.detail.trim() : '';
    const amount =
      typeof row.amount === 'string' ? paise(row.amount.trim()) : null;
    if (!stage || stage.length > 100 || !detail || detail.length > 300)
      return invalid('Enter a stage and description for each allowance.');
    if (amount === null)
      return invalid(
        'Enter each allowance in INR with up to two decimal places.',
      );
    sum += amount;
    if (!Number.isSafeInteger(sum))
      return invalid('The total exceeds the supported allowance amount.');
    rows.push([stage, detail, money(amount)]);
  }
  const total = money(sum);
  return {
    issue: '',
    total,
    section: rows.length
      ? {
          heading: 'Miscellaneous allowances',
          columns: ['Work stage', 'Description', 'Amount'],
          rows: [...rows, ['Total', '', total]],
        }
      : null,
  };
}
