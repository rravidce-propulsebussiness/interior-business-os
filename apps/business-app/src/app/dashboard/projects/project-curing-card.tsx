'use client';
import { useSitePreparation } from './use-site-preparation';
import { phoneSite } from '../phone-site';
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  attachCuringRoundPhoto,
  createCuringPlan,
  recordCuringRound,
} from './[id]/site/curing-actions';

export type CuringRoundView = {
  key: string;
  planId: string;
  title: string;
  roundAt: string;
  time: string;
  day: string;
  status: 'recorded' | 'due' | 'missed' | 'upcoming';
  recordable: boolean;
  late: boolean;
  remarks: string;
  hasPhoto: boolean;
};

const label = {
  recorded: 'Recorded',
  due: 'Due now',
  missed: 'Missed',
  upcoming: 'Upcoming',
} as const;

function RoundForm({
  projectId,
  round,
}: {
  projectId: string;
  round: CuringRoundView;
}) {
  const draft = useSitePreparation({
    operation: 'curing',
    projectId,
    planId: round.planId,
    roundAt: round.roundAt,
  });
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [photoRecoveryGateId, setPhotoRecoveryGateId] = useState<string | null>(
    null,
  );
  // Keep one submission ID across retries of the same unchanged input; reset on edit or acceptance.
  const submissionRef = useRef<string | null>(null);
  const resetSubmission = () => {
    submissionRef.current = null;
  };
  const currentSubmission = () => {
    submissionRef.current ??= crypto.randomUUID();
    return submissionRef.current;
  };
  return (
    <form
      className="pf-curing-form"
      key={draft.key}
      onChange={(event) => {
        resetSubmission();
        if (!draft.bundled) return;
        const form = new FormData(event.currentTarget);
        const input: EventTarget = event.target;
        const file =
          input instanceof HTMLInputElement && input.name === 'file'
            ? input.files?.[0]
            : undefined;
        draft.save({ remarks: String(form.get('remarks') ?? '') }, file);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        form.set('plan_id', round.planId);
        form.set('round_at', round.roundAt);
        if (photoRecoveryGateId) {
          setMessage(null);
          start(async () => {
            const attached = await attachCuringRoundPhoto(
              projectId,
              photoRecoveryGateId,
              form,
            );
            setMessage({ ok: attached.saved, text: attached.message });
            if (attached.saved) {
              setPhotoRecoveryGateId(null);
              router.refresh();
            }
          });
          return;
        }
        if (draft.bundled) {
          start(() => draft.submit(form));
          return;
        }
        setMessage(null);
        const submissionId = currentSubmission();
        start(async () => {
          const result = await (phoneSite('curing', projectId, form) ??
            recordCuringRound(projectId, form, submissionId));
          const needsPhotoRetry =
            result.saved &&
            Boolean(result.id) &&
            result.message.startsWith('Round recorded, but the photo');
          setMessage({
            ok: result.saved && !needsPhotoRetry,
            text: result.message,
          });
          if (needsPhotoRetry && result.id) {
            setPhotoRecoveryGateId(result.id);
            resetSubmission();
            router.refresh();
            return;
          }
          if (result.saved) {
            setPhotoRecoveryGateId(null);
            resetSubmission();
            router.refresh();
          }
        });
      }}
    >
      <input
        name="remarks"
        defaultValue={draft.initial?.remarks ?? ''}
        disabled={draft.disabled || pending || Boolean(photoRecoveryGateId)}
        required
        minLength={3}
        maxLength={1000}
        placeholder="What was done? e.g. Slab ponded, hessian wet"
        aria-label="Remarks"
      />
      <label className="pf-camera">
        <span aria-hidden="true">📷</span>
        <span>Photo</span>
        <input
          type="file"
          name="file"
          disabled={draft.disabled || pending}
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
        />
      </label>
      <button
        className="pf-btn pf-btn-primary pf-wide pf-big"
        disabled={pending || draft.disabled}
      >
        {pending
          ? 'Saving…'
          : photoRecoveryGateId
            ? 'Retry photo upload'
            : 'Record round'}
      </button>
      {draft.photo && <p>Saved photo: {draft.photo}</p>}
      {draft.notice && <p role="status">{draft.notice}</p>}
      {message && (
        <p role="status" className={'pf-msg ' + (message.ok ? 'ok' : 'bad')}>
          {message.text}
        </p>
      )}
    </form>
  );
}

export function CuringRounds({
  projectId,
  rounds,
  canRecord,
}: {
  projectId: string;
  rounds: CuringRoundView[];
  canRecord: boolean;
}) {
  const [open, setOpen] = useState(rounds.find((r) => r.recordable)?.key ?? '');
  const [showAll, setShowAll] = useState(false);
  const todayRounds = rounds.filter((round) => round.day === 'Today');
  const visibleRounds = showAll ? rounds : todayRounds;
  const hasOtherDays = rounds.some((round) => round.day !== 'Today');
  if (!rounds.length)
    return (
      <p className="pf-empty">No curing rounds scheduled for these days.</p>
    );
  return (
    <div className="pf-round-list">
      {hasOtherDays && (
        <div className="pf-rounds-toolbar">
          <span>
            {showAll ? 'All available curing days' : 'Today’s curing log'}
          </span>
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll((value) => !value)}
          >
            {showAll ? 'Show today only' : 'Show all days'}
          </button>
        </div>
      )}
      {!visibleRounds.length ? (
        <p className="pf-empty pf-rounds-empty">
          No curing rounds scheduled for today.
        </p>
      ) : (
        <ol className="pf-rounds">
          {visibleRounds.map((round) => (
            <li key={round.key} className={'pf-round pf-round-' + round.status}>
              <button
                type="button"
                className="pf-round-head"
                aria-expanded={open === round.key}
                disabled={!canRecord || !round.recordable}
                onClick={() => setOpen(open === round.key ? '' : round.key)}
              >
                <span className="pf-round-time">
                  <b>{round.time}</b>
                  <small>{round.day}</small>
                </span>
                <span className="pf-round-title">
                  {round.title}
                  {round.remarks && (
                    <small>
                      {round.remarks}
                      {round.hasPhoto ? ' · 📷' : ''}
                    </small>
                  )}
                </span>
                <span className={'pf-pill pf-pill-' + round.status}>
                  {label[round.status]}
                  {round.late ? ' · late' : ''}
                </span>
              </button>
              {canRecord && round.recordable && open === round.key && (
                <RoundForm projectId={projectId} round={round} />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function CuringPlanForm({
  projectId,
  stages,
  today,
}: {
  projectId: string;
  stages: { id: string; label: string }[];
  today: string;
}) {
  const draft = useSitePreparation({ operation: 'plan', projectId });
  const staleStage =
    draft.initial?.stage_id &&
    !stages.some((stage) => stage.id === draft.initial?.stage_id);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const submissionRef = useRef<string | null>(null);
  const resetSubmission = () => {
    submissionRef.current = null;
  };
  const currentSubmission = () => {
    submissionRef.current ??= crypto.randomUUID();
    return submissionRef.current;
  };
  // Match private.project_curing_plans CHECK (ends_on <= starts_on + 120).
  const recurringUntil = new Date(today + 'T00:00:00.000Z');
  recurringUntil.setUTCDate(recurringUntil.getUTCDate() + 120);
  const recurringEnd = recurringUntil.toISOString().slice(0, 10);
  return (
    <form
      className="pf-panel pf-grid-form"
      key={draft.key}
      onChange={(event) => {
        resetSubmission();
        if (!draft.bundled) return;
        const form = new FormData(event.currentTarget);
        draft.save({
          stage_id: String(form.get('stage_id') ?? ''),
          title: String(form.get('title') ?? ''),
          spec_reference: String(form.get('spec_reference') ?? ''),
          starts_on: today,
        });
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        if (draft.bundled) {
          start(() => draft.submit(form));
          return;
        }
        setMessage(null);
        const submissionId = currentSubmission();
        start(async () => {
          const result = await (phoneSite('plan', projectId, form) ??
            createCuringPlan(projectId, form, submissionId));
          setMessage({ ok: result.saved, text: result.message });
          if (result.saved) {
            resetSubmission();
            router.refresh();
          }
        });
      }}
    >
      <label className="pf-field">
        <span>Stage</span>
        <select
          name="stage_id"
          required
          disabled={draft.disabled || pending}
          defaultValue={staleStage ? '' : draft.initial?.stage_id}
        >
          {staleStage && (
            <option value="" disabled>
              Saved stage unavailable
            </option>
          )}
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="pf-field">
        <span>Title</span>
        <input
          name="title"
          defaultValue={draft.initial?.title ?? ''}
          disabled={draft.disabled || pending}
          required
          minLength={3}
          maxLength={160}
          placeholder="e.g. Ground floor slab curing"
        />
      </label>
      <label className="pf-field pf-span">
        <span>Approved specification</span>
        <input
          name="spec_reference"
          defaultValue={draft.initial?.spec_reference ?? ''}
          disabled={draft.disabled || pending}
          required
          minLength={3}
          maxLength={300}
          placeholder="Drawing / BOQ clause that sets the curing period"
        />
      </label>
      <input type="hidden" name="starts_on" value={today} />
      <input type="hidden" name="ends_on" value={recurringEnd} />
      <input type="hidden" name="round_times" value="07:00,12:00,17:00" />
      <input type="hidden" name="grace_minutes" value="60" />
      {draft.notice && <p role="status">{draft.notice}</p>}
      {draft.initial?.starts_on && draft.initial.starts_on !== today && (
        <p>
          Saved on {draft.initial.starts_on}. The new routine starts on {today}.
        </p>
      )}
      <button
        className="pf-btn pf-btn-primary"
        disabled={pending || draft.disabled}
      >
        {pending ? 'Saving…' : 'Start daily curing routine'}
      </button>
      {message && (
        <p role="status" className={'pf-msg ' + (message.ok ? 'ok' : 'bad')}>
          {message.text}
        </p>
      )}
    </form>
  );
}
