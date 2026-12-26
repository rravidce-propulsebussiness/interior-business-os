import { calendarDate } from './calendar-date.ts';
import type { WorkspaceData } from './workspace-types.ts';

function warrantyIssues(
  source: WorkspaceData,
  data: WorkspaceData,
  issues: Record<string, string>,
) {
  const saved = source.values;
  let previous = source;
  if (saved && typeof saved === 'object' && !Array.isArray(saved))
    previous = saved;
  const effective = (key: string) => {
    const raw = data[key];
    const date = raw === '' || raw == null ? previous[key] : raw;
    if (date == null || date === '') return '';
    if (typeof date === 'string' && calendarDate(date)) return date;
    issues[key] = 'Review the warranty date. Use YYYY-MM-DD.';
    return '';
  };
  const start = effective('warranty_start');
  const end = effective('warranty_end');
  if (start && end && start > end) {
    const field = data.warranty_end ? 'warranty_end' : 'warranty_start';
    issues[field] =
      'Warranty end must be on or after the start. Blank dates keep saved values.';
  }
}

export function frozenChecklist(source: WorkspaceData) {
  const rows = source.checklist;
  if (!Array.isArray(rows) || !rows.length || rows.length > 100)
    throw Error('Checklist unavailable');
  const keys = new Map<string, boolean>();
  for (const row of rows) {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      typeof row.key !== 'string' ||
      !row.key.trim() ||
      keys.has(row.key) ||
      typeof row.required !== 'boolean'
    )
      throw Error('Invalid checklist');
    keys.set(row.key, row.required);
  }
  return keys;
}

export function checklistIssues(
  action: string,
  source: WorkspaceData,
  data: WorkspaceData,
) {
  const keys = frozenChecklist(source);
  const issues: Record<string, string> = {};
  const approval = action.endsWith('_approve');
  const handover = action === 'handover_approve';
  const seen = new Set<string>();
  const rows = Array.isArray(data.results) ? data.results : [];
  for (const [index, row] of rows.entries()) {
    const path = 'results.' + index + '.';
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      typeof row.key !== 'string' ||
      !keys.has(row.key) ||
      seen.has(row.key)
    ) {
      issues[path + 'key'] = 'Keep each original checklist key exactly once.';
      continue;
    }
    seen.add(row.key);
    if (typeof row.note === 'string' && Array.from(row.note).length > 3000)
      issues[path + 'note'] = 'Use up to 3,000 characters.';
    if (!approval) continue;
    if (row.result === 'fail' && (handover || data.status === 'passed'))
      issues[path + 'result'] = 'A failed item prevents approval as passed.';
    else if (
      keys.get(row.key) &&
      !['pass', 'fail'].includes(String(row.result))
    )
      issues[path + 'result'] = 'Check this required item before approval.';
  }
  if (seen.size !== keys.size)
    issues.results = 'Include every item from the original checklist.';
  if (action === 'handover_save' || handover)
    warrantyIssues(source, data, issues);
  if (handover) {
    for (const key of ['commercial_review', 'materials_review']) {
      const text = data[key];
      if (typeof text !== 'string' || Array.from(text.trim()).length < 3)
        issues[key] = 'Enter at least three characters.';
    }
  }
  return issues;
}
