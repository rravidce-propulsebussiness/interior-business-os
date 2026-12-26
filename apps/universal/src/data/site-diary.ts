import type { DocumentSpec } from '../platform/device-types.ts';
import { calendarDate } from './calendar-date.ts';
import { projectQuotationId } from './project-source.ts';
import type { WorkspaceData } from './workspace-types.ts';

export const diaryFields = [
  ['work', 'Work carried out'],
  ['crew', 'People on site'],
  ['curing', 'Curing areas and times'],
  ['issues', 'Blockers and follow-up'],
] as const;

export function diaryKey(project: string, day: string) {
  if (!projectQuotationId(project) || !calendarDate(day)) return null;
  return project + ':' + day;
}

export function diaryDays(project: string, rows: readonly { id: string }[]) {
  return rows
    .map(({ id }) => {
      const day = id.slice(-10);
      return diaryKey(project, day) === id ? day : '';
    })
    .filter(Boolean)
    .sort()
    .reverse();
}

export function diaryReview(
  data: WorkspaceData,
  day: string,
  projectName: string,
) {
  const issues: Record<string, string> = {};
  const rows: string[][] = [];
  for (const [key, label] of diaryFields) {
    const value = data[key];
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || value.length > 2000) {
      issues[key] = 'Use up to 2,000 characters.';
      continue;
    }
    const text = value.trim();
    if (!text) continue;
    if (key === 'crew' && !/^(0|[1-9]\d{0,4})$/.test(text))
      issues[key] = 'Enter a whole number from 0 to 99,999.';
    rows.push([label, text]);
  }
  const document: DocumentSpec | null =
    calendarDate(day) && rows.length && !Object.keys(issues).length
      ? {
          title: 'Daily site report · ' + day,
          subtitle: projectName,
          sections: [
            { heading: 'Site diary', columns: ['Item', 'Details'], rows },
          ],
          footer: 'Local draft · Pending review',
        }
      : null;
  return { issues, document };
}
