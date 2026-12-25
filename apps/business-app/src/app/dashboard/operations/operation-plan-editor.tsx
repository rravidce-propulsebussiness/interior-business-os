'use client';
import type { OperationPlanRawForm } from './operation-plan-model';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  OperationPlanFields,
  OperationPlanRaw,
  OperationPlanSourceSummary,
} from './operation-plan-fields';
import { newOperationPlanForm } from './operation-plan-schema';
import {
  operationPlanCommand,
  operationPlanPhase,
  operationPlanTitle,
  parseOperationPlanForm,
  selectOperationPlan,
  sameOperationPlanSource,
  sameOperationPlanManagers,
  type OperationPlanIndex,
} from './operation-plan-model';
import {
  canEditOperationPlan,
  canSubmitOperationPlan,
  operationPlanKey,
  sameOperationPlanCurrent,
  type OperationPlanHistory,
  type OperationPlanIdentity,
  type OperationPlanView,
} from './operation-plan-native';
import {
  openOperationPlanHistory,
  openOperationPlanSession,
  type OperationPlanSession,
} from './operation-plan-session';
import { requestOperationPlanReview } from './operation-plan-review';

export function OperationPlanHistoryList({
  items,
}: {
  items: OperationPlanHistory['items'];
}) {
  return (
    <div className="space-y-3">
      {items.map((copy) => (
        <article className="rounded border p-3" key={copy.id}>
          <h4>{operationPlanPhase(copy.status)}</h4>
          <p>
            Original version {copy.target.planVersion} ·{' '}
            {copy.target.planId ?? 'Independent execution plan preparation'}
          </p>
          <OperationPlanSourceSummary
            source={copy.source}
            managers={copy.managers}
            original
          />
          <OperationPlanRaw values={copy.values} />
          {copy.receipt && (
            <p>
              Confirmed execution plan {copy.receipt.result.id} ·{' '}
              {copy.receipt.result.status.replaceAll('_', ' ')} · version{' '}
              {copy.receipt.result.version}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}
type State = {
  view: OperationPlanView | null;
  form: OperationPlanRawForm;
  busy: boolean;
  pending: number;
  failed: boolean;
  message: string;
  copies: OperationPlanHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Binding = State & {
  session: OperationPlanSession;
  scope: string | null;
  serial: Promise<void>;
};
const empty = (identity: OperationPlanIdentity): State => ({
  view: null,
  form: newOperationPlanForm(identity.operation),
  busy: false,
  pending: 0,
  failed: false,
  message: '',
  copies: [],
  historyLoaded: false,
  next: null,
});
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'This execution plan needs review. Its original preparation remains on this phone.';
export function OperationPlanEditor({
  identity,
  index,
  prepare = false,
  readOnly = false,
}: {
  identity: OperationPlanIdentity;
  index: OperationPlanIndex | null;
  prepare?: boolean;
  readOnly?: boolean;
}) {
  return (
    <BoundPlanEditor
      key={(index?.organizationId ?? '') + ':' + operationPlanKey(identity)}
      identity={identity}
      index={index}
      prepare={prepare}
      readOnly={readOnly}
    />
  );
}
function BoundPlanEditor({
  identity,
  index,
  prepare,
  readOnly,
}: {
  identity: OperationPlanIdentity;
  index: OperationPlanIndex | null;
  prepare: boolean;
  readOnly: boolean;
}) {
  const pinnedIdentity = useMemo(
    () => ({
      operation: identity.operation,
      projectId: identity.projectId,
      recordId: identity.recordId,
    }),
    [identity.operation, identity.projectId, identity.recordId],
  );
  const latest = useRef(index),
    epoch = useRef<object>({}),
    binding = useRef<Binding | null>(null),
    working = useRef(false);
  const historyReader = useRef<ReturnType<
    typeof openOperationPlanHistory
  > | null>(null);
  const [state, setState] = useState<State>(() => empty(identity));
  const [scope, setScope] = useState<string | null>(null);
  const recordId = identity.recordId;
  const selection = selectOperationPlan(index, identity.operation, recordId);
  const selected = () =>
    selectOperationPlan(latest.current, identity.operation, recordId);
  useLayoutEffect(() => {
    latest.current = index;
  }, [index]);
  useLayoutEffect(() => {
    const close = () => {
      epoch.current = {};
      binding.current?.session.close();
      binding.current = null;
      historyReader.current?.close();
      historyReader.current = null;
      working.current = false;
    };
    const revoked = () => {
      close();
      setState({
        ...empty(pinnedIdentity),
        message:
          'Current execution plan access changed. Reopen the current project before inspecting saved originals.',
      });
      setScope(null);
    };
    window.addEventListener('business-access-revoked', revoked);
    return () => {
      close();
      window.removeEventListener('business-access-revoked', revoked);
    };
  }, [pinnedIdentity]);
  const publish = (entry: Binding, own: object) => {
    if (epoch.current !== own || binding.current !== entry) return;
    setState({
      view: entry.view,
      form: structuredClone(entry.form),
      busy: entry.busy,
      pending: entry.pending,
      failed: entry.failed,
      message: entry.message,
      copies: entry.copies,
      historyLoaded: entry.historyLoaded,
      next: entry.next,
    });
  };
  const load = async (own: object) => {
    const current = selected(),
      session = await openOperationPlanSession(identity);
    if (epoch.current !== own) {
      session.close();
      return;
    }
    if (
      prepare &&
      !readOnly &&
      !session.view.values &&
      canEditOperationPlan(session.view, current)
    )
      await session.save(session.view.currentValues);
    if (epoch.current !== own) {
      session.close();
      return;
    }
    binding.current?.session.close();
    historyReader.current?.close();
    historyReader.current = null;
    const view = session.view;
    const entry: Binding = {
      session,
      scope: current?.scope ?? null,
      serial: Promise.resolve(),
      view,
      form: view.values ?? view.currentValues,
      busy: false,
      pending: 0,
      failed: false,
      copies: [],
      historyLoaded: false,
      next: null,
      message:
        view.message ||
        'Execution plan text stays on this phone. Queue the reviewed command explicitly when it is ready.',
    };
    binding.current = entry;
    setScope(entry.scope);
    publish(entry, own);
  };
  const run = async (
    task: (own: object) => Promise<void>,
    clearOnFailure = false,
  ) => {
    const entry = binding.current;
    if (working.current || entry?.busy || (entry?.pending ?? 0) > 0) return;
    const own = epoch.current;
    working.current = true;
    if (entry) {
      entry.busy = true;
      entry.message = '';
      publish(entry, own);
    } else setState((s) => ({ ...s, busy: true, message: '' }));
    try {
      await task(own);
    } catch (error) {
      if (epoch.current !== own) return;
      if (clearOnFailure) {
        binding.current?.session.close();
        binding.current = null;
        historyReader.current?.close();
        historyReader.current = null;
        setState({ ...empty(identity), failed: true, message: explain(error) });
        setScope(null);
      } else if (entry && binding.current === entry) {
        entry.failed = true;
        entry.message = explain(error);
        publish(entry, own);
      } else setState((s) => ({ ...s, failed: true, message: explain(error) }));
    } finally {
      if (epoch.current === own) {
        working.current = false;
        if (entry && binding.current === entry) {
          entry.busy = false;
          publish(entry, own);
        } else setState((s) => ({ ...s, busy: false }));
      }
    }
  };
  const owned = () => {
    const entry = binding.current,
      current = selected();
    if (!entry || !current || entry.failed || entry.scope !== current.scope)
      throw Error(
        'Review the saved execution plan against its complete current source before changing it.',
      );
    return { entry, current };
  };
  const change = (value: OperationPlanRawForm) => {
    try {
      const { entry, current } = owned();
      if (
        readOnly ||
        working.current ||
        entry.busy ||
        !canEditOperationPlan(entry.view, current)
      )
        return;
      const raw = parseOperationPlanForm(
        identity.operation,
        identity.projectId,
        entry.view!.target,
        structuredClone(value),
      );
      const own = epoch.current;
      entry.form = raw;
      entry.pending++;
      entry.message = '';
      publish(entry, own);
      entry.serial = entry.serial
        .then(async () => {
          if (
            epoch.current !== own ||
            entry.failed ||
            selected()?.scope !== entry.scope
          )
            throw Error(
              'The execution plan source changed while text was saving. Keep the visible text and reopen its retained copy.',
            );
          await entry.session.save(raw);
          if (epoch.current !== own) return;
          entry.view = entry.session.view;
          entry.message =
            'Execution plan details saved on this phone. Queue this command explicitly when ready.';
        })
        .catch((error: unknown) => {
          entry.failed = true;
          entry.message = explain(error);
        })
        .finally(() => {
          entry.pending--;
          publish(entry, own);
        });
    } catch (error) {
      setState((s) => ({ ...s, failed: true, message: explain(error) }));
    }
  };
  const loadHistory = (cursor?: string) =>
    run(async (own) => {
      const entry = binding.current;
      historyReader.current ??= openOperationPlanHistory(identity);
      const page = entry
        ? await entry.session.history(cursor)
        : await historyReader.current.read(cursor);
      if (epoch.current !== own) return;
      if (entry) {
        entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
        entry.next = page.nextCursor;
        entry.historyLoaded = true;
        publish(entry, own);
      } else
        setState((s) => ({
          ...s,
          copies: cursor ? [...s.copies, ...page.items] : page.items,
          next: page.nextCursor,
          historyLoaded: true,
        }));
    }, true);
  const changed = !!state.view && scope !== (selection?.scope ?? null);
  const waiting = state.busy || state.pending > 0;
  const editable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !changed &&
    canEditOperationPlan(state.view, selection);
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !changed &&
    selection?.submit &&
    state.view &&
    sameOperationPlanCurrent(state.view, selection);
  const invalid =
    state.view?.status === 'draft' &&
    state.view.values &&
    !operationPlanCommand(
      identity.operation,
      identity.projectId,
      state.view.target,
      state.form,
      state.view.source,
      state.view.managers,
    );
  return (
    <div
      className="space-y-4 rounded border p-4"
      aria-label="Saved execution plan command"
      data-plan-record={identity.recordId}
    >
      <h3>{operationPlanTitle(identity.operation)}</h3>
      {!state.view && (
        <button
          type="button"
          className="bos-btn bos-btn-secondary"
          disabled={waiting}
          onClick={() => {
            void run(load, true);
          }}
        >
          {prepare && identity.operation === 'plan_create'
            ? 'Open contract plan preparation'
            : 'Open saved execution plan command'}
        </button>
      )}
      {state.view && (
        <>
          <p>
            <strong>{operationPlanPhase(state.view.status)}</strong>
          </p>
          <OperationPlanSourceSummary
            source={state.view.source}
            managers={state.view.managers}
            original
          />
          {state.view.currentSource &&
            (!sameOperationPlanSource(
              state.view.source,
              state.view.currentSource,
            ) ||
              !sameOperationPlanManagers(
                state.view.managers,
                state.view.currentManagers,
              )) && (
              <details>
                <summary>Current execution plan source for comparison</summary>
                <OperationPlanSourceSummary
                  source={state.view.currentSource}
                  managers={state.view.currentManagers}
                />
              </details>
            )}
          {state.view.receipt && (
            <p role="status">
              Original execution plan {state.view.receipt.result.id}{' '}
              acknowledged as{' '}
              {state.view.receipt.result.status.replaceAll('_', ' ')} at version{' '}
              {state.view.receipt.result.version}. Plan version{' '}
              {state.view.receipt.result.planVersion}:{' '}
              {state.view.receipt.result.planStatus.replaceAll('_', ' ')}.
            </p>
          )}
          <OperationPlanFields
            operation={identity.operation}
            values={state.form}
            source={state.view.source}
            managers={state.view.managers}
            disabled={!editable}
            readOnly={readOnly || state.view.status !== 'draft'}
            change={change}
          />
          {!state.view.currentSource && (
            <p>
              No complete current execution plan source is available. The
              original preparation remains available for review.
            </p>
          )}
          {changed && (
            <p role="status">
              The current execution plan source or permission changed. Review
              this original before editing.
            </p>
          )}
          {invalid && (
            <p role="status">
              Review the original estimate, plan review and transition rules
              before queueing. Every unfinished value remains saved exactly as
              entered.
            </p>
          )}
          {!readOnly && state.view.status === 'draft' && (
            <button
              type="button"
              className="bos-btn bos-btn-primary"
              disabled={
                !editable ||
                waiting ||
                !canSubmitOperationPlan(state.view, selection, state.form)
              }
              onClick={() => {
                void run(async (own) => {
                  const { entry, current } = owned();
                  if (!canSubmitOperationPlan(entry.view, current, entry.form))
                    throw Error(
                      'Save and review the complete execution plan before queueing.',
                    );
                  await entry.session.submit();
                  entry.view = entry.session.view;
                  entry.message =
                    'The exact execution plan command is queued for Sync. No approval is final until its original server receipt is confirmed.';
                  publish(entry, own);
                });
              }}
            >
              Queue saved execution plan command
            </button>
          )}
          <button
            type="button"
            disabled={waiting || state.failed}
            onClick={() => {
              void run(async (own) => {
                await binding.current!.session.read();
                if (epoch.current !== own) return;
                const entry = binding.current!;
                entry.view = entry.session.view;
                entry.message = entry.view.message;
                publish(entry, own);
              }, true);
            }}
          >
            Read original execution plan status
          </button>
          {['sending', 'review'].includes(state.view.status) && (
            <button
              type="button"
              disabled={waiting || state.failed}
              onClick={() => {
                void run(async (own) => {
                  const entry = binding.current!;
                  await entry.session.checkReceipt();
                  if (epoch.current !== own) return;
                  entry.view = entry.session.view;
                  entry.message =
                    'Original receipt lookup requested. Read its status again after Sync confirms that exact command.';
                  publish(entry, own);
                }, true);
              }}
            >
              Check original execution plan receipt
            </button>
          )}
        </>
      )}
      {!readOnly && (
        <button
          type="button"
          disabled={waiting}
          onClick={() => {
            void run(async (own) => {
              const current = selected(),
                target =
                  current?.source.target ?? binding.current?.view?.target;
              if (!latest.current || !target) {
                await load(own);
                return;
              }
              const refreshed = await requestOperationPlanReview(
                identity.operation,
                identity.projectId,
                recordId,
                latest.current.organizationId,
                target,
              );
              if (epoch.current !== own) return;
              if (!refreshed) {
                const entry = binding.current;
                if (entry) {
                  entry.failed = true;
                  entry.message =
                    'The reviewed execution plan source changed. Reopen its saved command to compare the original and current values.';
                  publish(entry, own);
                } else
                  setState((s) => ({
                    ...s,
                    message:
                      'Reopen the current execution plan source after Sync.',
                  }));
                return;
              }
              await load(own);
            }, true);
          }}
        >
          Review current execution plan source
        </button>
      )}
      {state.failed && (
        <button
          type="button"
          disabled={waiting}
          onClick={() => {
            void run(load, true);
          }}
        >
          Reopen retained execution plan
        </button>
      )}
      {restartable &&
        state.view &&
        (state.view.canStartFresh || state.view.canStartCurrent) && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void run(async (own) => {
                const { entry, current } = owned();
                if (
                  !entry.view ||
                  !sameOperationPlanCurrent(entry.view, current)
                )
                  throw Error(
                    'Review the current execution plan source first.',
                  );
                await (entry.view.canStartFresh
                  ? entry.session.startFresh()
                  : entry.session.startCurrent());
                entry.view = entry.session.view;
                entry.form = entry.view.values ?? entry.view.currentValues;
                entry.copies = [];
                entry.historyLoaded = false;
                entry.next = null;
                entry.message =
                  'The original is archived. Review this new preparation before queueing.';
                publish(entry, own);
              });
            }}
          >
            {state.view.canStartFresh
              ? 'Archive unsent execution plan and start from current source'
              : 'Start from current execution plan source'}
          </button>
        )}
      {state.pending > 0 && (
        <p role="status">Saving execution plan details on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <details>
        <summary>Earlier execution plan preparations</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory();
            }}
          >
            Review earlier execution plan preparations
          </button>
        )}
        <OperationPlanHistoryList items={state.copies} />
        {state.historyLoaded && !state.copies.length && (
          <p>
            No earlier execution plan preparations are saved for this original.
          </p>
        )}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory(state.next!);
            }}
          >
            More earlier execution plan preparations
          </button>
        )}
      </details>
    </div>
  );
}
