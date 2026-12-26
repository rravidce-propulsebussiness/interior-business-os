'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  openProjectScheduleDraft,
  type ProjectScheduleDraftSession,
} from '../phone-editor';
import type { ProjectScheduleForm } from './project-schedule-types';
import {
  canRestartProjectSchedule,
  canReviewProjectSchedule,
  canReviewUnopenedProjectSchedule,
  decodeProjectScheduleForm,
  sameProjectScheduleTarget,
  type ProjectScheduleActivation,
  type ProjectScheduleReview,
  type ProjectScheduleSelection,
} from './project-schedule-draft-model';

type Binding = {
  activation: ProjectScheduleActivation;
  session: ProjectScheduleDraftSession;
  current: ProjectScheduleForm;
  acknowledged: string | null;
  restoring: string | null;
  blocked: boolean;
  failed: boolean;
  busy: boolean;
  pendingWrites: number;
  message: string;
  serial: Promise<void>;
};

function snapshot(entry: Binding | null): ProjectScheduleReview | null {
  return entry
    ? {
        scope: entry.activation.scope,
        target: entry.activation.target,
        acknowledged: entry.acknowledged,
        pristine:
          entry.acknowledged === null &&
          entry.session.view.values === null &&
          entry.session.view.status === 'draft'
            ? JSON.stringify(entry.activation.seed)
            : null,
        failed: entry.failed,
        busy: entry.busy,
        pendingWrites: entry.pendingWrites,
        held: entry.blocked,
        view: { ...entry.session.view },
      }
    : null;
}

/** A closed item is inert. Its first explicit open pins one native session. */
export function useProjectScheduleDraft({
  local,
  activation,
  selection,
  form,
  restore,
  onReviewed,
}: {
  local: boolean;
  activation: ProjectScheduleActivation | null;
  selection: ProjectScheduleSelection | null;
  form: ProjectScheduleForm;
  restore: (form: ProjectScheduleForm) => void;
  onReviewed: () => void;
}) {
  const binding = useRef<Binding | null>(null);
  const epoch = useRef(0);
  const live = useRef(false);
  const latest = useRef({ selection, form, restore, onReviewed });
  const [state, setState] = useState({
    ready: false,
    blocked: false,
    message: '',
    review: null as ProjectScheduleReview | null,
    unopened: null as ProjectScheduleActivation | null,
  });
  const scope = selection?.scope ?? null;
  const formKey = JSON.stringify(form);
  useLayoutEffect(() => {
    latest.current = { selection, form, restore, onReviewed };
    if (binding.current?.activation.scope === scope)
      binding.current.current = form;
  });

  const publish = useCallback((entry: Binding, ready = true) => {
    if (!live.current || entry !== binding.current) return;
    setState({
      ready,
      blocked: entry.blocked || entry.busy,
      message: entry.message,
      review: snapshot(entry),
      unopened: null,
    });
  }, []);

  const fail = useCallback(
    (
      entry: Binding | null,
      error: unknown,
      scopeChanged = false,
      unopened: ProjectScheduleActivation | null = null,
    ) => {
      const message =
        error instanceof Error
          ? error.message
          : 'These dates need review. Your original values remain on this phone.';
      if (entry) {
        entry.blocked = true;
        if (!scopeChanged) entry.failed = true;
        entry.message = message;
      }
      if (live.current && (!entry || entry === binding.current))
        setState({
          ready: true,
          blocked: true,
          message,
          review: snapshot(entry),
          unopened,
        });
    },
    [],
  );

  const save = useCallback(
    (entry: Binding): Promise<void> => {
      const form = entry.current;
      const key = JSON.stringify(form);
      entry.pendingWrites++;
      publish(entry);
      const write = entry.serial.then(async () => {
        if (
          entry.blocked ||
          entry.activation.scope !== latest.current.selection?.scope ||
          !latest.current.selection.submit
        )
          throw Error('This planning form needs review before it can change.');
        if (entry.acknowledged === key) return;
        const values = decodeProjectScheduleForm(form);
        await entry.session.save({ form: values });
        const view = entry.session.view;
        if (
          view.conflict ||
          view.status !== 'draft' ||
          view.version !== entry.activation.target.version ||
          !sameProjectScheduleTarget(view.target, entry.activation.target) ||
          !view.values ||
          JSON.stringify(decodeProjectScheduleForm(view.values.form)) !== key
        )
          throw Error(
            view.message ||
              'The unfinished dates were not confirmed. Keep this copy for review.',
          );
        entry.acknowledged = key;
        entry.message = 'Unfinished dates saved on this phone.';
        publish(entry);
      });
      const settled = write.finally(() => {
        entry.pendingWrites--;
        publish(entry);
      });
      entry.serial = settled.catch(() => {});
      return settled;
    },
    [publish],
  );

  useEffect(() => {
    const currentEpoch = ++epoch.current;
    const previous = binding.current;
    live.current = true;
    if (!local || !activation)
      return () => {
        live.current = false;
      };
    if (!scope || scope !== activation.scope) {
      fail(
        previous,
        Error(
          'The item dates or planning access changed. Review saved dates before editing; your current values are retained.',
        ),
        true,
        previous ? null : activation,
      );
      return () => {
        live.current = false;
      };
    }
    if (previous?.activation === activation) {
      // Close/open and Activity effect restoration retain this exact token,
      // including a failed write or an immutable pending submission.
      publish(previous);
      return () => {
        live.current = false;
      };
    }
    let alive = true;
    const initialKey = JSON.stringify(latest.current.form);
    setState({
      ready: false,
      blocked: false,
      message: '',
      review: null,
      unopened: null,
    });
    void openProjectScheduleDraft(activation.target)
      .then((session) => {
        if (!alive || currentEpoch !== epoch.current) return;
        const view = session.view;
        const restored = view.values
          ? decodeProjectScheduleForm(view.values.form)
          : null;
        if (JSON.stringify(latest.current.form) !== initialKey)
          throw Error(
            'The form changed while saved dates were opening. Keep both copies for review.',
          );
        const current = restored ?? latest.current.form;
        const key = JSON.stringify(current);
        const blocked =
          view.conflict ||
          view.status !== 'draft' ||
          view.version !== activation.target.version ||
          !sameProjectScheduleTarget(view.target, activation.target) ||
          !sameProjectScheduleTarget(view.currentTarget, activation.target) ||
          view.currentVersion !== activation.target.version ||
          !latest.current.selection?.submit;
        const entry: Binding = {
          activation,
          session,
          current,
          acknowledged: restored ? key : null,
          restoring: restored ? key : null,
          blocked,
          failed: false,
          busy: false,
          pendingWrites: 0,
          message:
            view.message ||
            (blocked
              ? 'These saved dates need review before editing or submitting.'
              : restored
                ? 'Restored unfinished dates from this phone.'
                : ''),
          serial: Promise.resolve(),
        };
        binding.current = entry;
        if (restored) latest.current.restore(restored);
        publish(entry);
      })
      .catch((error) => {
        if (alive && currentEpoch === epoch.current) fail(null, error);
      });
    return () => {
      alive = false;
      live.current = false;
    };
  }, [local, activation, scope, fail, publish]);

  useEffect(() => {
    const entry = binding.current;
    if (
      !local ||
      !entry ||
      !state.ready ||
      state.blocked ||
      entry.blocked ||
      entry.busy ||
      !selection?.submit
    )
      return;
    if (entry.restoring !== null) {
      if (entry.restoring !== formKey) return;
      entry.restoring = null;
    }
    // Opening a pristine editor is read-only. An earlier in-flight edit,
    // however, must finish before a reversal back to the baseline is saved.
    if (
      entry.pendingWrites === 0 &&
      (entry.acknowledged === formKey ||
        (entry.acknowledged === null &&
          formKey === JSON.stringify(entry.activation.seed)))
    )
      return;
    let written = false;
    const flush = () => {
      if (written || entry.blocked || entry.busy) return;
      written = true;
      void save(entry).catch((error) => fail(entry, error));
    };
    const hide = () => {
      if (document.hidden) flush();
    };
    const timer = window.setTimeout(flush, 200);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timer);
      flush();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [
    formKey,
    local,
    selection?.submit,
    state.ready,
    state.blocked,
    fail,
    save,
  ]);

  const flush = () => {
    const entry = binding.current;
    if (
      !entry ||
      entry.blocked ||
      entry.busy ||
      !state.ready ||
      (entry.pendingWrites === 0 &&
        (entry.acknowledged === JSON.stringify(latest.current.form) ||
          (entry.acknowledged === null &&
            JSON.stringify(latest.current.form) ===
              JSON.stringify(entry.activation.seed))))
    )
      return;
    void save(entry).catch((error) => fail(entry, error));
  };

  const submit = async (): Promise<void> => {
    const entry = binding.current;
    if (
      !local ||
      !entry ||
      !state.ready ||
      entry.blocked ||
      entry.busy ||
      entry.activation.scope !== latest.current.selection?.scope ||
      !latest.current.selection.submit
    )
      throw Error(
        state.message || 'Wait for the saved dates to open before submitting.',
      );
    entry.busy = true;
    publish(entry);
    try {
      await save(entry);
      await entry.session.submit();
      entry.blocked = true;
      entry.message =
        entry.session.view.conflict || entry.session.view.status === 'review'
          ? entry.session.view.message ||
            'These dates are retained for review before another submission.'
          : 'Saved on phone. Pending sync and server approval.';
    } catch (error) {
      fail(entry, error);
      throw error;
    } finally {
      entry.busy = false;
      publish(entry);
    }
  };

  const restart = async (fresh: boolean): Promise<void> => {
    const entry = binding.current;
    if (
      !entry ||
      !canRestartProjectSchedule(
        snapshot(entry),
        latest.current.selection,
        JSON.stringify(latest.current.form),
        fresh,
      )
    )
      throw Error(
        'Review this saved copy and the current item dates before starting another edit.',
      );
    entry.busy = true;
    entry.message = fresh
      ? 'Archiving the unsent copy and opening current saved dates…'
      : 'Opening current saved dates…';
    publish(entry, false);
    try {
      await entry.serial;
      const seed = entry.activation.seed;
      if (fresh) await entry.session.startFresh({ form: seed });
      else await entry.session.startCurrent({ form: seed });
      const view = entry.session.view;
      const key = JSON.stringify(seed);
      if (
        view.conflict ||
        view.status !== 'draft' ||
        view.version !== entry.activation.target.version ||
        view.currentVersion !== entry.activation.target.version ||
        !sameProjectScheduleTarget(view.target, entry.activation.target) ||
        latest.current.selection?.scope !== entry.activation.scope ||
        !latest.current.selection.submit ||
        !view.values ||
        JSON.stringify(decodeProjectScheduleForm(view.values.form)) !== key
      )
        throw Error(
          'The current saved dates were not confirmed. Earlier inputs remain retained for review.',
        );
      entry.current = seed;
      entry.acknowledged = key;
      entry.restoring = key;
      entry.blocked = false;
      entry.message = fresh
        ? 'Archived the unsent copy and started from current saved dates.'
        : 'Started a new unfinished edit from current saved dates.';
      latest.current.restore(seed);
    } catch (error) {
      fail(entry, error);
      throw error;
    } finally {
      entry.busy = false;
      publish(entry);
    }
  };

  const review = async (): Promise<void> => {
    const entry = binding.current;
    const selected = latest.current.selection;
    const unopened = !entry ? state.unopened : null;
    if (
      !live.current ||
      !selected ||
      !(entry
        ? canReviewProjectSchedule(
            snapshot(entry),
            selected,
            JSON.stringify(latest.current.form),
          )
        : canReviewUnopenedProjectSchedule(
            unopened,
            selected,
            JSON.stringify(latest.current.form),
          ))
    )
      throw Error(
        'Keep the visible values for review. Only a durably saved copy can reopen this item.',
      );
    if (entry) {
      entry.busy = true;
      entry.message = 'Reviewing the current saved dates…';
      publish(entry, false);
    } else
      setState((current) => ({
        ...current,
        ready: false,
        unopened: null,
        message: 'Reviewing the current saved dates…',
      }));
    try {
      await new Promise<void>((resolve, reject) => {
        const unhandled = window.dispatchEvent(
          new CustomEvent('business-project-schedule-review', {
            cancelable: true,
            detail: {
              url: window.location.href,
              target: selected.target,
              complete: (ok: boolean, message?: string) =>
                ok
                  ? resolve()
                  : reject(Error(message || 'Review was not confirmed.')),
            },
          }),
        );
        if (unhandled)
          reject(
            Error('Update the Android app to review this saved planning form.'),
          );
      });
      if (
        !live.current ||
        binding.current !== entry ||
        latest.current.selection?.scope !== selected.scope ||
        !(entry
          ? canReviewProjectSchedule(
              { ...snapshot(entry)!, busy: false },
              selected,
              JSON.stringify(latest.current.form),
            )
          : canReviewUnopenedProjectSchedule(
              unopened,
              selected,
              JSON.stringify(latest.current.form),
            ))
      )
        throw Error(
          'The item changed during review. Keep these values and review the current saved dates again.',
        );
      // Only the selected inline editor is replaced. Other project forms and
      // their unacknowledged text remain mounted in the same document.
      latest.current.onReviewed();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Review was not confirmed.';
      if (entry) {
        entry.busy = false;
        entry.message = message;
        publish(entry);
      } else if (live.current)
        setState({
          ready: true,
          blocked: true,
          message,
          review: null,
          unopened,
        });
      throw error;
    }
  };

  const history = async (cursor = '') => {
    const entry = binding.current;
    if (!local || !entry)
      throw Error('Open the saved dates before reviewing earlier copies.');
    return entry.session.history(cursor);
  };

  return {
    ready: !local || state.ready,
    blocked:
      local &&
      (!activation ||
        !selection?.submit ||
        !state.ready ||
        state.blocked ||
        scope !== activation.scope),
    message: local ? state.message : '',
    storedTitle: state.review?.view.target.title,
    flush,
    submit,
    history,
    review,
    canReview:
      local &&
      (canReviewProjectSchedule(state.review, selection, formKey) ||
        canReviewUnopenedProjectSchedule(state.unopened, selection, formKey)),
    canStartCurrent:
      local &&
      canRestartProjectSchedule(state.review, selection, formKey, false),
    canStartFresh:
      local &&
      canRestartProjectSchedule(state.review, selection, formKey, true),
    startCurrent: () => restart(false),
    startFresh: () => restart(true),
  };
}
