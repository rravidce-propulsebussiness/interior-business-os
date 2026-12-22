'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  hasPhone,
  phoneOffline,
  openQuotationDraft,
  type QuotationDraftSection,
} from '../phone-editor';

type Input = Record<string, unknown>;
type Session = Awaited<ReturnType<typeof openQuotationDraft>>;
type Snapshot = { form: Input; conditions?: Input | undefined };
type Binding = {
  scope: string;
  version: number;
  message: string;
  session: Session;
  current: Snapshot;
  acknowledgedForm: string;
  acknowledgedPayload: string | null;
  restoring: string | null;
  blocked: boolean;
  submitting: boolean;
  serial: Promise<void>;
};

/** Each mounted section owns its native token. Values never move to another
 * revision version or a different submission path without explicit review. */
export function useQuotationDraft<Form extends Input>({
  id,
  version,
  section,
  enabled = true,
  editable,
  form,
  conditions,
  decode,
  restore,
}: {
  id: string;
  version: number;
  section: QuotationDraftSection;
  enabled?: boolean;
  editable: boolean;
  form: Form;
  conditions?: Input | undefined;
  decode: (value: unknown) => Form;
  restore: (value: Form) => void;
}) {
  const local = enabled && hasPhone() && phoneOffline();
  const scope = id + ':' + version + ':' + section;
  const originalScope = useRef(scope);
  const currentScope = useRef(scope);
  const [state, setState] = useState({
    ready: true,
    blocked: false,
    canStartCurrent: false,
    message: '',
  });
  const initial = useRef<Snapshot>({ form, conditions });
  const epoch = useRef(0);
  const live = useRef(false);
  const binding = useRef<Binding | null>(null);
  const latest = useRef({ form, conditions, decode, restore, editable });
  const formKey = JSON.stringify(form);
  useLayoutEffect(() => {
    currentScope.current = scope;
    latest.current = { form, conditions, decode, restore, editable };
    if (binding.current?.scope === scope)
      binding.current.current = { form, conditions };
  });

  const fail = useCallback((entry: Binding | null, error: unknown) => {
    const message =
      error instanceof Error
        ? error.message
        : 'The saved form needs review. Your values remain on this phone.';
    if (entry) {
      entry.blocked = true;
      entry.message = message;
    }
    if (!live.current || (entry && entry !== binding.current)) return;
    setState({ ready: true, blocked: true, canStartCurrent: false, message });
  }, []);
  const save = useCallback((entry: Binding): Promise<void> => {
    const snapshot = entry.current;
    const values: Input = {
      form: snapshot.form,
      ...(snapshot.conditions ? { conditions: snapshot.conditions } : {}),
    };
    const payloadKey = JSON.stringify(values);
    const savedFormKey = JSON.stringify(snapshot.form);
    const write = entry.serial.then(async () => {
      if (
        entry.scope !== currentScope.current ||
        entry.blocked ||
        !latest.current.editable
      )
        throw Error('This saved form needs review before it can change.');
      if (entry.acknowledgedPayload === payloadKey) return;
      try {
        await entry.session.save(values);
        const view = entry.session.view;
        if (
          view.conflict ||
          view.version !== entry.version ||
          view.status !== 'draft'
        )
          throw Error(
            view.message ||
              'This saved section needs review before editing or submitting.',
          );
        entry.message = 'Unfinished changes saved on this phone.';
        entry.acknowledgedForm = savedFormKey;
        entry.acknowledgedPayload = payloadKey;
        if (live.current && entry === binding.current && !entry.submitting)
          setState({
            ready: true,
            blocked: false,
            canStartCurrent: false,
            message: entry.message,
          });
      } catch (error) {
        entry.blocked = true;
        throw error;
      }
    });
    entry.serial = write.catch(() => {});
    return write;
  }, []);

  useEffect(() => {
    const currentEpoch = ++epoch.current;
    const initialKey = JSON.stringify(latest.current.form);
    const previous = binding.current;
    live.current = true;
    if (!local)
      return () => {
        live.current = false;
      };
    if (scope !== originalScope.current) {
      fail(
        previous,
        Error(
          'The quotation version changed. Reopen this section to review its saved values before editing.',
        ),
      );
      return () => {
        live.current = false;
      };
    }
    if (previous?.scope === scope) {
      // Activity remounts effects, not form state. Keep the pinned token,
      // including any stale-token failure and unacknowledged local text.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Reflect the retained session after an Activity was hidden.
      setState({
        ready: true,
        blocked: previous.blocked || previous.submitting,
        canStartCurrent:
          previous.session.view.status === 'done' &&
          previous.session.view.currentVersion === version &&
          latest.current.editable,
        message: previous.message,
      });
      return () => {
        live.current = false;
      };
    }
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Suspend editing while the native section and pinned token are read.
    setState({
      ready: false,
      blocked: false,
      canStartCurrent: false,
      message: '',
    });
    void openQuotationDraft(id, version, section)
      .then((session) => {
        if (!alive || currentEpoch !== epoch.current) return;
        const view = session.view;
        const stored = view.values;
        const restored = stored ? latest.current.decode(stored.form) : null;
        if (JSON.stringify(latest.current.form) !== initialKey)
          throw Error(
            'The form changed while saved values were opening. Reopen it to review both copies.',
          );
        const acknowledgedForm = JSON.stringify(
          restored ?? latest.current.form,
        );
        const blocked =
          view.conflict ||
          view.version !== version ||
          view.status !== 'draft' ||
          !latest.current.editable;
        const message =
          view.message ||
          (blocked
            ? 'This saved section needs review before editing or submitting.'
            : restored
              ? 'Restored unfinished changes from this phone.'
              : '');
        const entry: Binding = {
          scope,
          version,
          message,
          session,
          current: {
            form: restored ?? latest.current.form,
            conditions: latest.current.conditions,
          },
          acknowledgedForm,
          acknowledgedPayload: stored ? JSON.stringify(stored) : null,
          restoring: restored ? acknowledgedForm : null,
          blocked,
          submitting: false,
          serial: Promise.resolve(),
        };
        binding.current = entry;
        if (restored) latest.current.restore(restored);
        setState({
          ready: true,
          blocked,
          canStartCurrent:
            view.status === 'done' &&
            view.currentVersion === version &&
            latest.current.editable,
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
  }, [id, version, section, local, scope, fail]);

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
    if (entry.acknowledgedForm === formKey) return;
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

  const persist = (): Promise<void> | null => {
    if (!local) return null;
    const entry = binding.current;
    if (!entry || entry.blocked || !editable || !state.ready)
      return Promise.reject(
        Error(
          state.message || 'Wait for the saved form to open before continuing.',
        ),
      );
    return save(entry).catch((error) => {
      fail(entry, error);
      throw error;
    });
  };
  const submit = (): Promise<string> | null => {
    if (!local) return null;
    const entry = binding.current;
    if (!entry || entry.blocked || !editable || !state.ready)
      return Promise.resolve(
        state.message || 'Wait for the saved form to open before submitting.',
      );
    entry.submitting = true;
    return save(entry)
      .then(() => entry.session.submit())
      .then(() => {
        entry.blocked = true;
        const view = entry.session.view;
        const message =
          view.conflict || view.status === 'review'
            ? view.message ||
              'This section is retained for review before another submission.'
            : 'Saved on phone. Pending sync and server approval.';
        entry.message = message;
        if (live.current && entry === binding.current)
          setState({
            ready: true,
            blocked: true,
            canStartCurrent: false,
            message,
          });
        return message;
      })
      .catch((error) => {
        fail(entry, error);
        return error instanceof Error
          ? error.message
          : 'Save was not confirmed. Review this section before trying again.';
      });
  };
  const startCurrent = async (): Promise<void> => {
    const entry = binding.current;
    if (
      !local ||
      !entry ||
      !editable ||
      originalScope.current !== scope ||
      entry.scope !== scope ||
      entry.version !== version ||
      entry.submitting ||
      entry.session.view.status !== 'done' ||
      entry.session.view.currentVersion !== version
    )
      throw Error(
        'Only a confirmed section can start again from the current quotation.',
      );
    const snapshot = initial.current;
    const values: Input = {
      form: snapshot.form,
      ...(snapshot.conditions ? { conditions: snapshot.conditions } : {}),
    };
    entry.submitting = true;
    setState({
      ready: false,
      blocked: true,
      canStartCurrent: false,
      message: 'Starting from the current quotation…',
    });
    try {
      await entry.serial;
      await entry.session.startCurrent(values);
      const view = entry.session.view;
      if (view.conflict || view.status !== 'draft' || view.version !== version)
        throw Error(
          view.message ||
            'The current section was not confirmed. Reopen it for review.',
        );
      const key = JSON.stringify(snapshot.form);
      entry.current = snapshot;
      entry.acknowledgedForm = key;
      entry.acknowledgedPayload = JSON.stringify(values);
      entry.restoring = key;
      entry.submitting = false;
      entry.blocked = false;
      entry.message =
        'Started a new unfinished section from the current quotation.';
      latest.current.restore(snapshot.form as Form);
      if (live.current)
        setState({
          ready: true,
          blocked: false,
          canStartCurrent: false,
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
      throw Error('Open the saved section before reviewing earlier copies.');
    return entry.session.history(cursor);
  };
  return {
    local,
    ready: !local || state.ready,
    blocked: local && state.blocked,
    message: local ? state.message : '',
    persist,
    submit,
    canStartCurrent: local && state.canStartCurrent,
    startCurrent,
    hasHistory: local && ['terms', 'payments'].includes(section),
    history,
  };
}
