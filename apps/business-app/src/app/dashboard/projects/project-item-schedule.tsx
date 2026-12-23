'use client';
import { usesPhoneDraft } from '../phone-draft-mode';
import { phoneSite } from '../phone-site';

import {
  useActionState,
  useEffect,
  useId,
  useState,
  useTransition,
} from 'react';
import { useRouter } from 'next/navigation';
import { saveProjectItemSchedule } from './[id]/site/stage-schedule-actions';
import { offsetPlanDate } from './project-schedule-dates';
import { useProjectScheduleSource } from './project-schedule-draft-context';
import {
  projectScheduleSeed,
  type ProjectScheduleActivation,
} from './project-schedule-draft-model';
import { useProjectScheduleDraft } from './use-project-schedule-draft';
import { ProjectScheduleDraftControls } from './project-schedule-draft-controls';
import type { ProjectScheduleForm } from './project-schedule-types';
export type ProjectItemScheduleRow = {
  stageId: string;
  kind: 'work' | 'check' | 'test' | 'qc' | 'material';
  index: number;
  title: string;
  plannedStart: string;
  plannedFinish: string;
  note: string;
  version: number;
};
type Props = {
  projectId: string;
  stageId: string;
  kind: ProjectItemScheduleRow['kind'];
  index: number;
  title: string;
  item?: ProjectItemScheduleRow | undefined;
  canPlan: boolean;
  planningMode?: 'full' | 'site' | undefined;
  today?: string | undefined;
  baselineStart?: string | undefined;
  baselineFinish?: string | undefined;
};
const readable = (date: string) => {
  if (!date) return '';
  const [y, m, d] = date.split('-');
  return d && m && y ? d + '/' + m + '/' + y : date;
};
/** One date editor per canonical stage item; no second progress checklist. */
export function ProjectItemSchedule(props: Props) {
  const [review, setReview] = useState(0);
  return (
    <div id={`project-schedule-${props.stageId}-${props.kind}-${props.index}`}>
      <ItemScheduleEditor
        {...props}
        key={review}
        openInitially={review > 0}
        onReviewed={() => setReview((value) => value + 1)}
      />
    </div>
  );
}

function ItemScheduleEditor({
  projectId,
  stageId,
  kind,
  index,
  title,
  item,
  canPlan,
  planningMode = 'full',
  today = '',
  baselineStart = '',
  baselineFinish = '',
  openInitially,
  onReviewed,
}: Props & { openInitially: boolean; onReviewed: () => void }) {
  const router = useRouter();
  const inputId = useId();
  const local = usesPhoneDraft();
  const { selection, message: sourceMessage } = useProjectScheduleSource({
    projectId,
    stageId,
    kind,
    index,
    title,
  });
  const [activation, setActivation] =
    useState<ProjectScheduleActivation | null>(() =>
      openInitially && local && selection
        ? {
            ...selection,
            seed: projectScheduleSeed(
              selection.source,
              baselineStart,
              baselineFinish,
            ),
          }
        : null,
    );
  const [open, setOpen] = useState(openInitially);
  const [currentVersion, setCurrentVersion] = useState(item?.version ?? 0);
  const [form, setForm] = useState<ProjectScheduleForm>(
    () =>
      activation?.seed ?? {
        planned_start: item?.plannedStart || baselineStart,
        planned_finish: item?.plannedFinish || baselineFinish,
        note: item?.note ?? '',
      },
  );
  const { planned_start: start, planned_finish: finish, note } = form;
  const setStart = (value: string) =>
    setForm((current) => ({ ...current, planned_start: value }));
  const setFinish = (value: string) =>
    setForm((current) => ({ ...current, planned_finish: value }));
  const setNote = (value: string) =>
    setForm((current) => ({ ...current, note: value }));
  const [localPending, transition] = useTransition();
  const [localMessage, setLocalMessage] = useState('');
  const draft = useProjectScheduleDraft({
    local,
    activation,
    selection,
    form,
    restore: setForm,
    onReviewed,
  });
  const savedStart =
    local && selection ? selection.source.plannedStart : item?.plannedStart;
  const savedFinish =
    local && selection ? selection.source.plannedFinish : item?.plannedFinish;
  const hasSavedRange = Boolean(savedStart && savedFinish);
  const hasBaseline = Boolean(baselineStart && baselineFinish);
  // Refresh this editor when another user updates the stage schedule.
  useEffect(() => {
    if (open || local) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- This effect synchronizes browser, server, or event state with the component.
    setCurrentVersion(item?.version ?? 0);
    setForm({
      planned_start: item?.plannedStart || baselineStart,
      planned_finish: item?.plannedFinish || baselineFinish,
      note: item?.note ?? '',
    });
  }, [
    item?.version,
    item?.plannedStart,
    item?.plannedFinish,
    item?.note,
    baselineStart,
    baselineFinish,
    open,
    local,
  ]);
  const [result, submit, pending] = useActionState(
    async (_previous: { saved: boolean; message: string }, form: FormData) => {
      // The protected local lifecycle is the only phone-local schedule path.
      // It must never fall through to a generic site enqueue or guessed version.
      if (usesPhoneDraft())
        return {
          saved: false,
          message:
            'Open this exact item’s saved planning form before submitting dates.',
        };
      const saved = await (phoneSite('schedule', projectId, form, {
        stageId,
        kind,
        index,
        title,
        version: currentVersion,
      }) ??
        saveProjectItemSchedule(
          {
            projectId,
            stageId,
            kind,
            index,
            title,
            version: currentVersion,
          },
          form,
        ));
      if (saved.saved) {
        setCurrentVersion(saved.version ?? currentVersion + 1);
        setOpen(false);
        router.refresh();
      }
      return { saved: saved.saved, message: saved.message };
    },
    { saved: false, message: '' },
  );
  const blocked = local && (draft.blocked || localPending);
  const toggle = () => {
    if (open) {
      if (local) draft.flush();
      setOpen(false);
      return;
    }
    if (local && !activation) {
      if (selection) {
        const seed = projectScheduleSeed(
          selection.source,
          baselineStart,
          baselineFinish,
        );
        setForm(seed);
        setActivation({ ...selection, seed });
        setLocalMessage('');
      } else setLocalMessage(sourceMessage);
    }
    setOpen(true);
  };
  const feedback = local
    ? draft.message || localMessage || (open ? sourceMessage : '')
    : result.message;
  return (
    <div className="pv2-item-schedule">
      <div className="pv2-item-schedule-current">
        <span aria-hidden="true">▦</span>
        {hasSavedRange ? (
          <span>
            <b>Current plan</b> {readable(savedStart!)} –{' '}
            {readable(savedFinish!)}
            {hasBaseline && (
              <small className="pv2-item-schedule-baseline">
                Baseline {readable(baselineStart)} – {readable(baselineFinish)}
              </small>
            )}
          </span>
        ) : hasBaseline ? (
          <span>
            <b>Auto baseline</b> {readable(baselineStart)} –{' '}
            {readable(baselineFinish)}
          </span>
        ) : (
          <span>Dates not planned</span>
        )}
        {local && kind !== 'work' && kind !== 'check' && !selection && (
          <small>Adjust these dates in the online workspace.</small>
        )}
        {((canPlan && (!local || kind === 'work' || kind === 'check')) ||
          (local && (selection !== null || activation !== null))) && (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            className="pv2-item-schedule-toggle"
          >
            {open
              ? 'Close dates'
              : hasSavedRange
                ? 'Adjust dates'
                : hasBaseline
                  ? 'Adjust schedule'
                  : 'Plan dates'}
          </button>
        )}
      </div>
      {open && (canPlan || local) && (
        <form
          action={local ? undefined : submit}
          className="pv2-item-schedule-form"
          onSubmit={
            local
              ? (event) => {
                  event.preventDefault();
                  if (blocked) return;
                  transition(async () => {
                    try {
                      await draft.submit();
                      setLocalMessage('');
                    } catch (error) {
                      setLocalMessage(
                        error instanceof Error
                          ? error.message
                          : 'These dates remain saved for review.',
                      );
                    }
                  });
                }
              : undefined
          }
        >
          {today && (
            <div
              className="pv2-item-schedule-shortcuts"
              aria-label="Quick planned dates"
            >
              <span>Quick plan</span>
              <button
                type="button"
                disabled={blocked}
                onClick={() => {
                  setStart(today);
                  setFinish(today);
                }}
              >
                Today
              </button>
              <button
                type="button"
                disabled={blocked}
                onClick={() => {
                  const tomorrow = offsetPlanDate(today, 1);
                  setStart(tomorrow);
                  setFinish(tomorrow);
                }}
              >
                Tomorrow
              </button>
              <button
                type="button"
                disabled={blocked}
                onClick={() => {
                  setStart(today);
                  setFinish(offsetPlanDate(today, 6));
                }}
              >
                Next 7 days
              </button>
            </div>
          )}
          <p className="pv2-hint">
            {planningMode === 'site'
              ? 'Site engineers may adjust current and upcoming work dates. Starting work still requires the project’s approvals and safety checks.'
              : 'Owners and project managers may adjust the current plan.'}{' '}
            The auto baseline stays tied to the project creation date.
          </p>
          <div className="pv2-item-schedule-dates">
            <label htmlFor={inputId + '-start'}>
              Planned start
              <input
                type="date"
                id={inputId + '-start'}
                name="planned_start"
                required
                disabled={blocked}
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </label>
            <label htmlFor={inputId + '-finish'}>
              Planned finish
              <input
                type="date"
                id={inputId + '-finish'}
                name="planned_finish"
                required
                disabled={blocked}
                min={start || undefined}
                value={finish}
                onChange={(event) => setFinish(event.target.value)}
              />
            </label>
          </div>
          <label htmlFor={inputId + '-note'}>
            Planning note (optional)
            <input
              type="text"
              id={inputId + '-note'}
              name="note"
              maxLength={500}
              disabled={blocked}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Sequence, assignee, or expected site access"
            />
          </label>
          <button
            type="submit"
            className="pv2-button pv2-primary"
            disabled={
              pending ||
              localPending ||
              blocked ||
              !start ||
              !finish ||
              finish < start
            }
          >
            {pending || localPending ? 'Saving dates…' : 'Save planned dates'}
          </button>
        </form>
      )}
      {open && local && activation && (
        <ProjectScheduleDraftControls draft={draft} title={title} />
      )}
      {feedback && (
        <p
          role="status"
          className={
            'pv2-form-feedback ' +
            ((local ? !draft.blocked : result.saved) ? 'good' : 'bad')
          }
        >
          {feedback}
        </p>
      )}
    </div>
  );
}
