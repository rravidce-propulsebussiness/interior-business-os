'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { useProjectProcurementIndex } from './project-procurement-context';
import { ProjectProcurementFields } from './project-procurement-fields';
import {
  requestProjectProcurementReview,
  projectProcurementAnchor,
} from './project-procurement-review';
import {
  canEditProjectProcurement,
  canSubmitProjectProcurement,
  selectProjectProcurement,
  newProjectProcurementForm,
  parseProjectProcurementForm,
  projectProcurementCommand,
  projectProcurementTitle,
  projectProcurementKey,
  sameProjectProcurementForm,
  sameProjectProcurementCurrent,
  sameProjectProcurementPolicy,
  type ProjectProcurementIdentity,
  type ProjectProcurementForm,
  type ProjectProcurementView,
  type ProjectProcurementSelection,
} from './project-procurement-model';
import {
  openProjectProcurementSession,
  readProjectProcurementHistory,
  type ProjectProcurementSession,
  type ProjectProcurementHistory,
} from './project-procurement-session';
export type ProjectProcurementPanelState = {
  view: ProjectProcurementView | null;
  form: ProjectProcurementForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  changed: boolean;
  message: string;
  copies: ProjectProcurementHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
export type ProjectProcurementControls = {
  change: (patch: Record<string, string>) => void;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  start: (fresh: boolean) => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<void>;
};
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The procurement command needs review. Its original inputs remain retained.';
export function projectProcurementPhase(status: string) {
  return status === 'done'
    ? 'Original procurement command acknowledged'
    : status === 'pending'
      ? 'Queued for Sync'
      : status === 'sending'
        ? 'Waiting for confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'cancelled'
            ? 'Cancelled before dispatch'
            : 'Unsent saved procurement command';
}
export function ProjectProcurementPanel({
  identity,
  state,
  selection,
  controls,
  readOnly = false,
}: {
  identity: ProjectProcurementIdentity;
  state: ProjectProcurementPanelState;
  selection: ProjectProcurementSelection | null;
  controls: ProjectProcurementControls;
  readOnly?: boolean;
}) {
  const { view, form } = state,
    waiting = state.busy || state.pendingWrites > 0;
  const editable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !state.changed &&
    canEditProjectProcurement(view, selection);
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !state.changed &&
    selection?.submit &&
    view &&
    sameProjectProcurementCurrent(view, selection) &&
    sameProjectProcurementPolicy(view.policy, selection.policy);
  const invalid =
    view?.status === 'draft' &&
    view.values &&
    !projectProcurementCommand(identity, view.target, form, view);
  return (
    <div className="pv2-form" aria-label="Saved procurement command">
      <h4>{projectProcurementTitle(identity.operation)}</h4>
      {view && (
        <>
          <p>
            <strong>{projectProcurementPhase(view.status)}</strong>.
          </p>
          {'item' in view.target && (
            <p>
              Original material: {view.target.item} · {view.target.quantity}{' '}
              {view.target.unit} · {view.target.status}
            </p>
          )}
          {view.receipt && (
            <p role="status">
              {view.receipt.operation === 'material_order_permission'
                ? `Original ordering permission acknowledged: ${view.receipt.result.allowed ? 'allowed' : 'removed'}. Material approval remains a separate decision.`
                : `Original direct cash record acknowledged: ₹${view.receipt.result.amount}, paid ${view.receipt.result.paidDate}. This records homeowner payment directly to the supplier and does not create a company ledger payment.`}
            </p>
          )}
          {!view.currentTarget && (
            <p>
              No current editable procurement source is available. The original
              command remains available for review.
            </p>
          )}
        </>
      )}
      {state.changed && (
        <p role="status">
          The procurement source or access changed. Review the saved copy
          against the current project.
        </p>
      )}
      {state.pendingWrites > 0 && (
        <p role="status">Saving procurement details on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <ProjectProcurementFields
        operation={identity.operation}
        values={form}
        members={view?.members ?? selection?.members ?? []}
        disabled={!editable}
        readOnly={readOnly || (!!view && view.status !== 'draft')}
        change={controls.change}
      />
      {!readOnly &&
        identity.operation === 'material_homeowner_cash' &&
        view?.policy && (
          <p>
            For a new cash record, choose a paid date on or before{' '}
            {view.policy.maxDate}. Unfinished amounts and dates remain saved
            exactly as entered.
          </p>
        )}
      {invalid && (
        <p role="status">
          Complete the required details using the current eligible team or cash
          date policy before queueing. Unfinished text stays saved on this
          phone.
        </p>
      )}
      {!readOnly && view?.status === 'draft' && (
        <button
          type="button"
          className="pv2-button pv2-primary"
          disabled={
            !editable ||
            waiting ||
            !canSubmitProjectProcurement(view, selection, form)
          }
          onClick={() => {
            void controls.submit();
          }}
        >
          Queue saved procurement command
        </button>
      )}
      <button
        type="button"
        disabled={waiting}
        onClick={() => {
          void controls.review();
        }}
      >
        Review current procurement source
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <button
          type="button"
          onClick={() => {
            void controls.start(true);
          }}
        >
          Archive unsent procurement copy and start again
        </button>
      )}
      {restartable && view.status === 'done' && view.canStartCurrent && (
        <button
          type="button"
          onClick={() => {
            void controls.start(false);
          }}
        >
          Start another procurement command
        </button>
      )}
      {view && ['sending', 'review'].includes(view.status) && (
        <button
          type="button"
          disabled={waiting}
          onClick={() => {
            void controls.checkReceipt();
          }}
        >
          Check original procurement receipt
        </button>
      )}
      <details>
        <summary>Earlier procurement commands</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history();
            }}
          >
            Review earlier procurement commands
          </button>
        )}
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier procurement commands are saved.</p>
        )}
        {state.copies.map((copy) => (
          <article key={copy.id}>
            <h4>{projectProcurementTitle(identity.operation)}</h4>
            <p>
              {projectProcurementPhase(copy.status)} · original version{' '}
              {copy.target.version}
            </p>
            <ProjectProcurementFields
              operation={identity.operation}
              values={copy.values}
              readOnly
            />
            {copy.receipt && (
              <p>Original receipt: {copy.receipt.submissionId}</p>
            )}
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
            Review more procurement commands
          </button>
        )}
      </details>
    </div>
  );
}
type Binding = {
  session: ProjectProcurementSession;
  scope: string | null;
  current: ProjectProcurementForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  message: string;
  serial: Promise<void>;
  copies: ProjectProcurementHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
const empty = (
  identity: ProjectProcurementIdentity,
): ProjectProcurementPanelState => ({
  view: null,
  form: newProjectProcurementForm(identity.operation),
  busy: false,
  pendingWrites: 0,
  failed: false,
  changed: false,
  message: '',
  copies: [],
  historyLoaded: false,
  next: null,
});
export function ProjectProcurementEditor(identity: ProjectProcurementIdentity) {
  const inventory = useProjectProcurementIndex();
  return (
    <BoundEditor
      key={
        (inventory?.organizationId ?? '') +
        ':' +
        projectProcurementKey(identity)
      }
      {...identity}
    />
  );
}
function BoundEditor(identity: ProjectProcurementIdentity) {
  const { projectId } = identity;
  const inventory = useProjectProcurementIndex();
  const latest = useRef(inventory);
  const live = useRef(false);
  const opening = useRef(false);
  const binding = useRef<Binding | null>(null);
  const [state, setState] = useState<ProjectProcurementPanelState>(() =>
    empty(identity),
  );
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
  const selection = selectProjectProcurement(inventory, identity);
  const selected = () => selectProjectProcurement(latest.current, identity);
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
        'Review the saved procurement command against the current project procurement source.',
      );
    return { entry, current };
  };
  const load = async () => {
    if (!latest.current || latest.current.projectId !== projectId)
      throw Error(
        'Reopen this exact project to review saved procurement commands.',
      );
    const current = selected();
    const session = await openProjectProcurementSession(identity);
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
        'Review the original procurement details. Saving text on this phone does not submit a procurement command.',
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
  const controls: ProjectProcurementControls = {
    change: (patch) => {
      try {
        const { entry, current } = owned();
        if (
          entry.busy ||
          opening.current ||
          !canEditProjectProcurement(entry.session.view, current)
        )
          return;
        const form = parseProjectProcurementForm(identity.operation, {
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
                'The procurement source changed while text was saving. Keep the visible text and review the retained copy.',
              );
            // Check acknowledgment at the serialized head: A→B→A must persist the
            // final A even when B has not yet received its storage acknowledgment.
            if (
              !entry.session.view.values ||
              !sameProjectProcurementForm(
                identity.operation,
                entry.session.view.values,
                form,
              )
            )
              await entry.session.save(form);
            entry.message =
              'Procurement command text saved on this phone. Queue this procurement command explicitly when ready.';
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
          !canSubmitProjectProcurement(
            entry.session.view,
            current,
            entry.current,
          )
        )
          throw Error(
            'Save the current procurement choice and its required details before queueing.',
          );
        await entry.session.submit();
        entry.message =
          'Procurement command queued for Sync. Its original text is unchanged until the exact server receipt is confirmed.';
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
        const unchanged = await requestProjectProcurementReview(
          identity,
          latest.current.organizationId,
          target,
        );
        if (!live.current) return;
        if (!unchanged) {
          if (entry) {
            entry.failed = true;
            entry.message =
              'The procurement source or date window changed. Review the saved procurement command against the current project.';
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
          !sameProjectProcurementCurrent(entry.session.view, current) ||
          !sameProjectProcurementPolicy(
            entry.session.view.policy,
            current.policy,
          )
        )
          throw Error(
            'Review current material access before starting another procurement command.',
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
          'The earlier command is archived. Current procurement details are restored; choose an action and queue it explicitly.';
        publish(entry);
      }),
    history: (cursor = '') =>
      run(async () => {
        const entry = binding.current;
        const page = entry
          ? await entry.session.history(cursor)
          : await readProjectProcurementHistory(identity, cursor);
        if (entry) {
          entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
          entry.next = page.nextCursor;
          entry.historyLoaded = true;
          publish(entry);
        } else if (live.current)
          setState((prior) => ({
            ...prior,
            copies: cursor ? [...prior.copies, ...page.items] : page.items,
            next: page.nextCursor,
            historyLoaded: true,
          }));
      }),
    checkReceipt: () =>
      run(async () => {
        const entry = binding.current;
        if (!entry) throw Error('Open the original procurement command first.');
        await entry.session.checkReceipt();
        entry.message =
          entry.session.view.status === 'done'
            ? 'The exact original procurement command receipt is confirmed.'
            : 'Original procurement command receipt check requested. Sync checks acknowledgment without sending another procurement command.';
        publish(entry);
      }),
  };
  return (
    <div id={projectProcurementAnchor(identity)}>
      <button
        type="button"
        className="pv2-button"
        disabled={state.busy || state.pendingWrites > 0}
        onClick={() => {
          void run(load);
        }}
      >
        Review saved procurement command
      </button>
      {!inventory && (
        <p role="status">
          Sync and reopen this exact project to review procurement commands.
        </p>
      )}
      {!state.view && inventory?.messages[identity.operation] && (
        <p role="status">{inventory.messages[identity.operation]}</p>
      )}
      <ProjectProcurementPanel
        identity={identity}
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
