'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  openProjectGateDraft,
  type ProjectGateDraftSession,
} from '../phone-editor';
import type { ProjectGateForm } from './project-gate-types';
import {
  canReviewProjectGate,
  canReviewUnopenedProjectGate,
  canStartAnotherProjectGate,
  decodeProjectGateForm,
  newProjectGateForm,
  validateProjectGateSubmission,
  type ProjectGateActivation,
  type ProjectGateReview,
  type ProjectGateSelection,
} from './project-gate-draft-model';

type Binding = {
  activation: ProjectGateActivation;
  session: ProjectGateDraftSession;
  current: ProjectGateForm;
  acknowledged: string | null;
  restoring: string | null;
  blocked: boolean;
  failed: boolean;
  busy: boolean;
  pendingWrites: number;
  message: string;
  serial: Promise<void>;
};
function snapshot(entry: Binding | null): ProjectGateReview | null {
  return entry
    ? {
        scope: entry.activation.scope,
        projectId: entry.activation.projectId,
        organizationId: entry.activation.organizationId,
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

/** One explicit drawer open pins the native session, including across close,
 * navigation and Activity restoration. Only reviewed replacement may reread. */
export function useProjectGateDraft({
  local,
  activation,
  selection,
  form,
  restore,
  onReviewed,
}: {
  local: boolean;
  activation: ProjectGateActivation | null;
  selection: ProjectGateSelection | null;
  form: ProjectGateForm;
  restore: (form: ProjectGateForm) => void;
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
    review: null as ProjectGateReview | null,
    unopened: null as ProjectGateActivation | null,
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
      unopened: ProjectGateActivation | null = null,
    ) => {
      const message =
        error instanceof Error
          ? error.message
          : 'This entry remains on this phone for review.';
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
          throw Error(
            'Review this entry and its current access before changing it.',
          );
        if (entry.acknowledged === key) return;
        await entry.session.save({ form: decodeProjectGateForm(form) });
        const view = entry.session.view;
        if (
          view.projectId !== entry.activation.projectId ||
          view.conflict ||
          view.status !== 'draft' ||
          !view.values ||
          JSON.stringify(decodeProjectGateForm(view.values.form)) !== key
        )
          throw Error(
            view.message ||
              'The unfinished entry was not confirmed. Keep its visible values for review.',
          );
        entry.acknowledged = key;
        entry.message = 'Unfinished entry saved on this phone.';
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
          'Gate entry access changed. Review the saved entry before editing; your visible values are retained.',
        ),
        true,
        previous ? null : activation,
      );
      return () => {
        live.current = false;
      };
    }
    if (previous?.activation === activation) {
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
    void openProjectGateDraft(activation.projectId)
      .then((session) => {
        if (!alive || currentEpoch !== epoch.current) return;
        const view = session.view;
        if (view.projectId !== activation.projectId)
          throw Error(
            'The saved entry belongs to a different project. Reopen the current project.',
          );
        const restored = view.values
          ? decodeProjectGateForm(view.values.form)
          : null;
        if (JSON.stringify(latest.current.form) !== initialKey)
          throw Error(
            'The form changed while its saved copy was opening. Keep both copies for review.',
          );
        const current = restored ?? latest.current.form;
        const key = JSON.stringify(current);
        const blocked =
          view.conflict ||
          view.status !== 'draft' ||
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
              ? 'This saved entry needs review before another submission.'
              : restored
                ? 'Restored the unfinished entry from this phone.'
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
    if (
      entry.acknowledged === formKey ||
      (entry.acknowledged === null &&
        formKey === JSON.stringify(entry.activation.seed))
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
      entry.acknowledged === JSON.stringify(latest.current.form) ||
      (entry.acknowledged === null &&
        JSON.stringify(latest.current.form) ===
          JSON.stringify(entry.activation.seed))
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
        state.message || 'Wait for the saved entry to open before submitting.',
      );
    validateProjectGateSubmission(latest.current.form);
    entry.busy = true;
    publish(entry);
    try {
      await save(entry);
      await entry.session.submit();
      entry.blocked = true;
      entry.message =
        entry.session.view.conflict || entry.session.view.status === 'review'
          ? entry.session.view.message ||
            'The entry is retained for review before another submission.'
          : 'Saved on phone. Pending sync and server confirmation.';
    } catch (error) {
      fail(entry, error);
      throw error;
    } finally {
      entry.busy = false;
      publish(entry);
    }
  };
  const startAnother = async (): Promise<void> => {
    const entry = binding.current;
    if (
      !entry ||
      !canStartAnotherProjectGate(
        snapshot(entry),
        latest.current.selection,
        JSON.stringify(latest.current.form),
      )
    )
      throw Error('Review the confirmed entry before starting another one.');
    entry.busy = true;
    entry.message = 'Archiving the confirmed entry…';
    publish(entry, false);
    try {
      await entry.serial;
      await entry.session.startAnother();
      const seed = newProjectGateForm();
      const key = JSON.stringify(seed);
      const view = entry.session.view;
      if (
        view.projectId !== entry.activation.projectId ||
        view.conflict ||
        view.status !== 'draft' ||
        latest.current.selection?.scope !== entry.activation.scope ||
        !latest.current.selection.submit ||
        !view.values ||
        JSON.stringify(decodeProjectGateForm(view.values.form)) !== key
      )
        throw Error(
          'The new entry was not confirmed. The original values remain retained.',
        );
      entry.current = seed;
      entry.acknowledged = key;
      entry.restoring = key;
      entry.blocked = false;
      entry.message =
        'The confirmed entry is archived. A new unfinished entry is open.';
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
        ? canReviewProjectGate(
            snapshot(entry),
            selected,
            JSON.stringify(latest.current.form),
          )
        : canReviewUnopenedProjectGate(
            unopened,
            selected,
            JSON.stringify(latest.current.form),
          ))
    )
      throw Error(
        'Keep the visible values for review. Only a durably saved or pristine copy can reopen this entry.',
      );
    if (entry) {
      entry.busy = true;
      entry.message = 'Reviewing the saved entry…';
      publish(entry, false);
    } else
      setState((current) => ({
        ...current,
        ready: false,
        unopened: null,
        message: 'Reviewing the saved entry…',
      }));
    try {
      await new Promise<void>((resolve, reject) => {
        const unhandled = window.dispatchEvent(
          new CustomEvent('business-project-gate-review', {
            cancelable: true,
            detail: {
              url: window.location.href,
              projectId: selected.projectId,
              organizationId: selected.organizationId,
              scope: selected.scope,
              complete: (ok: boolean, message?: string) =>
                ok
                  ? resolve()
                  : reject(Error(message || 'Review was not confirmed.')),
            },
          }),
        );
        if (unhandled)
          reject(
            Error('Update the Android app to review this saved gate entry.'),
          );
      });
      if (
        !live.current ||
        binding.current !== entry ||
        latest.current.selection?.scope !== selected.scope ||
        !(entry
          ? canReviewProjectGate(
              { ...snapshot(entry)!, busy: false },
              selected,
              JSON.stringify(latest.current.form),
            )
          : canReviewUnopenedProjectGate(
              unopened,
              selected,
              JSON.stringify(latest.current.form),
            ))
      )
        throw Error(
          'Gate entry access changed during review. Keep these values and review the current form again.',
        );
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
      throw Error('Open the saved entry before reviewing earlier copies.');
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
    flush,
    submit,
    history,
    review,
    startAnother,
    canReview:
      local &&
      (canReviewProjectGate(state.review, selection, formKey) ||
        canReviewUnopenedProjectGate(state.unopened, selection, formKey)),
    canStartAnother:
      local && canStartAnotherProjectGate(state.review, selection, formKey),
  };
}
