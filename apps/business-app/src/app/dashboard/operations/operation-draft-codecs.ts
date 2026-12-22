import type { OperationDraftAction } from '../phone-editor';
import type { MilestoneCommandAccess } from './milestone-command-types';
import type { SiteNoteCommandAccess } from './site-note-command-types';
import type { TaskProgressCommandAccess } from './task-progress-command-types';
import {
  decodeMilestoneDraft,
  milestoneDraftForm,
  milestoneDraftScope,
} from './milestone-draft-form';
import {
  decodeSiteNoteDraft,
  siteNoteDraftForm,
  siteNoteDraftScope,
} from './site-note-draft-form';
import {
  decodeTaskProgressDraft,
  taskProgressDraftForm,
  taskProgressDraftScope,
} from './task-progress-draft-form';

export type OperationCommandAccess =
  MilestoneCommandAccess | SiteNoteCommandAccess | TaskProgressCommandAccess;
export type OperationDraftForm = Record<string, string>;
export type OperationDraftCodec = {
  action: OperationDraftAction;
  noun: string;
  sourceLabel: string;
  startLabel: string;
  savedLabel: string;
  fields: readonly { key: string; label: string; humanize?: boolean }[];
  limits: Readonly<Record<string, number>>;
  form: (value: Record<string, unknown>) => OperationDraftForm;
  decode: (value: unknown) => OperationDraftForm;
  scope: (
    access: OperationCommandAccess | undefined,
    initial: Record<string, unknown>,
  ) => string | null;
};

const codecs: Record<OperationDraftAction, OperationDraftCodec> = {
  milestone_progress: {
    action: 'milestone_progress',
    noun: 'milestone',
    sourceLabel: 'milestone',
    startLabel: 'Start from current milestone',
    savedLabel: 'Saved milestone',
    fields: [
      { key: 'status', label: 'Status', humanize: true },
      { key: 'completion_percentage', label: 'Progress %' },
      { key: 'reason', label: 'Block reason' },
    ],
    limits: { completion_percentage: 26, reason: 10000 },
    form: milestoneDraftForm,
    decode: decodeMilestoneDraft,
    scope: (access, initial) =>
      milestoneDraftScope(
        access?.action === 'milestone_progress' ? access : undefined,
        initial,
      ),
  },
  site_note: {
    action: 'site_note',
    noun: 'site note',
    sourceLabel: 'task',
    startLabel: 'Start a new site note',
    savedLabel: 'Saved site note',
    fields: [{ key: 'note', label: 'Site note' }],
    limits: { note: 10000 },
    form: siteNoteDraftForm,
    decode: decodeSiteNoteDraft,
    scope: (access, initial) =>
      siteNoteDraftScope(
        access?.action === 'site_note' ? access : undefined,
        initial,
      ),
  },
  task_progress: {
    action: 'task_progress',
    noun: 'task progress',
    sourceLabel: 'task',
    startLabel: 'Start from current task',
    savedLabel: 'Saved task progress',
    fields: [
      { key: 'status', label: 'Status', humanize: true },
      { key: 'completion_percentage', label: 'Progress %' },
      { key: 'reason', label: 'Reason' },
    ],
    limits: { completion_percentage: 25, reason: 3000 },
    form: taskProgressDraftForm,
    decode: decodeTaskProgressDraft,
    scope: (access, initial) =>
      taskProgressDraftScope(
        access?.action === 'task_progress' ? access : undefined,
        initial,
      ),
  },
};

/** Only these fixed form codecs have a native draft/submission contract. */
export function operationDraftCodec(
  action: string,
): OperationDraftCodec | null {
  return action === 'milestone_progress' ||
    action === 'site_note' ||
    action === 'task_progress'
    ? codecs[action]
    : null;
}
