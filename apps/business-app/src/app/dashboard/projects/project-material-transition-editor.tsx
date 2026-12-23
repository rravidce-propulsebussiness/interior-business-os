'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { useProjectMaterialTransitionIndex } from './project-material-transition-context';
import { ProjectMaterialTransitionFields } from './project-material-transition-fields';
import { requestProjectMaterialTransitionReview } from './project-material-transition-review';
import {
  canEditProjectMaterialTransition,
  canSubmitProjectMaterialTransition,
  sameProjectMaterialTransitionForm,
  sameProjectMaterialTransitionPolicy,
  sameProjectMaterialTransitionTarget,
  selectProjectMaterialTransition,
  type ProjectMaterialTransitionSelection,
  type ProjectMaterialTransitionView,
} from './project-material-transition-model';
import {
  newProjectMaterialTransitionForm,
  projectMaterialTransitionFormSchema,
  validateProjectMaterialTransitionSubmission,
} from './project-material-transition-schema';
import {
  openProjectMaterialTransitionSession,
  readProjectMaterialTransitionHistory,
  type ProjectMaterialTransitionHistory,
  type ProjectMaterialTransitionSession,
} from './project-material-transition-session';
import type { ProjectMaterialTransitionForm } from './project-material-transition-types';
export type ProjectMaterialTransitionPanelState = {
  view: ProjectMaterialTransitionView | null;
  form: ProjectMaterialTransitionForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  changed: boolean;
  message: string;
  copies: ProjectMaterialTransitionHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
export type ProjectMaterialTransitionControls = {
  change: (patch: Partial<ProjectMaterialTransitionForm>) => void;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  start: (fresh: boolean) => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<void>;
};
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The material command needs review. Its original details remain retained.';
export function projectMaterialTransitionPhase(status: string) {
  return status === 'done'
    ? 'Original material command acknowledged'
    : status === 'pending'
      ? 'Queued for Sync'
      : status === 'sending'
        ? 'Waiting for confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'cancelled'
            ? 'Cancelled before dispatch'
            : 'Unsent saved material command';
}
export function ProjectMaterialTransitionPanel({
  state,
  selection,
  controls,
  readOnly = false,
}: {
  state: ProjectMaterialTransitionPanelState;
  selection: ProjectMaterialTransitionSelection | null;
  controls: ProjectMaterialTransitionControls;
  readOnly?: boolean;
}) {
  const { view, form } = state,
    waiting = state.busy || state.pendingWrites > 0;
  const editable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !state.changed &&
    canEditProjectMaterialTransition(view, selection);
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !state.changed &&
    selection?.submit &&
    view?.currentTarget &&
    sameProjectMaterialTransitionTarget(view.currentTarget, selection.target) &&
    sameProjectMaterialTransitionPolicy(view.policy, selection.policy);
  let validation = '';
  if (view?.status === 'draft' && form.action) {
    try {
      validateProjectMaterialTransitionSubmission(
        view.projectId,
        view.target,
        form,
        view.policy,
      );
    } catch (error) {
      validation = explain(error);
    }
  }
  return (
    <div className="pv2-form" aria-label="Saved material command">
      {view && (
        <>
          <h4>{view.target.item}</h4>
          <p>
            Original material: {view.target.quantity} {view.target.unit} ·{' '}
            {view.target.status}.
          </p>
          <p>
            Retained command:{' '}
            <strong>{projectMaterialTransitionPhase(view.status)}</strong>.
          </p>
          {view.receipt && (
            <p role="status">
              Original material action acknowledged:{' '}
              {view.receipt.result.status}. Supplier acceptance and cash
              settlement remain separate.
            </p>
          )}
          {!view.currentTarget && (
            <p>
              No current editable material source is available. Original
              commands remain available for review.
            </p>
          )}
        </>
      )}
      {state.changed && (
        <p role="status">
          The material state or access changed. Review the saved command against
          the current source.
        </p>
      )}
      {state.pendingWrites > 0 && (
        <p role="status">Saving material details on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <div className="pv2-form-fields">
        <ProjectMaterialTransitionFields
          values={form}
          actions={
            selection?.actions.filter((action) =>
              view?.actions.includes(action),
            ) ?? []
          }
          disabled={!editable}
          readOnly={readOnly}
          change={controls.change}
        />
      </div>
      {!readOnly &&
        view?.policy &&
        (form.action === 'place_outside_order' ||
          form.action === 'update_eta') && (
          <p>
            Current delivery dates: {view.policy.minDate} to{' '}
            {view.policy.maxDate}.
          </p>
        )}
      {validation && <p role="status">{validation}</p>}
      {!readOnly && view?.status === 'draft' && (
        <button
          type="button"
          className="pv2-button pv2-primary"
          disabled={
            !editable ||
            waiting ||
            !canSubmitProjectMaterialTransition(view, selection, form)
          }
          onClick={() => {
            void controls.submit();
          }}
        >
          Queue saved material command
        </button>
      )}
      <button
        type="button"
        className="pv2-button"
        disabled={waiting}
        onClick={() => {
          void controls.review();
        }}
      >
        Review current material source
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(true);
          }}
        >
          Archive unsent material copy and start again
        </button>
      )}
      {restartable && view.status === 'done' && view.canStartCurrent && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(false);
          }}
        >
          Start another material command
        </button>
      )}
      {view && ['sending', 'review'].includes(view.status) && (
        <button
          type="button"
          className="pv2-button"
          disabled={waiting}
          onClick={() => {
            void controls.checkReceipt();
          }}
        >
          Check original material receipt
        </button>
      )}
      <details>
        <summary>Earlier material commands</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history();
            }}
          >
            Review earlier material commands
          </button>
        )}
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier material commands are saved.</p>
        )}
        {state.copies.map((copy) => (
          <article key={copy.id}>
            <h4>{copy.target.item}</h4>
            <p>{projectMaterialTransitionPhase(copy.status)}</p>
            <ProjectMaterialTransitionFields values={copy.values} readOnly />
          </article>
        ))}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history(state.next!);
            }}
          >
            Review more material commands
          </button>
        )}
      </details>
    </div>
  );
}
type Binding = {
  session: ProjectMaterialTransitionSession;
  scope: string | null;
  current: ProjectMaterialTransitionForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  message: string;
  serial: Promise<void>;
  copies: ProjectMaterialTransitionHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
const empty = (): ProjectMaterialTransitionPanelState => ({
  view: null,
  form: newProjectMaterialTransitionForm(),
  busy: false,
  pendingWrites: 0,
  failed: false,
  changed: false,
  message: '',
  copies: [],
  historyLoaded: false,
  next: null,
});
export function ProjectMaterialTransitionEditor({
  projectId,
  materialId,
}: {
  projectId: string;
  materialId: string;
}) {
  const inventory = useProjectMaterialTransitionIndex();
  const latest = useRef(inventory);
  const live = useRef(false);
  const opening = useRef(false);
  const binding = useRef<Binding | null>(null);
  const [state, setState] =
    useState<ProjectMaterialTransitionPanelState>(empty);
  const [scope, setScope] = useState<string | null>(null);
  useLayoutEffect(() => {
    latest.current = inventory;
  }, [inventory]);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const selection = selectProjectMaterialTransition(
    inventory,
    projectId,
    materialId,
  );
  const selected = () =>
    selectProjectMaterialTransition(latest.current, projectId, materialId);
  const publish = (entry: Binding) => {
    if (!live.current || binding.current !== entry) return;
    setState({
      view: entry.session.view,
      form: structuredClone(entry.current),
      busy: entry.busy,
      pendingWrites: entry.pendingWrites,
      failed: entry.failed,
      changed: false,
      message: entry.message,
      copies: entry.copies,
      historyLoaded: entry.historyLoaded,
      next: entry.next,
    });
  };
  const owned = () => {
    const entry = binding.current;
    const current = selected();
    if (!entry || !current || entry.failed || entry.scope !== current.scope)
      throw Error(
        'Review the saved material command against the current project material source.',
      );
    return { entry, current };
  };
  const load = async () => {
    if (!latest.current || latest.current.projectId !== projectId)
      throw Error(
        'Reopen this exact project to review saved material commands.',
      );
    const current = selected();
    const session = await openProjectMaterialTransitionSession(
      projectId,
      materialId,
    );
    if (!live.current) return;
    const entry: Binding = {
      session,
      scope: current?.scope ?? null,
      current: session.view.values ?? session.view.currentValues,
      busy: false,
      pendingWrites: 0,
      failed: false,
      message:
        session.view.message ||
        'Review the original material details. Saving text on this phone does not submit a material command.',
      serial: Promise.resolve(),
      copies: [],
      historyLoaded: false,
      next: null,
    };
    binding.current = entry;
    setScope(entry.scope);
    publish(entry);
  };
  const run = async (task: () => Promise<void>) => {
    const entry = binding.current;
    if (opening.current || entry?.busy || (entry?.pendingWrites ?? 0) > 0)
      return;
    opening.current = true;
    if (entry) {
      entry.busy = true;
      entry.message = '';
      publish(entry);
    } else setState((prior) => ({ ...prior, busy: true, message: '' }));
    try {
      await task();
    } catch (error) {
      if (entry && binding.current === entry) {
        entry.failed = true;
        entry.message = explain(error);
        publish(entry);
      } else if (live.current)
        setState((prior) => ({
          ...prior,
          failed: true,
          message: explain(error),
        }));
    } finally {
      opening.current = false;
      if (entry && binding.current === entry) {
        entry.busy = false;
        publish(entry);
      } else if (live.current) setState((prior) => ({ ...prior, busy: false }));
    }
  };
  const controls: ProjectMaterialTransitionControls = {
    change: (patch) => {
      try {
        const { entry, current } = owned();
        if (
          entry.busy ||
          opening.current ||
          !canEditProjectMaterialTransition(entry.session.view, current)
        )
          return;
        const form = projectMaterialTransitionFormSchema.parse({
          ...entry.current,
          ...patch,
        });
        entry.current = form;
        entry.pendingWrites++;
        entry.message = '';
        publish(entry);
        const write = entry.serial
          .then(async () => {
            const current = selected();
            if (entry.failed || !current || entry.scope !== current.scope)
              throw Error(
                'The material source changed while text was saving. Keep the visible text and review the retained copy.',
              );
            // Check acknowledgment at the serialized head: A→B→A must persist the
            // final A even when B has not yet received its storage acknowledgment.
            if (
              !entry.session.view.values ||
              !sameProjectMaterialTransitionForm(
                entry.session.view.values,
                form,
              )
            )
              await entry.session.save(form);
            entry.message =
              'Material command text saved on this phone. Queue this material command explicitly when ready.';
          })
          .catch((error: unknown) => {
            entry.failed = true;
            entry.message = explain(error);
          })
          .finally(() => {
            entry.pendingWrites--;
            publish(entry);
          });
        entry.serial = write;
      } catch (error) {
        if (live.current)
          setState((prior) => ({
            ...prior,
            failed: true,
            message: explain(error),
          }));
      }
    },
    submit: () =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !canSubmitProjectMaterialTransition(
            entry.session.view,
            current,
            entry.current,
          )
        )
          throw Error(
            'Save the current material action and its required details before queueing.',
          );
        await entry.session.submit();
        entry.message =
          'Material command queued for Sync. Its original text is unchanged until the exact server receipt is confirmed.';
        publish(entry);
      }),
    review: () =>
      run(async () => {
        const entry = binding.current;
        const current = selected();
        const target =
          current?.target ??
          entry?.session.view.currentTarget ??
          entry?.session.view.target;
        if (!latest.current || !target) {
          await load();
          return;
        }
        const unchanged = await requestProjectMaterialTransitionReview(
          projectId,
          latest.current.organizationId,
          target,
        );
        if (!live.current) return;
        if (!unchanged) {
          if (entry) {
            entry.failed = true;
            entry.message =
              'The material source or date window changed. Review the saved material command against the current project.';
            publish(entry);
          }
          return;
        }
        await load();
      }),
    start: (fresh) =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !current.submit ||
          !entry.session.view.currentTarget ||
          !sameProjectMaterialTransitionTarget(
            current.target,
            entry.session.view.currentTarget,
          )
        )
          throw Error(
            'Review current material access before starting another material command.',
          );
        await (fresh
          ? entry.session.startFresh()
          : entry.session.startCurrent());
        entry.current =
          entry.session.view.values ?? entry.session.view.currentValues;
        entry.copies = [];
        entry.historyLoaded = false;
        entry.next = null;
        entry.message =
          'The earlier command is archived. Current material details are restored; choose an action and queue it explicitly.';
        publish(entry);
      }),
    history: (cursor = '') =>
      run(async () => {
        const entry = binding.current;
        const page = entry
          ? await entry.session.history(cursor)
          : await readProjectMaterialTransitionHistory(
              projectId,
              materialId,
              cursor,
            );
        if (entry) {
          entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
          entry.next = page.next;
          entry.historyLoaded = true;
          publish(entry);
        } else if (live.current)
          setState((prior) => ({
            ...prior,
            copies: cursor ? [...prior.copies, ...page.items] : page.items,
            next: page.next,
            historyLoaded: true,
          }));
      }),
    checkReceipt: () =>
      run(async () => {
        const entry = binding.current;
        if (!entry) throw Error('Open the original material command first.');
        await entry.session.checkReceipt();
        entry.message =
          entry.session.view.status === 'done'
            ? 'The exact original material command receipt is confirmed.'
            : 'Original material command receipt check requested. Sync checks acknowledgment without sending another material command.';
        publish(entry);
      }),
  };
  return (
    <div id={'project-material-transition-' + materialId}>
      <button
        type="button"
        className="pv2-button"
        disabled={state.busy || state.pendingWrites > 0}
        onClick={() => {
          void run(load);
        }}
      >
        Review saved material command
      </button>
      {!inventory && (
        <p role="status">
          Sync and reopen this exact project to review material commands.
        </p>
      )}
      {!state.view && inventory?.message && (
        <p role="status">{inventory.message}</p>
      )}
      <ProjectMaterialTransitionPanel
        state={{
          ...state,
          changed: !!state.view && scope !== (selection?.scope ?? null),
        }}
        selection={selection}
        controls={controls}
      />
    </div>
  );
}
