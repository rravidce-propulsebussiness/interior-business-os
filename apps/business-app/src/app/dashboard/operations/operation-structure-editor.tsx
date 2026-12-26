'use client';
import type { OperationStructureRawForm } from './operation-structure-model';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  OperationStructureFields,
  OperationStructureRaw,
  OperationStructureSourceSummary,
} from './operation-structure-fields';
import {
  operationStructureCommand,
  operationStructurePhase,
  operationStructureTitle,
  parseOperationStructureRaw,
  selectOperationStructure,
  sameOperationStructureOriginalSource,
  operationStructureOriginalSource,
  sameOperationStructureTarget,
  type OperationStructureIndex,
} from './operation-structure-model';
import {
  canEditOperationStructure,
  canSubmitOperationStructure,
  operationStructureKey,
  sameOperationStructureCurrent,
  type OperationStructureHistory,
  type OperationStructureIdentity,
  type OperationStructureView,
} from './operation-structure-native';
import {
  openOperationStructureHistory,
  openOperationStructureSession,
  type OperationStructureSession,
} from './operation-structure-session';
import { requestOperationStructureReview } from './operation-structure-review';

export function OperationStructureHistoryList({
  items,
}: {
  items: OperationStructureHistory['items'];
}) {
  return (
    <div className="space-y-3">
      {items.map((copy) => (
        <article className="rounded border p-3" key={copy.id}>
          <h4>{operationStructurePhase(copy.status)}</h4>
          <p>
            Original record version {copy.target.recordVersion} · plan version{' '}
            {copy.target.planVersion}
          </p>
          <OperationStructureSourceSummary source={copy.source} original />
          <OperationStructureRaw values={copy.values} />
          {copy.receipt && (
            <p>
              Confirmed structure {copy.receipt.result.id} · version{' '}
              {copy.receipt.result.version}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}
type State = {
  view: OperationStructureView | null;
  form: OperationStructureRawForm | null;
  busy: boolean;
  pending: number;
  failed: boolean;
  message: string;
  copies: OperationStructureHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Binding = State & {
  session: OperationStructureSession;
  scope: string | null;
  serial: Promise<void>;
};
const empty = (): State => ({
  view: null,
  form: null,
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
    : 'This structure needs review. Its original preparation remains on this phone.';
export function OperationStructureEditor({
  identity,
  index,
  prepare = false,
  readOnly = false,
}: {
  identity: OperationStructureIdentity;
  index: OperationStructureIndex | null;
  prepare?: boolean;
  readOnly?: boolean;
}) {
  return (
    <BoundStructureEditor
      key={
        (index?.organizationId ?? '') + ':' + operationStructureKey(identity)
      }
      identity={identity}
      index={index}
      prepare={prepare}
      readOnly={readOnly}
    />
  );
}
function BoundStructureEditor({
  identity,
  index,
  prepare,
  readOnly,
}: {
  identity: OperationStructureIdentity;
  index: OperationStructureIndex | null;
  prepare: boolean;
  readOnly: boolean;
}) {
  const pinnedIdentity = useMemo(
    () => ({
      operation: identity.operation,
      projectId: identity.projectId,
      recordId: identity.recordId,
      planId: identity.planId,
      mode: identity.mode,
    }),
    [
      identity.operation,
      identity.projectId,
      identity.planId,
      identity.mode,
      identity.recordId,
    ],
  );
  const latest = useRef(index),
    epoch = useRef<object>({}),
    binding = useRef<Binding | null>(null),
    working = useRef(false);
  const historyReader = useRef<ReturnType<
    typeof openOperationStructureHistory
  > | null>(null);
  const [state, setState] = useState<State>(() => empty());
  const [scope, setScope] = useState<string | null>(null);
  const selection = selectOperationStructure(index, pinnedIdentity);
  const selected = () =>
    selectOperationStructure(latest.current, pinnedIdentity);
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
        ...empty(),
        message:
          'Current structure access changed. Reopen the current project before inspecting saved originals.',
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
      session = await openOperationStructureSession(identity);
    if (epoch.current !== own) {
      session.close();
      return;
    }
    const initialView = session.view;
    if (
      prepare &&
      !readOnly &&
      !initialView.values &&
      initialView.currentValues &&
      canEditOperationStructure(initialView, current)
    )
      await session.save(initialView.currentValues!);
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
        'Structure text stays on this phone. Queue the reviewed command explicitly when it is ready.',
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
        setState({ ...empty(), failed: true, message: explain(error) });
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
        'Review the saved structure against its complete current source before changing it.',
      );
    return { entry, current };
  };
  const change = (value: OperationStructureRawForm) => {
    try {
      const { entry, current } = owned();
      if (
        readOnly ||
        working.current ||
        entry.busy ||
        !canEditOperationStructure(entry.view, current)
      )
        return;
      const raw = parseOperationStructureRaw(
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
              'The structure source changed while text was saving. Keep the visible text and reopen its retained copy.',
            );
          await entry.session.save(raw);
          if (epoch.current !== own) return;
          entry.view = entry.session.view;
          entry.message =
            'Structure details saved on this phone. Queue this command explicitly when ready.';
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
      historyReader.current ??= openOperationStructureHistory(identity);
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
    canEditOperationStructure(state.view, selection);
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !changed &&
    selection?.submit &&
    state.view &&
    sameOperationStructureCurrent(state.view, selection);
  const invalid =
    state.view?.status === 'draft' &&
    state.view.values &&
    state.form &&
    !operationStructureCommand(
      identity.operation,
      identity.projectId,
      state.view.target,
      state.form,
      state.view.currentSource ?? undefined,
      state.view.currentChoices,
    );
  return (
    <div
      className="space-y-4 rounded border p-4"
      aria-label="Saved structure command"
      data-structure-record={identity.recordId}
    >
      <h3>{operationStructureTitle(identity.operation)}</h3>
      {!state.view && (
        <button
          type="button"
          className="bos-btn bos-btn-secondary"
          disabled={waiting}
          onClick={() => {
            void run(load, true);
          }}
        >
          {prepare && identity.mode === 'creation'
            ? 'Open independent structure preparation'
            : 'Open saved structure command'}
        </button>
      )}
      {state.view && (
        <>
          <p>
            <strong>{operationStructurePhase(state.view.status)}</strong>
          </p>
          <OperationStructureSourceSummary
            source={state.view.source}
            original
          />
          {!readOnly &&
            index?.access.executionView &&
            state.view.currentSource &&
            (state.view.conflict ||
              !sameOperationStructureTarget(
                state.view.target,
                state.view.currentSource.target,
              ) ||
              !sameOperationStructureOriginalSource(
                state.view.source,
                operationStructureOriginalSource(state.view.currentSource),
              )) && (
              <details>
                <summary>Current structure source for comparison</summary>
                <OperationStructureSourceSummary
                  source={state.view.currentSource}
                  choices={state.view.currentChoices}
                />
              </details>
            )}
          {state.view.receipt && (
            <p role="status">
              Original structure record {state.view.receipt.result.id} confirmed
              at version {state.view.receipt.result.version}. Plan version{' '}
              {state.view.receipt.result.planVersion} and revision version{' '}
              {state.view.receipt.result.revisionVersion} remain unchanged.
            </p>
          )}
          {state.form && (
            <OperationStructureFields
              operation={identity.operation}
              values={state.form}
              source={{ ...state.view.source, target: state.view.target }}
              choices={editable ? state.view.currentChoices : undefined}
              contractId={
                editable ? state.view.currentSource?.plan.contractId : undefined
              }
              keptReferences={
                editable ? state.view.currentSource?.keptReferences : undefined
              }
              disabled={!editable}
              readOnly={readOnly || !editable || state.view.status !== 'draft'}
              change={change}
            />
          )}
          {!state.view.currentSource && (
            <p>
              No complete current structure source is available. The original
              preparation remains available for review.
            </p>
          )}
          {changed && (
            <p role="status">
              The current structure source or permission changed. Review this
              original before editing.
            </p>
          )}
          {invalid && (
            <p role="status">
              Review effective dates, reference eligibility and dependency rules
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
                !state.form ||
                !canSubmitOperationStructure(state.view, selection, state.form)
              }
              onClick={() => {
                void run(async (own) => {
                  const { entry, current } = owned();
                  if (
                    !entry.form ||
                    !canSubmitOperationStructure(
                      entry.view,
                      current,
                      entry.form,
                    )
                  )
                    throw Error(
                      'Save and review the complete structure before queueing.',
                    );
                  await entry.session.submit();
                  entry.view = entry.session.view;
                  entry.message =
                    'The exact structure command is queued for Sync. The change is confirmed only by its original server receipt.';
                  publish(entry, own);
                });
              }}
            >
              Queue saved structure command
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
            Read original structure status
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
              Check original structure receipt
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
              const refreshed = await requestOperationStructureReview(
                pinnedIdentity,
                latest.current.organizationId,
                target,
              );
              if (epoch.current !== own) return;
              if (!refreshed) {
                const entry = binding.current;
                if (entry) {
                  entry.failed = true;
                  entry.message =
                    'The reviewed structure source changed. Reopen its saved command to compare the original and current values.';
                  publish(entry, own);
                } else
                  setState((s) => ({
                    ...s,
                    message: 'Reopen the current structure source after Sync.',
                  }));
                return;
              }
              await load(own);
            }, true);
          }}
        >
          Review current structure source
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
          Reopen retained structure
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
                  !sameOperationStructureCurrent(entry.view, current)
                )
                  throw Error('Review the current structure source first.');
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
              ? 'Archive unsent structure and start from current source'
              : 'Start from current structure source'}
          </button>
        )}
      {state.pending > 0 && (
        <p role="status">Saving structure details on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <details>
        <summary>Earlier structure preparations</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory();
            }}
          >
            Review earlier structure preparations
          </button>
        )}
        <OperationStructureHistoryList items={state.copies} />
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier structure preparations are saved for this original.</p>
        )}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory(state.next!);
            }}
          >
            More earlier structure preparations
          </button>
        )}
      </details>
    </div>
  );
}
