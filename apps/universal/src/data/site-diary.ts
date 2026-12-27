import {
  completionDraftDate,
  dailyPlan,
  milestoneRows,
} from './project-timeline.ts';
import type { AttachmentOwner } from '../platform/attachment-metadata.ts';
import type { DocumentSpec } from '../platform/device-types.ts';
import { calendarDate } from './calendar-date.ts';
import { documentFile } from './document-file.ts';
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

export type DiaryAttachmentTarget = Readonly<{
  diaryId: string;
  projectName: string;
}>;

export function diaryAttachmentFields(target: DiaryAttachmentTarget) {
  const date = target.diaryId.slice(-10);
  const project = target.diaryId.slice(0, -11);
  if (diaryKey(project, date) !== target.diaryId)
    throw Error('Select a saved daily report.');
  return {
    diaryEntryId: target.diaryId,
    diaryDate: date,
    diaryProjectName: target.projectName,
  };
}

export function diaryAttachment(
  row: { id: string; data: WorkspaceData },
  diaryId: string,
  owner: AttachmentOwner,
) {
  if (row.data.diaryEntryId !== diaryId) return null;
  return documentFile(row.data.attachment, row.id, owner);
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
  milestones?: unknown,
) {
  const schedule = milestoneRows(milestones);
  const plan = schedule && dailyPlan(schedule, day);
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
  const planned = plan?.work.map((item) => {
    const completion = completionDraftDate(item, day);
    return [
      String(item.name),
      String(item.planned_start),
      String(item.planned_end),
      completion ? 'Completion draft · ' + completion : 'Planned',
    ];
  });
  const earlier = plan?.earlierWork.map((item) => [
    String(item.name),
    String(item.planned_end),
  ]);
  const document: DocumentSpec | null =
    calendarDate(day) && rows.length && !Object.keys(issues).length
      ? {
          title: 'Daily site report · ' + day,
          subtitle: projectName,
          sections: [
            ...(planned?.length
              ? [
                  {
                    heading: 'Current plan for this day',
                    columns: ['Milestone', 'Start', 'End', 'Status'],
                    rows: planned,
                  },
                ]
              : []),
            ...(earlier?.length
              ? [
                  {
                    heading: 'Earlier milestones without completion drafts',
                    columns: ['Milestone', 'Planned end'],
                    rows: earlier,
                  },
                ]
              : []),
            { heading: 'Site diary', columns: ['Item', 'Details'], rows },
          ],
          footer:
            !plan || plan.incomplete
              ? 'Local draft · Incomplete schedule · Pending review'
              : 'Local draft · Pending review',
        }
      : null;
  return { issues, document, plan };
}
