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
  canWriteNextProjectGate,
  decodeProjectGateForm,
  newProjectGateForm,
  retainProjectGateSubmitHold,
  validateProjectGateSubmission,
  type ProjectGateActivation,
  type ProjectGateReview,
  type ProjectGateSelection,
} from './project-gate-draft-model';

type Binding = {
  draftId: string | null;
  activation: ProjectGateActivation;
  session: ProjectGateDraftSession;
  current: ProjectGateForm;
  acknowledged: string | null;
  restoring: string | null;
  blocked: boolean;
  failed: boolean;
  busy: boolean;
  submitAllowed: boolean;
  nextUnconfirmed: boolean;
  pendingWrites: number;
  message: string;
  serial: Promise<void>;
};
function snapshot(entry: Binding | null): ProjectGateReview | null {
  return entry
    ? {
        draftId: entry.draftId,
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
        view: {
          ...entry.session.view,
          canSubmit: entry.submitAllowed && entry.session.view.canSubmit,
        },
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
    nextUnconfirmed: false,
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
      nextUnconfirmed: entry.nextUnconfirmed,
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
          nextUnconfirmed: entry?.nextUnconfirmed ?? false,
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
          entry.session.view.draftId !== entry.draftId ||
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
          !view.canSaveDraft ||
          view.status !== 'draft' ||
          !view.draftId ||
          (entry.draftId !== null && view.draftId !== entry.draftId) ||
          !view.values ||
          JSON.stringify(decodeProjectGateForm(view.values.form)) !== key
        )
          throw Error(
            view.message ||
              'The unfinished entry was not confirmed. Keep its visible values for review.',
          );
        entry.acknowledged = key;
        entry.draftId = view.draftId;
        // A raw-save acknowledgement may revoke submit admission, but it must
        // not silently renew a hold after another entry receives its receipt.
        entry.submitAllowed = retainProjectGateSubmitHold(
          entry.submitAllowed,
          view.canSubmit,
        );
        entry.message = view.message || 'Unfinished entry saved on this phone.';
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
      nextUnconfirmed: false,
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
          !view.canSaveDraft ||
          !latest.current.selection?.submit;
        const entry: Binding = {
          draftId: view.draftId,
          activation,
          session,
          current,
          acknowledged: restored ? key : null,
          restoring: restored ? key : null,
          blocked,
          failed: false,
          busy: false,
          submitAllowed: view.canSubmit,
          nextUnconfirmed: false,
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
    // A queued write may replace the acknowledged value. Reversing an edit
    // must queue the latest form behind that write, even when it matches the
    // previous acknowledgment (or the original blank form).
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
      !entry.submitAllowed ||
      !entry.session.view.canSubmit ||
      entry.session.view.draftId !== entry.draftId ||
      entry.activation.scope !== latest.current.selection?.scope ||
      !latest.current.selection.submit
    )
      throw Error(
        state.message || 'Wait for the saved entry to open before submitting.',
      );
    validateProjectGateSubmission(latest.current.form);
    entry.busy = true;
    publish(entry);
    let attempted = false;
    try {
      try {
        await save(entry);
      } catch (error) {
        fail(entry, error);
        throw error;
      }
      if (!entry.submitAllowed || !entry.session.view.canSubmit)
        throw Error(
          'The unfinished entry is saved. Review current delivery admission before submitting.',
        );
      attempted = true;
      await entry.session.submit();
      entry.blocked = true;
      entry.message =
        entry.session.view.conflict || entry.session.view.status === 'review'
          ? entry.session.view.message ||
            'The entry is retained for review before another submission.'
          : 'Saved on phone. Pending sync and server confirmation.';
    } catch (error) {
      // Before invoking Submit, a confirmed raw save may discover another
      // delivery hold. That narrows Submit only. Once a submission was actually
      // attempted, its ambiguous result holds this immutable copy for review.
      entry.blocked =
        entry.failed ||
        attempted ||
        entry.session.view.conflict ||
        !entry.session.view.canSaveDraft;
      entry.submitAllowed = false;
      entry.message =
        error instanceof Error
          ? error.message
          : 'Delivery needs review. The saved entry remains on this phone.';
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
    const originalId = entry.draftId;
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
        !view.canSaveDraft ||
        !view.draftId ||
        view.draftId === originalId ||
        latest.current.selection?.scope !== entry.activation.scope ||
        !latest.current.selection.submit ||
        !view.values ||
        JSON.stringify(decodeProjectGateForm(view.values.form)) !== key
      )
        throw Error(
          'The new entry was not confirmed. The original values remain retained.',
        );
      entry.current = seed;
      entry.draftId = view.draftId;
      entry.submitAllowed = view.canSubmit;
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
  const writeNext = async (): Promise<void> => {
    const entry = binding.current;
    if (
      !entry ||
      !canWriteNextProjectGate(
        snapshot(entry),
        latest.current.selection,
        JSON.stringify(latest.current.form),
      )
    )
      throw Error('Keep this entry open until its saved copy is confirmed.');
    const originalId = entry.draftId;
    entry.busy = true;
    entry.nextUnconfirmed = true;
    entry.message = 'Opening the next unfinished entry…';
    publish(entry, false);
    try {
      await entry.serial;
      await entry.session.writeNext();
      const seed = newProjectGateForm();
      const key = JSON.stringify(seed);
      const view = entry.session.view;
      if (
        view.projectId !== entry.activation.projectId ||
        !view.draftId ||
        view.draftId === originalId ||
        view.status !== 'draft' ||
        view.conflict ||
        !view.canSaveDraft ||
        latest.current.selection?.scope !== entry.activation.scope ||
        !latest.current.selection.submit ||
        !view.values ||
        JSON.stringify(decodeProjectGateForm(view.values.form)) !== key
      )
        throw Error(
          'The next entry changed before it could open. Keep the original text and review the saved entry.',
        );
      entry.draftId = view.draftId;
      entry.current = seed;
      entry.acknowledged = key;
      entry.restoring = key;
      entry.submitAllowed = view.canSubmit;
      entry.blocked = false;
      entry.nextUnconfirmed = false;
      entry.message =
        view.message ||
        'Earlier entries keep their saved delivery status. A new unfinished entry is open.';
      latest.current.restore(seed);
    } catch (error) {
      // No raw write was attempted here. An explicit retry uses the helper's
      // original request UUID/token; the immutable previous entry stays visible.
      entry.message =
        error instanceof Error
          ? error.message
          : 'Opening the next entry is unconfirmed. Check it again before writing.';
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
          nextUnconfirmed: false,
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
    writeNext,
    nextUnconfirmed: state.nextUnconfirmed,
    canSubmit:
      local &&
      state.ready &&
      !state.blocked &&
      selection?.submit === true &&
      scope === activation?.scope &&
      state.review?.view.canSubmit === true,
    canReview:
      local &&
      (canReviewProjectGate(state.review, selection, formKey) ||
        canReviewUnopenedProjectGate(state.unopened, selection, formKey)),
    canStartAnother:
      local && canStartAnotherProjectGate(state.review, selection, formKey),
    canWriteNext:
      local && canWriteNextProjectGate(state.review, selection, formKey),
  };
}
