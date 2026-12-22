'use client';

import { usesPhoneDraft } from '../phone-draft-mode';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { openOperationDraft } from '../phone-editor';
import {
  operationDraftCodec,
  type OperationCommandAccess,
  type OperationDraftForm,
} from './operation-draft-codecs';
import {
  canReviewCurrentOperation,
  canStartFreshOperation,
  type OperationReviewBinding,
} from './operation-draft-review';

type Session = Awaited<ReturnType<typeof openOperationDraft>>;
type Binding = {
  scope: string;
  version: number;
  session: Session;
  current: OperationDraftForm;
  acknowledged: string | null;
  restoring: string | null;
  blocked: boolean;
  failed: boolean;
  submitting: boolean;
  pendingWrites: number;
  message: string;
  serial: Promise<void>;
};

function reviewSnapshot(entry: Binding | null): OperationReviewBinding | null {
  return entry
    ? {
        scope: entry.scope,
        version: entry.version,
        acknowledged: entry.acknowledged,
        failed: entry.failed,
        submitting: entry.submitting,
        pendingWrites: entry.pendingWrites,
        session: { view: { ...entry.session.view } },
      }
    : null;
}

/** Each fixed operation form retains one native token and source version. */
export function useOperationDraft({
  action,
  access,
  initial,
  form,
  restore,
}: {
  action: string;
  access?: OperationCommandAccess | undefined;
  initial: Record<string, unknown>;
  form: OperationDraftForm;
  restore: (form: OperationDraftForm) => void;
}) {
  const codec = operationDraftCodec(action);
  const noun = codec?.noun ?? 'operation';
  const sourceLabel = codec?.sourceLabel ?? 'record';
  const local = codec !== null && usesPhoneDraft();
  const scope = codec?.scope(access, initial) ?? null;
  const id = access?.sourceId ?? '';
  const version = access?.sourceVersion ?? 0;
  const editable = scope !== null && access?.permissions.submit === true;
  const [originalScope] = useState(scope);
  const currentScope = useRef(scope);
  const seed = useRef(codec?.form(initial) ?? {});
  const binding = useRef<Binding | null>(null);
  const epoch = useRef(0);
  const live = useRef(false);
  const latest = useRef({ form, editable, restore });
  const [state, setState] = useState({
    ready: false,
    blocked: false,
    canStartCurrent: false,
    canStartFresh: false,
    review: null as OperationReviewBinding | null,
    message: '',
  });
  const formKey = JSON.stringify(form);
  useLayoutEffect(() => {
    currentScope.current = scope;
    latest.current = { form, editable, restore };
    if (binding.current?.scope === scope) binding.current.current = form;
  });

  const fail = useCallback(
    (entry: Binding | null, error: unknown, scopeChanged = false) => {
      const message =
        error instanceof Error
          ? error.message
          : `The saved ${noun} needs review. Your values remain on this phone.`;
      if (entry) {
        entry.blocked = true;
        if (!scopeChanged) entry.failed = true;
        entry.message = message;
      }
      if (!live.current || (entry && entry !== binding.current)) return;
      setState({
        ready: true,
        blocked: true,
        canStartCurrent: false,
        canStartFresh: false,
        review: reviewSnapshot(entry),
        message,
      });
    },
    [noun],
  );

  const save = useCallback(
    (entry: Binding): Promise<void> => {
      const form = entry.current;
      const key = JSON.stringify(form);
      entry.pendingWrites++;
      const write = entry.serial.then(async () => {
        if (
          entry.scope !== currentScope.current ||
          entry.blocked ||
          !latest.current.editable
        )
          throw Error(`This ${noun} form needs review before it can change.`);
        if (entry.acknowledged === key) return;
        try {
          await entry.session.save({ form });
          const view = entry.session.view;
          if (
            view.conflict ||
            view.version !== entry.version ||
            view.status !== 'draft'
          )
            throw Error(
              view.message ||
                `This ${noun} form needs review before editing or submitting.`,
            );
          entry.acknowledged = key;
          entry.message = 'Unfinished changes saved on this phone.';
          if (live.current && entry === binding.current && !entry.submitting)
            setState({
              ready: true,
              blocked: false,
              canStartCurrent: false,
              canStartFresh: false,
              review: reviewSnapshot(entry),
              message: entry.message,
            });
        } catch (error) {
          entry.blocked = true;
          throw error;
        }
      });
      const settled = write.finally(() => {
        entry.pendingWrites--;
        if (live.current && entry === binding.current) {
          const review = reviewSnapshot(entry);
          setState((current) => ({
            ...current,
            review,
          }));
        }
      });
      entry.serial = settled.catch(() => {});
      return settled;
    },
    [noun],
  );

  useEffect(() => {
    const currentEpoch = ++epoch.current;
    const initialKey = JSON.stringify(latest.current.form);
    const previous = binding.current;
    live.current = true;
    if (!local || !codec)
      return () => {
        live.current = false;
      };
    if (!scope || scope !== originalScope) {
      fail(
        previous,
        Error(
          !scope
            ? `Current ${sourceLabel} access is required. Reopen this form after refreshing access; your saved values will not be submitted.`
            : `The ${sourceLabel} version or access changed. Reopen this form to review its saved values before editing.`,
        ),
        true,
      );
      return () => {
        live.current = false;
      };
    }
    if (previous?.scope === scope) {
      // Activity restores effects on the same component. Never reacquire a
      // token or replace unacknowledged text after a stale-session failure.
      setState({
        ready: true,
        blocked: previous.blocked || previous.submitting,
        canStartCurrent:
          !previous.failed &&
          !previous.submitting &&
          previous.session.view.canStartCurrent === true &&
          previous.session.view.status === 'done' &&
          previous.session.view.currentVersion === version &&
          latest.current.editable,
        canStartFresh: previous.session.view.canStartFresh === true,
        review: reviewSnapshot(previous),
        message: previous.message,
      });
      return () => {
        live.current = false;
      };
    }
    let alive = true;
    setState({
      ready: false,
      blocked: false,
      canStartCurrent: false,
      canStartFresh: false,
      review: null,
      message: '',
    });
    void openOperationDraft(id, version, codec.action)
      .then((session) => {
        if (!alive || currentEpoch !== epoch.current) return;
        const view = session.view;
        const restored = view.values ? codec.decode(view.values.form) : null;
        if (JSON.stringify(latest.current.form) !== initialKey)
          throw Error(
            'The form changed while saved values were opening. Reopen it to review both copies.',
          );
        const current = restored ?? latest.current.form;
        const key = JSON.stringify(current);
        const blocked =
          view.conflict ||
          view.version !== version ||
          view.status !== 'draft' ||
          !latest.current.editable;
        const message =
          view.message ||
          (blocked
            ? `This saved ${noun} needs review before editing or submitting.`
            : restored
              ? 'Restored unfinished changes from this phone.'
              : '');
        const entry: Binding = {
          scope,
          version,
          session,
          current,
          acknowledged: restored ? key : null,
          restoring: restored ? key : null,
          blocked,
          failed: false,
          submitting: false,
          pendingWrites: 0,
          message,
          serial: Promise.resolve(),
        };
        binding.current = entry;
        if (restored) latest.current.restore(restored);
        setState({
          ready: true,
          blocked,
          canStartCurrent:
            view.canStartCurrent === true &&
            view.status === 'done' &&
            view.currentVersion === version &&
            latest.current.editable,
          canStartFresh: view.canStartFresh === true,
          review: reviewSnapshot(entry),
          message,
        });
      })
      .catch((error) => {
        if (alive && currentEpoch === epoch.current) fail(null, error);
      });
    return () => {
      alive = false;
      live.current = false;
    };
  }, [
    id,
    version,
    scope,
    originalScope,
    codec,
    noun,
    sourceLabel,
    local,
    fail,
  ]);

  useEffect(() => {
    const entry = binding.current;
    if (
      !local ||
      !entry ||
      !state.ready ||
      state.blocked ||
      entry.blocked ||
      entry.submitting ||
      !editable
    )
      return;
    if (entry.restoring !== null) {
      if (entry.restoring !== formKey) return;
      entry.restoring = null;
    }
    // Opening a pristine form is a read. Only changed raw values are autosaved.
    if (
      entry.acknowledged === formKey ||
      (entry.acknowledged === null && formKey === JSON.stringify(seed.current))
    )
      return;
    let written = false;
    const flush = () => {
      if (written || entry.blocked || entry.submitting) return;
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
  }, [formKey, local, editable, state.ready, state.blocked, fail, save]);

  const submit = async (): Promise<string> => {
    const entry = binding.current;
    if (
      !local ||
      !entry ||
      entry.blocked ||
      entry.submitting ||
      !editable ||
      !state.ready
    )
      return (
        state.message || `Wait for the saved ${noun} to open before submitting.`
      );
    entry.submitting = true;
    try {
      await save(entry);
      await entry.session.submit();
      entry.blocked = true;
      const view = entry.session.view;
      entry.message =
        view.conflict || view.status === 'review'
          ? view.message ||
            `This ${noun} is retained for review before another submission.`
          : 'Saved on phone. Pending sync and server approval.';
      if (live.current && entry === binding.current)
        setState({
          ready: true,
          blocked: true,
          canStartCurrent: false,
          canStartFresh: false,
          review: reviewSnapshot(entry),
          message: entry.message,
        });
      return entry.message;
    } catch (error) {
      fail(entry, error);
      return error instanceof Error
        ? error.message
        : `Save was not confirmed. Review this ${noun} before trying again.`;
    }
  };

  const startCurrent = async (): Promise<void> => {
    const entry = binding.current;
    if (
      !local ||
      !entry ||
      !editable ||
      entry.failed ||
      entry.submitting ||
      originalScope !== scope ||
      entry.scope !== scope ||
      entry.version !== version ||
      entry.session.view.canStartCurrent !== true ||
      entry.session.view.status !== 'done' ||
      entry.session.view.currentVersion !== version
    )
      throw Error(
        `Only a confirmed update can start again from the current ${sourceLabel}.`,
      );
    entry.submitting = true;
    setState({
      ready: false,
      blocked: true,
      canStartCurrent: false,
      canStartFresh: false,
      review: reviewSnapshot(entry),
      message: `Starting from the current ${sourceLabel}…`,
    });
    try {
      await entry.serial;
      await entry.session.startCurrent({ form: seed.current });
      const view = entry.session.view;
      if (view.conflict || view.status !== 'draft' || view.version !== version)
        throw Error(
          view.message ||
            `The current ${sourceLabel} was not confirmed. Reopen it for review.`,
        );
      const key = JSON.stringify(seed.current);
      entry.current = seed.current;
      entry.acknowledged = key;
      entry.restoring = key;
      entry.submitting = false;
      entry.blocked = false;
      entry.message = `Started a new unfinished update from the current ${sourceLabel}.`;
      latest.current.restore(seed.current);
      if (live.current)
        setState({
          ready: true,
          blocked: false,
          canStartCurrent: false,
          canStartFresh: false,
          review: reviewSnapshot(entry),
          message: entry.message,
        });
    } catch (error) {
      entry.submitting = false;
      fail(entry, error);
      throw error;
    }
  };

  const reviewContext = {
    local,
    editable,
    scope,
    originalScope,
    version,
    formKey,
    binding: state.review,
  };

  const reviewCurrent = async (): Promise<void> => {
    const entry = binding.current;
    if (
      !live.current ||
      !entry ||
      !canReviewCurrentOperation({
        ...reviewContext,
        scope: currentScope.current,
        formKey: JSON.stringify(latest.current.form),
        binding: entry,
      })
    )
      throw Error(
        'Keep the visible values for review. Only a durably saved copy can reopen the current form.',
      );
    entry.submitting = true;
    setState({
      ready: false,
      blocked: true,
      canStartCurrent: false,
      canStartFresh: false,
      review: reviewSnapshot(entry),
      message: 'Reopening the current form for review…',
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const unhandled = window.dispatchEvent(
          new CustomEvent('business-operation-review', {
            cancelable: true,
            detail: {
              url: window.location.href,
              action: codec?.action,
              id,
              version,
              complete: (ok: boolean, message?: string) =>
                ok
                  ? resolve()
                  : reject(Error(message || 'Review was not confirmed.')),
            },
          }),
        );
        if (unhandled)
          reject(
            Error(
              'Update the Android app to reopen this saved form for review.',
            ),
          );
      });
      // The runtime replaces only this reviewed Activity after a native read.
      // Other mounted forms and their unacknowledged text remain untouched.
    } catch (error) {
      entry.submitting = false;
      entry.message =
        error instanceof Error ? error.message : 'Review was not confirmed.';
      if (live.current && entry === binding.current)
        setState({
          ready: true,
          blocked: true,
          canStartCurrent: false,
          canStartFresh: false,
          review: reviewSnapshot(entry),
          message: entry.message,
        });
      throw error;
    }
  };

  const startFresh = async (): Promise<void> => {
    const entry = binding.current;
    if (
      !entry ||
      !canStartFreshOperation({
        ...reviewContext,
        scope: currentScope.current,
        formKey: JSON.stringify(latest.current.form),
        binding: entry,
      })
    )
      throw Error(
        'Reopen the current form and review its unsent saved copy before starting fresh.',
      );
    entry.submitting = true;
    setState({
      ready: false,
      blocked: true,
      canStartCurrent: false,
      canStartFresh: false,
      review: reviewSnapshot(entry),
      message: 'Archiving the unsent copy and starting from current values…',
    });
    try {
      await entry.serial;
      await entry.session.startFresh({ form: seed.current });
      const view = entry.session.view;
      if (
        view.conflict ||
        view.status !== 'draft' ||
        view.version !== version ||
        view.currentVersion !== version ||
        currentScope.current !== entry.scope ||
        !latest.current.editable
      )
        throw Error(
          view.message ||
            `The current ${sourceLabel} was not confirmed. Earlier inputs remain retained for review.`,
        );
      const key = JSON.stringify(seed.current);
      entry.current = seed.current;
      entry.acknowledged = key;
      entry.restoring = key;
      entry.submitting = false;
      entry.blocked = false;
      entry.message = `Archived the unsent copy and started from the current ${sourceLabel}.`;
      latest.current.restore(seed.current);
      if (live.current && entry === binding.current)
        setState({
          ready: true,
          blocked: false,
          canStartCurrent: false,
          canStartFresh: false,
          review: reviewSnapshot(entry),
          message: entry.message,
        });
    } catch (error) {
      entry.submitting = false;
      fail(entry, error);
      throw error;
    }
  };

  const history = async (cursor = '') => {
    const entry = binding.current;
    if (!local || !entry)
      throw Error(`Open the saved ${noun} before reviewing earlier copies.`);
    return entry.session.history(cursor);
  };

  return {
    codec,
    local,
    ready: !local || state.ready,
    blocked: local && (state.blocked || !editable || scope !== originalScope),
    message: local ? state.message : '',
    submit,
    canStartCurrent:
      local && editable && scope === originalScope && state.canStartCurrent,
    startCurrent,
    canReviewCurrent: canReviewCurrentOperation(reviewContext),
    reviewCurrent,
    canStartFresh: state.canStartFresh && canStartFreshOperation(reviewContext),
    startFresh,
    history,
  };
}
