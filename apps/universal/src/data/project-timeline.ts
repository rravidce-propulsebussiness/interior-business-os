import { calendarDate } from './calendar-date.ts';
import { readCompletion } from './milestone-evidence.ts';
import type { WorkspaceData } from './workspace-types.ts';

export function milestoneRows(value: unknown): WorkspaceData[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  for (const row of value) {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      typeof row.id !== 'string' ||
      !row.id ||
      ids.has(row.id)
    )
      return null;
    ids.add(row.id);
  }
  return value;
}

export function milestoneIssues(row: WorkspaceData) {
  const issues: Record<string, string> = {};
  if (typeof row.name !== 'string' || !row.name.trim())
    issues.name = 'Enter a milestone name.';
  const start = row.planned_start;
  const end = row.planned_end;
  const validStart = typeof start === 'string' && calendarDate(start);
  const validEnd = typeof end === 'string' && calendarDate(end);
  if (!validStart) issues.planned_start = 'Use a valid YYYY-MM-DD.';
  if (!validEnd) issues.planned_end = 'Use a valid YYYY-MM-DD.';
  if (validStart && validEnd && start > end)
    issues.planned_end = 'End date must be on or after the start date.';
  return issues;
}

export function unplannedPaymentStages(
  rows: readonly WorkspaceData[],
  stages: readonly { name: string }[],
) {
  const nameKey = (name: string) =>
    name.trim().toLowerCase().replace(/\s+/g, ' ');
  const existing = new Set<string>();
  for (const row of rows) {
    if (typeof row.name === 'string') existing.add(nameKey(row.name));
    if (typeof row.paymentStage === 'string')
      existing.add(nameKey(row.paymentStage));
  }
  return stages
    .map(({ name }) => name)
    .filter((name) => !existing.has(nameKey(name)));
}

export function moveMilestone(
  rows: WorkspaceData[],
  index: number,
  step: -1 | 1,
) {
  const destination = index + step;
  if (!rows[index] || !rows[destination]) return rows;
  const next = rows.slice();
  next[index] = rows[destination]!;
  next[destination] = rows[index]!;
  return next;
}

export function timelineSummary(rows: WorkspaceData[]) {
  if (
    !rows.length ||
    rows.some((row) => Object.keys(milestoneIssues(row)).length)
  )
    return null;
  const starts = rows.map((row) => String(row.planned_start)).sort();
  const ends = rows.map((row) => String(row.planned_end)).sort();
  return {
    start: starts[0]!,
    end: ends[ends.length - 1]!,
    lines: rows.map((row, index) => [
      index + 1,
      String(row.name),
      String(row.planned_start),
      String(row.planned_end),
      String(row.description ?? ''),
    ]),
  };
}

export function localDay(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export function completionDraftDate(row: WorkspaceData, day: string) {
  const completion = readCompletion(row.completion);
  return completion && calendarDate(day) && completion.date <= day
    ? completion.date
    : null;
}

export function dailyPlan(rows: WorkspaceData[], day: string) {
  if (!calendarDate(day)) return null;
  const work: WorkspaceData[] = [];
  const earlierWork: WorkspaceData[] = [];
  let incomplete = 0;
  for (const row of rows) {
    if (Object.keys(milestoneIssues(row)).length) {
      incomplete++;
    } else if (
      String(row.planned_start) <= day &&
      day <= String(row.planned_end)
    ) {
      work.push(row);
    } else if (
      String(row.planned_end) < day &&
      !completionDraftDate(row, day)
    ) {
      earlierWork.push(row);
    }
  }
  return { work, earlierWork, incomplete };
}
