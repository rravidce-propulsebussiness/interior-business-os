'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  OperationWorkOrderFields,
  OperationWorkOrderRaw,
  OperationWorkOrderSourceSummary,
} from './operation-work-order-fields';
import { newOperationWorkOrderForm } from './operation-work-order-schema';
import {
  operationWorkOrderCommand,
  operationWorkOrderPhase,
  operationWorkOrderTitle,
  parseOperationWorkOrderForm,
  selectOperationWorkOrder,
  type OperationWorkOrderIndex,
} from './operation-work-order-model';
import {
  canEditOperationWorkOrder,
  canSubmitOperationWorkOrder,
  operationWorkOrderKey,
  sameOperationWorkOrderCurrent,
  type OperationWorkOrderHistory,
  type OperationWorkOrderIdentity,
  type OperationWorkOrderView,
} from './operation-work-order-native';
import {
  openOperationWorkOrderHistory,
  openOperationWorkOrderSession,
  type OperationWorkOrderSession,
} from './operation-work-order-session';
import { requestOperationWorkOrderReview } from './operation-work-order-review';
import type { OperationWorkOrderForm } from './operation-work-order-types';

export function OperationWorkOrderHistoryList({
  items,
}: {
  items: OperationWorkOrderHistory['items'];
}) {
  return (
    <div className="space-y-3">
      {items.map((copy) => (
        <article className="rounded border p-3" key={copy.id}>
          <h4>{operationWorkOrderPhase(copy.status)}</h4>
          <p>
            Original version {copy.target.version} ·{' '}
            {copy.target.targetId ?? 'Independent work order preparation'}
          </p>
          <OperationWorkOrderRaw values={copy.values} />
          {copy.receipt && (
            <p>
              Confirmed work order {copy.receipt.result.id} ·{' '}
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
  view: OperationWorkOrderView | null;
  form: OperationWorkOrderForm;
  busy: boolean;
  pending: number;
  failed: boolean;
  message: string;
  copies: OperationWorkOrderHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Binding = State & {
  session: OperationWorkOrderSession;
  scope: string | null;
  serial: Promise<void>;
};
const empty = (identity: OperationWorkOrderIdentity): State => ({
  view: null,
  form: newOperationWorkOrderForm(identity.operation),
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
    : 'This work order needs review. Its original preparation remains on this phone.';
export function OperationWorkOrderEditor({
  identity,
  index,
  prepare = false,
  readOnly = false,
}: {
  identity: OperationWorkOrderIdentity;
  index: OperationWorkOrderIndex | null;
  prepare?: boolean;
  readOnly?: boolean;
}) {
  return (
    <BoundWorkOrderEditor
      key={
        (index?.organizationId ?? '') + ':' + operationWorkOrderKey(identity)
      }
      identity={identity}
      index={index}
      prepare={prepare}
      readOnly={readOnly}
    />
  );
}
function BoundWorkOrderEditor({
  identity,
  index,
  prepare,
  readOnly,
}: {
  identity: OperationWorkOrderIdentity;
  index: OperationWorkOrderIndex | null;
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
    typeof openOperationWorkOrderHistory
  > | null>(null);
  const [state, setState] = useState<State>(() => empty(identity));
  const [scope, setScope] = useState<string | null>(null);
  const targetId =
    identity.operation === 'work_order_create' ? null : identity.recordId;
  const selection = selectOperationWorkOrder(
    index,
    identity.operation,
    targetId,
  );
  const selected = () =>
    selectOperationWorkOrder(latest.current, identity.operation, targetId);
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
          'Current work order access changed. Reopen the current project before inspecting saved originals.',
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
      session = await openOperationWorkOrderSession(identity);
    if (epoch.current !== own) {
      session.close();
      return;
    }
    if (
      prepare &&
      !readOnly &&
      !session.view.values &&
      canEditOperationWorkOrder(session.view, current)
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
        'Work order text stays on this phone. Queue the reviewed command explicitly when it is ready.',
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
        'Review the saved work order against its complete current source before changing it.',
      );
    return { entry, current };
  };
  const change = (value: OperationWorkOrderForm) => {
    try {
      const { entry, current } = owned();
      if (
        readOnly ||
        working.current ||
        entry.busy ||
        !canEditOperationWorkOrder(entry.view, current)
      )
        return;
      const raw = parseOperationWorkOrderForm(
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
              'The work order source changed while text was saving. Keep the visible text and reopen its retained copy.',
            );
          await entry.session.save(raw);
          if (epoch.current !== own) return;
          entry.view = entry.session.view;
          entry.message =
            'Work order details saved on this phone. Queue this command explicitly when ready.';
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
      historyReader.current ??= openOperationWorkOrderHistory(identity);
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
    canEditOperationWorkOrder(state.view, selection);
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !changed &&
    selection?.submit &&
    state.view &&
    sameOperationWorkOrderCurrent(state.view, selection);
  const invalid =
    state.view?.status === 'draft' &&
    state.view.values &&
    !operationWorkOrderCommand(
      identity.operation,
      identity.projectId,
      state.view.target,
      state.form,
      state.view.source,
      state.view.choices,
    );
  return (
    <div
      className="space-y-4 rounded border p-4"
      aria-label="Saved work order command"
      data-request-record={identity.recordId}
    >
      <h3>{operationWorkOrderTitle(identity.operation)}</h3>
      {!state.view && (
        <button
          type="button"
          className="bos-btn bos-btn-secondary"
          disabled={waiting}
          onClick={() => {
            void run(load, true);
          }}
        >
          {prepare && identity.operation === 'work_order_create'
            ? 'Open independent work order preparation'
            : 'Open saved work order command'}
        </button>
      )}
      {state.view && (
        <>
          <p>
            <strong>{operationWorkOrderPhase(state.view.status)}</strong>
          </p>
          <OperationWorkOrderSourceSummary
            source={state.view.source}
            choices={state.view.choices}
          />
          {state.view.receipt && (
            <p role="status">
              Original work order {state.view.receipt.result.id} acknowledged as{' '}
              {state.view.receipt.result.status.replaceAll('_', ' ')} at version{' '}
              {state.view.receipt.result.version}. Approval and stock issue
              follow their separate server rules.
            </p>
          )}
          <OperationWorkOrderFields
            operation={identity.operation}
            values={state.form}
            source={state.view.source}
            choices={state.view.choices}
            disabled={!editable}
            readOnly={readOnly || state.view.status !== 'draft'}
            change={change}
          />
          {!state.view.currentSource && (
            <p>
              No complete current work order source is available. The original
              preparation remains available for review.
            </p>
          )}
          {changed && (
            <p role="status">
              The current work order source or permission changed. Review this
              original before editing.
            </p>
          )}
          {invalid && (
            <p role="status">
              Complete the required choices, reason and quantities before
              queueing. Every unfinished value remains saved exactly as entered.
            </p>
          )}
          {!readOnly && state.view.status === 'draft' && (
            <button
              type="button"
              className="bos-btn bos-btn-primary"
              disabled={
                !editable ||
                waiting ||
                !canSubmitOperationWorkOrder(state.view, selection, state.form)
              }
              onClick={() => {
                void run(async (own) => {
                  const { entry, current } = owned();
                  if (
                    !canSubmitOperationWorkOrder(
                      entry.view,
                      current,
                      entry.form,
                    )
                  )
                    throw Error(
                      'Save and review the complete work order before queueing.',
                    );
                  await entry.session.submit();
                  entry.view = entry.session.view;
                  entry.message =
                    'The exact work order command is queued for Sync. No approval is final until its original server receipt is confirmed.';
                  publish(entry, own);
                });
              }}
            >
              Queue saved work order command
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
            Read original work order status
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
              Check original work order receipt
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
              const refreshed = await requestOperationWorkOrderReview(
                identity.operation,
                identity.projectId,
                targetId,
                latest.current.organizationId,
                target,
              );
              if (epoch.current !== own) return;
              if (!refreshed) {
                const entry = binding.current;
                if (entry) {
                  entry.failed = true;
                  entry.message =
                    'The reviewed work order source changed. Reopen its saved command to compare the original and current values.';
                  publish(entry, own);
                } else
                  setState((s) => ({
                    ...s,
                    message: 'Reopen the current work order source after Sync.',
                  }));
                return;
              }
              await load(own);
            }, true);
          }}
        >
          Review current work order source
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
          Reopen retained work order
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
                  !sameOperationWorkOrderCurrent(entry.view, current)
                )
                  throw Error('Review the current work order source first.');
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
              ? 'Archive unsent work order and start from current source'
              : 'Start from current work order source'}
          </button>
        )}
      {state.pending > 0 && (
        <p role="status">Saving work order details on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <details>
        <summary>Earlier work order preparations</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory();
            }}
          >
            Review earlier work order preparations
          </button>
        )}
        <OperationWorkOrderHistoryList items={state.copies} />
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier work order preparations are saved for this original.</p>
        )}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory(state.next!);
            }}
          >
            More earlier work order preparations
          </button>
        )}
      </details>
    </div>
  );
}
