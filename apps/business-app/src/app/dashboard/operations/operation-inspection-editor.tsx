'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  OperationInspectionFields,
  OperationInspectionRaw,
  OperationInspectionSourceSummary,
} from './operation-inspection-fields';
import {
  operationInspectionKey,
  operationInspectionIdentitySchema,
  operationInspectionPhase,
  operationInspectionSubmission,
  operationInspectionTitle,
  parseOperationInspectionRaw,
  sameOperationInspectionReview,
} from './operation-inspection-model';
import {
  canEditOperationInspection,
  canSubmitOperationInspection,
  sameOperationInspectionCurrent,
  sameOperationInspectionReadScope,
  type OperationInspectionHistory,
  type OperationInspectionView,
} from './operation-inspection-native';
import {
  openOperationInspectionHistory,
  openOperationInspectionSession,
  type OperationInspectionSession,
} from './operation-inspection-session';
import { requestOperationInspectionReview } from './operation-inspection-review';
import type {
  OperationInspectionContext,
  OperationInspectionForm,
  OperationInspectionIdentity,
} from './operation-inspection-types';

export function OperationInspectionHistoryList({
  items,
}: {
  items: OperationInspectionHistory['items'];
}) {
  return (
    <div className="space-y-3">
      {items.map((copy) => (
        <article className="space-y-3 rounded border p-3" key={copy.id}>
          <h4>{operationInspectionPhase(copy.status)}</h4>
          <p>
            {copy.target
              ? 'Original inspection version ' + copy.target.version
              : 'Unfinished inspection preparation'}
          </p>
          <OperationInspectionSourceSummary source={copy.review} original />
          <OperationInspectionRaw values={copy.values} />
          {copy.receipt && (
            <p>
              Confirmed inspection {copy.receipt.result.record.number} ·{' '}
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
  view: OperationInspectionView | null;
  form: OperationInspectionForm | null;
  busy: boolean;
  pending: number;
  failed: boolean;
  message: string;
  copies: OperationInspectionHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Binding = State & {
  session: OperationInspectionSession;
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
    : 'This inspection needs review. Its raw preparation remains retained.';

export function OperationInspectionEditor({
  identity,
  index,
  prepare = false,
  readOnly = false,
  predecessorId = null,
}: {
  identity: OperationInspectionIdentity;
  index: OperationInspectionContext | null;
  prepare?: boolean;
  readOnly?: boolean;
  predecessorId?: string | null;
}) {
  return (
    <BoundInspectionEditor
      key={
        (index?.organizationId ?? '') + ':' + operationInspectionKey(identity)
      }
      identity={identity}
      index={index}
      prepare={prepare}
      readOnly={readOnly}
      predecessorId={predecessorId}
    />
  );
}

function BoundInspectionEditor({
  identity,
  index,
  prepare,
  readOnly,
  predecessorId,
}: {
  identity: OperationInspectionIdentity;
  index: OperationInspectionContext | null;
  prepare: boolean;
  readOnly: boolean;
  predecessorId: string | null;
}) {
  const pinnedIdentity = useMemo(
      () =>
        operationInspectionIdentitySchema.parse({
          operation: identity.operation,
          projectId: identity.projectId,
          mode: identity.mode,
          recordId: identity.recordId,
        }),
      [
        identity.operation,
        identity.projectId,
        identity.mode,
        identity.recordId,
      ],
    ),
    latest = useRef(index),
    epoch = useRef<object>({}),
    binding = useRef<Binding | null>(null),
    working = useRef(false),
    historyReader = useRef<ReturnType<
      typeof openOperationInspectionHistory
    > | null>(null);
  const [state, setState] = useState<State>(() => empty());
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
      },
      revoke = () => {
        close();
        setState({
          ...empty(),
          message:
            'Current inspection access changed. Reopen the project before reading its retained originals.',
        });
      };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      close();
      window.removeEventListener('business-access-revoked', revoke);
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
    const session = await openOperationInspectionSession(pinnedIdentity);
    if (epoch.current !== own) {
      session.close();
      return;
    }
    const initial = session.view;
    if (
      prepare &&
      !readOnly &&
      !initial.values &&
      initial.currentValues &&
      canEditOperationInspection(initial, latest.current)
    ) {
      const seed = structuredClone(initial.currentValues);
      if (
        identity.mode === 'creation' &&
        predecessorId &&
        'predecessor_id' in seed
      )
        seed.predecessor_id = predecessorId;
      await session.save(seed);
    }
    if (epoch.current !== own) {
      session.close();
      return;
    }
    binding.current?.session.close();
    historyReader.current?.close();
    historyReader.current = null;
    const view = session.view,
      entry: Binding = {
        ...empty(),
        session,
        serial: Promise.resolve(),
        view,
        form: view.values ?? view.currentValues,
        message:
          view.message ||
          'Inspection fields stay on this phone. Capture the selected source and queue the complete command when ready.',
      };
    binding.current = entry;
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
    } else setState((prior) => ({ ...prior, busy: true, message: '' }));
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
      } else if (entry && binding.current === entry) {
        entry.failed = true;
        entry.message = explain(error);
        publish(entry, own);
      } else
        setState((prior) => ({
          ...prior,
          failed: true,
          message: explain(error),
        }));
    } finally {
      if (epoch.current === own) {
        working.current = false;
        if (entry && binding.current === entry) {
          entry.busy = false;
          publish(entry, own);
        } else setState((prior) => ({ ...prior, busy: false }));
      }
    }
  };
  const owned = (authoring = false) => {
    const entry = binding.current;
    if (
      !entry ||
      !entry.view ||
      entry.failed ||
      !sameOperationInspectionReadScope(entry.view, latest.current) ||
      (authoring && !sameOperationInspectionCurrent(entry.view, latest.current))
    )
      throw Error(
        'Review the inspection against its current source before changing the retained preparation.',
      );
    return entry;
  };
  const change = (value: OperationInspectionForm) => {
    try {
      const entry = owned();
      if (
        readOnly ||
        working.current ||
        entry.busy ||
        !canEditOperationInspection(entry.view, latest.current)
      )
        return;
      const raw = parseOperationInspectionRaw(
        identity.operation,
        structuredClone(value),
      );
      if (!raw)
        throw Error(
          'These raw fields exceed the retained inspection preparation limit. The earlier saved values remain available.',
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
            !entry.view ||
            !sameOperationInspectionReadScope(entry.view, latest.current)
          )
            throw Error(
              'The current inspection source changed while fields were saving. Reopen the retained original before continuing.',
            );
          await entry.session.save(raw);
          if (epoch.current !== own) return;
          entry.view = entry.session.view;
          entry.message =
            'Inspection fields saved on this phone. The earlier source review stays unchanged until you capture a new review.';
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
      setState((prior) => ({
        ...prior,
        failed: true,
        message: explain(error),
      }));
    }
  };
  const loadHistory = (cursor?: string) =>
    run(async (own) => {
      const entry = binding.current;
      historyReader.current ??= openOperationInspectionHistory(identity);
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
        setState((prior) => ({
          ...prior,
          copies: cursor ? [...prior.copies, ...page.items] : page.items,
          next: page.nextCursor,
          historyLoaded: true,
        }));
    }, true);
  const waiting = state.busy || state.pending > 0,
    changed =
      !!state.view &&
      !!index &&
      !sameOperationInspectionCurrent(state.view, index),
    editable =
      !readOnly &&
      !state.busy &&
      !state.failed &&
      canEditOperationInspection(state.view, index),
    record =
      index?.records.find((entry) => entry.record.id === identity.recordId)
        ?.record ?? null;
  let invalid = '';
  if (state.view?.status === 'draft' && state.form) {
    try {
      operationInspectionSubmission(identity, state.form, state.view.review);
    } catch (error) {
      invalid = explain(error);
    }
  }
  return (
    <div
      className="space-y-4 rounded border p-4"
      aria-label="Saved inspection command"
      data-inspection-record={identity.recordId}
    >
      <h3>{operationInspectionTitle(identity.operation)}</h3>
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
            ? 'Open independent inspection preparation'
            : 'Open saved inspection command'}
        </button>
      )}
      {state.view && (
        <>
          <p>
            <strong>{operationInspectionPhase(state.view.status)}</strong>
          </p>
          <OperationInspectionSourceSummary
            source={state.view.review}
            original
          />
          {!readOnly &&
            state.view.currentReview &&
            !sameOperationInspectionReview(
              state.view.review,
              state.view.currentReview,
            ) && (
              <details open>
                <summary>Current selected inspection source for review</summary>
                <OperationInspectionSourceSummary
                  source={state.view.currentReview}
                />
              </details>
            )}
          {state.view.receipt && (
            <p role="status">
              Original inspection {state.view.receipt.result.record.number}{' '}
              confirmed as{' '}
              {state.view.receipt.result.status.replaceAll('_', ' ')} at version{' '}
              {state.view.receipt.result.version}.
            </p>
          )}
          {state.form && (
            <OperationInspectionFields
              operation={identity.operation}
              values={state.form}
              review={state.view.review}
              record={record}
              choices={editable ? index?.choices : undefined}
              disabled={!editable}
              readOnly={readOnly || !editable || state.view.status !== 'draft'}
              change={change}
            />
          )}
          {!state.view.currentReview && (
            <p>
              No complete current authoring source is available. The original
              preparation remains available for review.
            </p>
          )}
          {changed && (
            <p role="status">
              The current inspection source or permission changed. Raw fields
              remain saved; review the current source before queueing.
            </p>
          )}
          {invalid && (
            <p role="status">
              {invalid} Every unfinished value remains saved as entered.
            </p>
          )}
          {!readOnly && state.view.status === 'draft' && (
            <>
              <button
                type="button"
                disabled={
                  !editable ||
                  waiting ||
                  !state.view.canReview ||
                  !sameOperationInspectionCurrent(state.view, index)
                }
                onClick={() => {
                  void run(async (own) => {
                    const entry = owned(true);
                    await entry.session.review();
                    entry.view = entry.session.view;
                    entry.copies = [];
                    entry.next = null;
                    entry.historyLoaded = false;
                    entry.message =
                      'The selected inspection source was captured. Raw fields are unchanged and the preceding preparation is retained in history.';
                    publish(entry, own);
                  });
                }}
              >
                Capture reviewed inspection source
              </button>
              <button
                type="button"
                className="bos-btn bos-btn-primary"
                disabled={
                  !editable ||
                  waiting ||
                  !state.form ||
                  !canSubmitOperationInspection(state.view, index, state.form)
                }
                onClick={() => {
                  void run(async (own) => {
                    const entry = owned(true);
                    if (
                      !entry.form ||
                      !canSubmitOperationInspection(
                        entry.view,
                        latest.current,
                        entry.form,
                      )
                    )
                      throw Error(
                        'Save and review the complete inspection before queueing.',
                      );
                    await entry.session.submit();
                    entry.view = entry.session.view;
                    entry.message =
                      'The exact inspection command is queued for Sync. Only its original server receipt confirms the outcome.';
                    publish(entry, own);
                  });
                }}
              >
                Queue saved inspection command
              </button>
            </>
          )}
          <button
            type="button"
            disabled={waiting || state.failed}
            onClick={() => {
              void run(async (own) => {
                const entry = binding.current!;
                await entry.session.read();
                if (epoch.current !== own) return;
                entry.view = entry.session.view;
                entry.message = entry.view.message;
                publish(entry, own);
              }, true);
            }}
          >
            Read original inspection status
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
                    'Original receipt lookup requested. Read its status after Sync confirms that exact command.';
                  publish(entry, own);
                }, true);
              }}
            >
              Check original inspection receipt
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
              if (!latest.current) {
                await load(own);
                return;
              }
              const target =
                  binding.current?.view?.currentTarget ??
                  binding.current?.view?.target ??
                  null,
                refreshed = await requestOperationInspectionReview(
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
                    'The reviewed source changed. Reopen the retained inspection to compare its original and current values.';
                  publish(entry, own);
                } else
                  setState((prior) => ({
                    ...prior,
                    message: 'Reopen the current inspection source after Sync.',
                  }));
                return;
              }
              await load(own);
            }, true);
          }}
        >
          Review current inspection source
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
          Reopen retained inspection
        </button>
      )}
      {!readOnly &&
        !state.failed &&
        !changed &&
        state.view?.canStartCurrent && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void run(async (own) => {
                const entry = owned(true);
                await entry.session.startCurrent();
                entry.view = entry.session.view;
                entry.form = entry.view.values ?? entry.view.currentValues;
                entry.copies = [];
                entry.historyLoaded = false;
                entry.next = null;
                entry.message =
                  'The acknowledged original is archived. Review this new inspection preparation before queueing.';
                publish(entry, own);
              });
            }}
          >
            Start from current inspection source
          </button>
        )}
      {state.pending > 0 && (
        <p role="status">Saving inspection fields on this phone…</p>
      )}
      {state.view?.message && state.view.message !== state.message && (
        <p role="status">{state.view.message}</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <details>
        <summary>Earlier inspection preparations</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory();
            }}
          >
            Review earlier inspection preparations
          </button>
        )}
        <OperationInspectionHistoryList items={state.copies} />
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier inspection preparations are saved for this original.</p>
        )}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory(state.next!);
            }}
          >
            More earlier inspection preparations
          </button>
        )}
      </details>
    </div>
  );
}
