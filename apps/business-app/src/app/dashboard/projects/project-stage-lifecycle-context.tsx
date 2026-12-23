'use client';

import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usesPhoneDraft } from '../phone-draft-mode';
import { requestProjectStageLifecycleReview } from './project-stage-lifecycle-review';
import {
  canEditProjectStageLifecycle,
  canSubmitProjectStageLifecycle,
  projectStageLifecycleIndex,
  projectStageLifecycleLabels,
  selectProjectStageLifecycle,
  sameProjectStageLifecycleTarget,
  type ProjectStageLifecycleSelection,
  type ProjectStageLifecycleView,
} from './project-stage-lifecycle-model';
import {
  openProjectStageLifecycleSession,
  type ProjectStageLifecycleHistory,
  type ProjectStageLifecycleSession,
} from './project-stage-lifecycle-session';
import type {
  ProjectStageLifecycleAccess,
  ProjectStageLifecycleAction,
  ProjectStageLifecycleForm,
  ProjectStageLifecycleSource,
} from './project-stage-lifecycle-types';

type Active = {
  selection: ProjectStageLifecycleSelection;
  session: ProjectStageLifecycleSession | null;
  view: ProjectStageLifecycleView | null;
  form: ProjectStageLifecycleForm;
  busy: boolean;
  failed: boolean;
  message: string;
  copies: ProjectStageLifecycleHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Context = {
  active: Active | null;
  current: (
    projectId: string,
    stageId: string,
  ) => ProjectStageLifecycleSelection | null;
  reason: (
    projectId: string,
    stageId: string,
    action: ProjectStageLifecycleAction,
  ) => string;
  open: (
    projectId: string,
    stageId: string,
    action?: ProjectStageLifecycleAction,
  ) => Promise<void>;
  choose: (action: ProjectStageLifecycleForm['action']) => Promise<void>;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  restart: (fresh: boolean) => Promise<void>;
  history: (cursor?: string) => Promise<void>;
  checkReceipt: () => Promise<void>;
  close: () => void;
};
const LifecycleContext = createContext<Context | null>(null);
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved stage command needs review. Its original copy remains on this phone.';

/** Sibling Start/Pause/QC buttons share one retained source. No bridge reads or
 * saves occur until the user opens a stage command or its saved review.
 */
export function ProjectStageLifecycleProvider({
  projectId,
  organizationId,
  access,
  sources,
  children,
}: {
  projectId: string;
  organizationId: string;
  access?: ProjectStageLifecycleAccess | undefined;
  sources?: readonly ProjectStageLifecycleSource[] | undefined;
  children?: ReactNode;
}) {
  const index = useMemo(
    () =>
      projectStageLifecycleIndex({
        projectId,
        organizationId,
        access,
        sources,
      }),
    [projectId, organizationId, access, sources],
  );
  const latest = useRef(index);
  const currentEntry = useRef<Active | null>(null);
  const alive = useRef(false);
  const [active, setActive] = useState<Active | null>(null);
  useLayoutEffect(() => {
    latest.current = index;
  }, [index]);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const publish = (entry: Active) => {
    if (alive.current && currentEntry.current === entry)
      setActive({ ...entry });
  };
  const current = (id: string, stageId: string) =>
    selectProjectStageLifecycle(latest.current, id, stageId);
  const reason = (
    id: string,
    stageId: string,
    action: ProjectStageLifecycleAction,
  ) => {
    const selection = selectProjectStageLifecycle(index, id, stageId);
    if (!selection)
      return (
        index.message ||
        'This exact stage is unavailable in the current saved project.'
      );
    if (!selection.submit || !selection.actions.includes(action))
      return (
        selection.blockers.join(' ') ||
        'Current stage access does not allow this action. Sync and review the current project.'
      );
    return '';
  };
  const load = async (
    id: string,
    stageId: string,
    action?: ProjectStageLifecycleAction,
  ) => {
    if (!usesPhoneDraft())
      throw Error(
        'Open the phone workspace to review a retained stage command.',
      );
    if (currentEntry.current?.busy)
      throw Error(
        'Wait for the current stage command to finish saving or opening.',
      );
    const selection = current(id, stageId);
    if (!selection)
      throw Error(
        latest.current.message ||
          'Sync this exact project before reviewing stage commands.',
      );
    if (action && (!selection.submit || !selection.actions.includes(action)))
      throw Error(
        'This action is not allowed by the current saved stage. Sync and review its current access.',
      );
    const entry: Active = {
      selection,
      session: null,
      view: null,
      form: { action: '' },
      busy: true,
      failed: false,
      message: 'Opening the saved stage command…',
      copies: [],
      historyLoaded: false,
      next: null,
    };
    currentEntry.current = entry;
    publish(entry);
    try {
      const session = await openProjectStageLifecycleSession(
        id,
        selection.target,
      );
      entry.session = session;
      entry.view = session.view;
      entry.form = session.view.values ?? { action: '' };
      if (current(id, stageId)?.scope !== selection.scope)
        throw Error(
          'The stage or its access changed while opening. Review the retained copy against the current project.',
        );
      // The explicit stage-button click may seed an empty raw draft. It never
      // replaces an existing action, and it never queues a command.
      if (
        action &&
        session.view.values === null &&
        canEditProjectStageLifecycle(session.view, selection)
      ) {
        entry.form = { action };
        await session.save(entry.form);
        entry.view = session.view;
      }
      entry.message =
        entry.view.message ||
        (entry.view.status === 'draft'
          ? entry.view.values?.action
            ? 'Stage action saved on this phone. Queue it explicitly when ready; the stage has not changed.'
            : 'No action is selected. Choose a current stage action and queue it explicitly when ready.'
          : 'The original submitted command is retained. Its status below is separate from the current stage.');
    } catch (error) {
      entry.failed = true;
      entry.message = explain(error);
    } finally {
      entry.busy = false;
      publish(entry);
    }
  };
  const perform = async (
    task: (
      entry: Active,
      selection: ProjectStageLifecycleSelection,
    ) => Promise<void>,
    write = false,
  ) => {
    const entry = currentEntry.current;
    if (!entry || entry.busy || !entry.session) return;
    const selection = current(
      entry.selection.projectId,
      entry.selection.target.stageId,
    );
    if (!selection) {
      entry.failed = true;
      entry.message =
        'Current project access is unavailable. The original stage command remains retained.';
      publish(entry);
      return;
    }
    if (write && (entry.failed || selection.scope !== entry.selection.scope)) {
      entry.failed = true;
      entry.message =
        'The stage or its access changed. Review the saved command before changing or queueing it.';
      publish(entry);
      return;
    }
    entry.busy = true;
    publish(entry);
    try {
      await task(entry, selection);
      entry.view = entry.session.view;
    } catch (error) {
      entry.failed = true;
      entry.message = explain(error);
    } finally {
      entry.busy = false;
      publish(entry);
    }
  };
  const reviewSource = async (id: string, stageId: string) => {
    if (currentEntry.current?.busy) return;
    const selection = current(id, stageId);
    if (!selection)
      throw Error('Sync this exact project before reviewing stage commands.');
    const previous = currentEntry.current;
    const entry: Active =
      previous?.selection.projectId === id &&
      previous.selection.target.stageId === stageId
        ? previous
        : {
            selection,
            session: null,
            view: null,
            form: { action: '' },
            busy: false,
            failed: false,
            message: '',
            copies: [],
            historyLoaded: false,
            next: null,
          };
    currentEntry.current = entry;
    entry.busy = true;
    entry.message = 'Checking the current saved stage…';
    publish(entry);
    let unchanged = false;
    try {
      unchanged = await requestProjectStageLifecycleReview(
        id,
        latest.current.organizationId,
        selection.target,
      );
      if (!unchanged) {
        entry.failed = true;
        entry.message =
          'Project changed. Review the saved command against current stage.';
      }
    } catch (error) {
      entry.failed = true;
      entry.message = explain(error);
    } finally {
      entry.busy = false;
      publish(entry);
    }
    // A changed source is displayed first. Only the next explicit review may
    // acquire a token for it; the previous retained session is never adopted.
    if (unchanged && alive.current && currentEntry.current === entry)
      await load(id, stageId);
  };
  const value: Context = {
    active,
    current: (id, stageId) => selectProjectStageLifecycle(index, id, stageId),
    reason,
    open: async (id, stageId, action) => {
      const entry = currentEntry.current;
      if (
        entry?.selection.projectId === id &&
        entry.selection.target.stageId === stageId
      ) {
        if (entry.busy) return;
        // Repeated taps expose the same retained draft, never another slot.
        publish(entry);
        return;
      }
      if (action) await load(id, stageId, action);
      else await reviewSource(id, stageId);
    },
    choose: (action) =>
      perform(async (entry, selection) => {
        if (
          !canEditProjectStageLifecycle(entry.view, selection) ||
          (action && !selection.actions.includes(action))
        )
          throw Error(
            'This retained stage command cannot be edited. Review its current saved copy.',
          );
        entry.form = { action };
        publish(entry);
        await entry.session!.save(entry.form);
        entry.message =
          'Stage action saved on this phone. The stage has not changed.';
      }, true),
    submit: () =>
      perform(async (entry, selection) => {
        if (!canSubmitProjectStageLifecycle(entry.view, selection, entry.form))
          throw Error(
            'Review and save the current allowed action before queueing it.',
          );
        await entry.session!.submit();
        entry.message =
          'Stage command queued. The stage is unchanged until the server confirms it. Turn on Sync to send it.';
      }, true),
    review: async () => {
      const entry = currentEntry.current;
      if (entry && !entry.busy) {
        try {
          await reviewSource(
            entry.selection.projectId,
            entry.selection.target.stageId,
          );
        } catch (error) {
          entry.failed = true;
          entry.message = explain(error);
          publish(entry);
        }
      }
    },
    restart: (fresh) =>
      perform(async (entry, selection) => {
        const view = entry.session!.view;
        if (
          !selection.submit ||
          !sameProjectStageLifecycleTarget(view.currentTarget, selection.target)
        )
          throw Error(
            'Sync and review the current stage before starting a new command.',
          );
        await (fresh
          ? entry.session!.startFresh()
          : entry.session!.startCurrent());
        entry.form = { action: '' };
        entry.copies = [];
        entry.historyLoaded = false;
        entry.next = null;
        entry.message =
          'Earlier command retained. Choose a current action and queue it explicitly when ready.';
      }, true),
    history: (cursor = '') =>
      perform(async (entry) => {
        const page = await entry.session!.history(cursor);
        entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
        entry.next = page.next;
        entry.historyLoaded = true;
      }),
    checkReceipt: () =>
      perform(async (entry) => {
        await entry.session!.checkReceipt();
        entry.message =
          'Receipt check requested. Turn on Sync to check the original server acknowledgement. This does not send the command again.';
      }),
    close: () => {
      if (currentEntry.current?.busy) return;
      currentEntry.current = null;
      setActive(null);
    },
  };
  return (
    <LifecycleContext.Provider value={value}>
      {children}
    </LifecycleContext.Provider>
  );
}

export function useProjectStageLifecycle() {
  return useContext(LifecycleContext);
}

export function ProjectStageLifecycleReview({
  projectId,
  stageId,
}: {
  projectId: string;
  stageId: string;
}) {
  const lifecycle = useProjectStageLifecycle();
  const [message, setMessage] = useState('');
  if (!usesPhoneDraft() || !lifecycle) return null;
  const selection = lifecycle.current(projectId, stageId);
  if (!selection) return null;
  const entry =
    lifecycle.active?.selection.projectId === projectId &&
    lifecycle.active.selection.target.stageId === stageId
      ? lifecycle.active
      : null;
  return (
    <section
      id={'project-stage-command-' + stageId}
      className="pv2-stage-command"
      aria-label="Saved stage command"
    >
      {!entry ? (
        <button
          type="button"
          className="pv2-button"
          disabled={lifecycle.active?.busy}
          onClick={() => {
            setMessage('');
            void lifecycle
              .open(projectId, stageId)
              .catch((error: unknown) => setMessage(explain(error)));
          }}
        >
          Review saved stage command
        </button>
      ) : (
        <ProjectStageLifecyclePanel
          entry={entry}
          selection={selection}
          controls={lifecycle}
        />
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

export function ProjectStageLifecyclePanel({
  entry,
  selection,
  controls,
}: {
  entry: Active;
  selection: ProjectStageLifecycleSelection;
  controls: Pick<
    Context,
    | 'choose'
    | 'submit'
    | 'review'
    | 'restart'
    | 'history'
    | 'checkReceipt'
    | 'close'
  >;
}) {
  const view = entry.view;
  const changed = selection.scope !== entry.selection.scope;
  const editable =
    !entry.failed &&
    !entry.busy &&
    !changed &&
    canEditProjectStageLifecycle(view, selection);
  const allowed = selection.actions.filter((action) =>
    view?.actions.includes(action),
  );
  const restartable =
    !entry.failed &&
    !entry.busy &&
    !changed &&
    selection.submit &&
    view &&
    sameProjectStageLifecycleTarget(view.currentTarget, selection.target);
  return (
    <div className="pv2-form">
      <h4>Saved stage command · {entry.selection.target.title}</h4>
      <p className="pv2-hint">
        Current stage: {selection.target.status.replaceAll('_', ' ')}. A saved
        or queued command does not certify work or confirm payment.
      </p>
      {view && (
        <p>
          Retained command:{' '}
          <strong>
            {view.status === 'done'
              ? 'Server acknowledged'
              : view.status === 'sending'
                ? 'Waiting for confirmation'
                : view.status === 'review'
                  ? 'Held for review'
                  : view.status === 'pending'
                    ? 'Queued for Sync'
                    : 'Unsent draft'}
          </strong>{' '}
          · Version {view.target.version}
        </p>
      )}
      {changed && (
        <p role="status">
          The stage or its access changed. Review the retained command against
          the current project before continuing.
        </p>
      )}
      {!!entry.message && <p role="status">{entry.message}</p>}
      <label>
        Stage action
        <select
          aria-label="Stage action"
          value={entry.form.action}
          disabled={!editable}
          onChange={(event) => {
            void controls.choose(
              event.target.value as ProjectStageLifecycleForm['action'],
            );
          }}
        >
          <option value="">Choose a current action</option>
          {!!entry.form.action && !allowed.includes(entry.form.action) && (
            <option value={entry.form.action}>
              {projectStageLifecycleLabels[entry.form.action]} · retained copy
            </option>
          )}
          {allowed.map((action) => (
            <option key={action} value={action}>
              {projectStageLifecycleLabels[action]}
            </option>
          ))}
        </select>
      </label>
      {view?.status === 'draft' && (
        <button
          type="button"
          className="pv2-button pv2-primary"
          disabled={
            !editable ||
            !canSubmitProjectStageLifecycle(view, selection, entry.form)
          }
          onClick={() => {
            void controls.submit();
          }}
        >
          Queue saved stage command
        </button>
      )}
      <button
        type="button"
        className="pv2-button"
        disabled={entry.busy}
        onClick={() => {
          void controls.review();
        }}
      >
        Review current saved command
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <div>
          <p>
            The unsent copy stays in Earlier saved commands. A new form starts
            with no selected action.
          </p>
          <button
            type="button"
            className="pv2-button"
            onClick={() => {
              void controls.restart(true);
            }}
          >
            Archive unsent copy and start fresh
          </button>
        </div>
      )}
      {restartable && view.status === 'done' && view.canStartCurrent && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.restart(false);
          }}
        >
          Start another stage command
        </button>
      )}
      {view && ['sending', 'review'].includes(view.status) && (
        <button
          type="button"
          className="pv2-button"
          disabled={entry.busy}
          onClick={() => {
            void controls.checkReceipt();
          }}
        >
          Check original server receipt
        </button>
      )}
      {!!view && (
        <details>
          <summary>Earlier saved commands</summary>
          {!entry.historyLoaded && (
            <button
              type="button"
              className="pv2-button"
              disabled={entry.busy}
              onClick={() => {
                void controls.history();
              }}
            >
              Review earlier commands
            </button>
          )}
          {entry.historyLoaded && !entry.copies.length && (
            <p>No earlier stage commands are saved.</p>
          )}
          {entry.copies.map((copy) => (
            <article key={copy.id}>
              <strong>{copy.target.title}</strong>
              <p>
                {copy.status === 'done'
                  ? 'Server acknowledged'
                  : copy.status === 'cancelled'
                    ? 'Cancelled before dispatch'
                    : 'Unsent saved copy'}{' '}
                · Version {copy.target.version}
              </p>
              <p>
                {copy.values.action
                  ? projectStageLifecycleLabels[copy.values.action]
                  : 'No action selected'}
              </p>
            </article>
          ))}
          {entry.next && (
            <button
              type="button"
              className="pv2-button"
              disabled={entry.busy}
              onClick={() => {
                void controls.history(entry.next!);
              }}
            >
              Review more saved commands
            </button>
          )}
        </details>
      )}
      <button
        type="button"
        className="pv2-button"
        disabled={entry.busy}
        onClick={controls.close}
      >
        Close saved command
      </button>
    </div>
  );
}
