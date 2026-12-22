'use client';

import Link from 'next/link';
import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { queueOnPhone } from '../../../lib/mobile-form';
import { hasPhone, phoneOffline } from '../phone-editor';
import { siteCommand, saveTaskProgress } from './actions';
import {
  TASK_PROGRESS_STATUSES,
  type TaskProgressCommandAccess,
} from './task-progress-command-types';
import {
  taskProgressCancelsAt100,
  taskProgressCompletes,
  taskProgressDraftForm,
} from './task-progress-draft-form';
import { useOperationDraft } from './use-operation-draft';
import { OperationDraftControls } from './operation-draft-controls';

declare global {
  interface Window {
    businessBundledWorkspace?: boolean;
  }
}

type Props = {
  id: string;
  version: number;
  status: string;
  progress: string;
  access?: TaskProgressCommandAccess | undefined;
};

/** Connected refreshes use the newly returned source values. A native form
 * retains its mounted binding and original raw values when a grant changes. */
export function TaskProgressForm(props: Props) {
  const retain = Boolean(props.access) && hasPhone() && phoneOffline();
  return (
    <TaskProgressEditor
      key={retain ? 'native-task-progress' : props.id + ':' + props.version}
      {...props}
    />
  );
}

/** The existing compact task editor, shared by its website detail and the
 * exact saved command route. Source identity is never an editable field. */
function TaskProgressEditor({ id, version, status, progress, access }: Props) {
  const router = useRouter();
  const prefix = useId();
  const initial = {
    id,
    version,
    status,
    completion_percentage: progress,
    reason: '',
  };
  const [form, setForm] = useState(() => taskProgressDraftForm(initial));
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const bundled =
    typeof window !== 'undefined' && window.businessBundledWorkspace === true;
  const unbound = bundled && !access;
  const draft = useOperationDraft({
    action: access ? 'task_progress' : '',
    access,
    initial,
    form,
    restore: (saved) => setForm(taskProgressDraftForm(saved)),
  });
  const permissionBlocked = access?.permissions.submit === false;
  const unsupported = bundled && Boolean(access) && !draft.local;
  const completionBlocked =
    access?.permissions.complete === false && taskProgressCompletes(form);
  const cancelledAt100 = Boolean(access) && taskProgressCancelsAt100(form);
  const disabled =
    unbound ||
    unsupported ||
    permissionBlocked ||
    pending ||
    (draft.local && (!draft.ready || draft.blocked));
  const feedback = unbound
    ? 'Open the saved task progress form to edit this task on your phone.'
    : unsupported
      ? 'Update the Android app and reopen this task progress form to use saved edits.'
      : permissionBlocked
        ? 'Current access allows viewing this task progress only.'
        : draft.local && draft.blocked
          ? draft.message
          : completionBlocked
            ? 'Complete predecessor tasks before completing this task. Your entered values remain in the form.'
            : cancelledAt100
              ? 'A cancelled task cannot have 100% progress. Your entered values remain in the form.'
              : draft.local
                ? draft.message
                : message;
  return (
    <form
      className="flex max-w-xl flex-wrap items-end gap-3 rounded-md border p-3"
      data-task-progress-form
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || completionBlocked || cancelledAt100) return;
        start(async () => {
          if (draft.local) {
            await draft.submit();
            return;
          }
          // An unbound bundled form must never create a legacy cmd_task row.
          if (bundled) return;
          if (access) {
            const result = await saveTaskProgress({
              action: 'task_progress',
              input: { id, version, ...form },
            });
            setMessage(result.message);
            if (result.ok) router.refresh();
            return;
          }
          const input = { kind: 'task' as const, id, version, ...form };
          const phone = queueOnPhone('task', input);
          if (phone) {
            setMessage(await phone);
            return;
          }
          const result = await siteCommand(input);
          setMessage(result.message);
          if (result.saved) router.refresh();
        });
      }}
    >
      <label className="text-sm" htmlFor={prefix + '-status'}>
        Status
        <select
          id={prefix + '-status'}
          name="status"
          disabled={disabled}
          required
          value={form.status}
          className="block rounded border p-2"
          onChange={(event) =>
            setForm((current) => ({ ...current, status: event.target.value }))
          }
        >
          {form.status === '' && <option value="">Select…</option>}
          {TASK_PROGRESS_STATUSES.map((value) => (
            <option key={value} value={value}>
              {value.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm" htmlFor={prefix + '-progress'}>
        Progress %
        <input
          id={prefix + '-progress'}
          className="block w-24 rounded border p-2"
          name="progress"
          disabled={disabled}
          value={form.completion_percentage}
          type="number"
          min="0"
          max="100"
          step="0.000001"
          required
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              completion_percentage: event.target.value,
            }))
          }
        />
      </label>
      <label className="w-full text-sm" htmlFor={prefix + '-reason'}>
        Reason
        <input
          id={prefix + '-reason'}
          name="reason"
          className="block w-full rounded border p-2"
          maxLength={3000}
          disabled={disabled}
          value={form.reason}
          onChange={(event) =>
            setForm((current) => ({ ...current, reason: event.target.value }))
          }
        />
      </label>
      <button
        disabled={disabled || completionBlocked || cancelledAt100}
        className="rounded bg-primary px-3 py-2 text-sm text-primary-foreground"
      >
        {pending ? 'Saving…' : 'Save'}
      </button>
      <p role="status" className="text-sm">
        {feedback}
      </p>
      {unbound && (
        <Link
          className="text-sm underline"
          href={'/dashboard/operations/command/task_progress?id=' + id}
        >
          Open task progress
        </Link>
      )}
      <OperationDraftControls draft={draft} />
    </form>
  );
}
