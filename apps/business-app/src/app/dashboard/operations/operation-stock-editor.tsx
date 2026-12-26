'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  OperationStockFields,
  OperationStockRaw,
  OperationStockSourceSummary,
  operationStockRequiredFieldsMessage,
} from './operation-stock-fields';
import {
  operationStockKey,
  operationStockIdentitySchema,
  operationStockPhase,
  operationStockSubmission,
  operationStockTitle,
  parseOperationStockRaw,
  sameOperationStockReview,
} from './operation-stock-model';
import {
  canEditOperationStock,
  canSubmitOperationStock,
  sameOperationStockCurrent,
  sameOperationStockReadScope,
  type OperationStockHistory,
  type OperationStockView,
} from './operation-stock-native';
import {
  openOperationStockHistory,
  openOperationStockSession,
  type OperationStockSession,
} from './operation-stock-session';
import { requestOperationStockReview } from './operation-stock-review';
import {
  isOperationStockUsageAction,
  matchesOperationStockUsage,
  validOperationStockUsageSeed,
  type OperationStockUsageSeed,
} from './operation-stock-usage-model';
import { operationStockLink } from './operation-stock-review';
import type {
  OperationStockContext,
  OperationStockForm,
  OperationStockIdentity,
} from './operation-stock-types';

export function OperationStockHistoryList({
  items,
}: {
  items: OperationStockHistory['items'];
}) {
  return (
    <div className="space-y-3">
      {items.map((copy) => (
        <article className="space-y-3 rounded border p-3" key={copy.id}>
          <h4>{operationStockPhase(copy.status)}</h4>
          <p>
            {copy.target
              ? 'Original reviewed stock movement'
              : 'Unfinished stock preparation'}
          </p>
          <OperationStockSourceSummary source={copy.review} original />
          <OperationStockRaw values={copy.values} />
          {copy.receipt && (
            <p>
              Confirmed stock {copy.receipt.result.record.number} ·{' '}
              {copy.receipt.result.kind.replaceAll('_', ' ')}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}

type State = {
  view: OperationStockView | null;
  form: OperationStockForm | null;
  busy: boolean;
  pending: number;
  failed: boolean;
  message: string;
  copies: OperationStockHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Binding = State & {
  session: OperationStockSession;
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
    : 'This stock needs review. Its raw preparation remains retained.';

export function OperationStockEditor({
  identity,
  index,
  prepare = false,
  readOnly = false,
  seed = null,
}: {
  identity: OperationStockIdentity;
  index: OperationStockContext | null;
  prepare?: boolean;
  readOnly?: boolean;
  seed?: OperationStockUsageSeed | null;
}) {
  return (
    <BoundStockEditor
      key={
        (index?.organizationId ?? '') +
        ':' +
        operationStockKey(identity) +
        ':' +
        (seed?.lotId ?? '') +
        ':' +
        (seed?.sourceLocationId ?? '')
      }
      identity={identity}
      index={index}
      prepare={prepare}
      readOnly={readOnly}
      seed={seed}
    />
  );
}

function BoundStockEditor({
  identity,
  index,
  prepare,
  readOnly,
  seed,
}: {
  identity: OperationStockIdentity;
  index: OperationStockContext | null;
  prepare: boolean;
  readOnly: boolean;
  seed: OperationStockUsageSeed | null;
}) {
  const pinnedIdentity = useMemo(
      () =>
        operationStockIdentitySchema.parse({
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
    historyReader = useRef<ReturnType<typeof openOperationStockHistory> | null>(
      null,
    );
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
            'Current stock access changed. Reopen the project before reading its retained originals.',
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
    const session = await openOperationStockSession(pinnedIdentity);
    if (epoch.current !== own) {
      session.close();
      return;
    }
    const initial = session.view;
    if (
      seed &&
      (!validOperationStockUsageSeed(seed) ||
        identity.projectId !== seed.projectId ||
        !isOperationStockUsageAction(identity.operation) ||
        (initial.values &&
          !matchesOperationStockUsage(identity, initial.values, seed)))
    ) {
      session.close();
      throw Error(
        'This saved movement has other fields or belongs to another balance. Open its full stock form to inspect the exact original.',
      );
    }
    if (
      prepare &&
      !readOnly &&
      !initial.values &&
      initial.currentValues &&
      canEditOperationStock(initial, latest.current)
    ) {
      const values = structuredClone(initial.currentValues);
      if (seed && 'lot_id' in values && 'source_location_id' in values) {
        values.lot_id = seed.lotId;
        values.source_location_id = seed.sourceLocationId;
      }
      await session.save(values);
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
          'Stock fields stay on this phone. Capture the selected source and queue the complete command when ready.',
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
      !sameOperationStockReadScope(entry.view, latest.current) ||
      (authoring && !sameOperationStockCurrent(entry.view, latest.current))
    )
      throw Error(
        'Review the stock against its current source before changing the retained preparation.',
      );
    return entry;
  };
  const change = (value: OperationStockForm) => {
    try {
      const entry = owned();
      if (
        readOnly ||
        working.current ||
        entry.busy ||
        !canEditOperationStock(entry.view, latest.current)
      )
        return;
      const raw = parseOperationStockRaw(
        identity.operation,
        structuredClone(value),
      );
      if (!raw)
        throw Error(
          'These raw fields exceed the retained stock preparation limit. The earlier saved values remain available.',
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
            !sameOperationStockReadScope(entry.view, latest.current)
          )
            throw Error(
              'The current stock source changed while fields were saving. Reopen the retained original before continuing.',
            );
          await entry.session.save(raw);
          if (epoch.current !== own) return;
          entry.view = entry.session.view;
          entry.message =
            'Stock fields saved on this phone. The earlier source review stays unchanged until you capture a new review.';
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
      historyReader.current ??= openOperationStockHistory(identity);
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
      !!state.view && !!index && !sameOperationStockCurrent(state.view, index),
    editable =
      !readOnly &&
      !state.busy &&
      !state.failed &&
      canEditOperationStock(state.view, index);
  let invalid = '';
  if (state.view?.status === 'draft' && state.form) {
    try {
      operationStockSubmission(identity, state.form, state.view.review);
      invalid = operationStockRequiredFieldsMessage(
        identity.operation,
        state.form,
      );
    } catch (error) {
      invalid = explain(error);
    }
  }
  return (
    <div
      className="space-y-4 rounded border p-4"
      aria-label="Saved stock command"
      data-stock-record={identity.recordId}
    >
      <h3>{operationStockTitle(identity.operation)}</h3>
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
            ? 'Open independent stock preparation'
            : 'Open saved stock command'}
        </button>
      )}
      {state.view && (
        <>
          <p>
            <strong>{operationStockPhase(state.view.status)}</strong>
          </p>
          <OperationStockSourceSummary source={state.view.review} original />
          {!readOnly &&
            state.view.currentReview &&
            !sameOperationStockReview(
              state.view.review,
              state.view.currentReview,
            ) && (
              <details open>
                <summary>Current selected stock source for review</summary>
                <OperationStockSourceSummary
                  source={state.view.currentReview}
                />
              </details>
            )}
          {state.view.receipt && (
            <p role="status">
              Original stock {state.view.receipt.result.record.number} confirmed
              as {state.view.receipt.result.kind.replaceAll('_', ' ')}.
            </p>
          )}
          {state.form && (
            <OperationStockFields
              operation={identity.operation}
              values={state.form}
              review={state.view.review}
              usage={seed !== null}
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
              The current stock source or permission changed. Raw fields remain
              saved; review the current source before queueing.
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
                  !sameOperationStockCurrent(state.view, index)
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
                      'The selected stock source was captured. Raw fields are unchanged and the preceding preparation is retained in history.';
                    publish(entry, own);
                  });
                }}
              >
                Capture reviewed stock source
              </button>
              <button
                type="button"
                className="bos-btn bos-btn-primary"
                disabled={
                  !editable ||
                  waiting ||
                  !state.form ||
                  Boolean(
                    state.form &&
                    operationStockRequiredFieldsMessage(
                      identity.operation,
                      state.form,
                    ),
                  ) ||
                  !canSubmitOperationStock(state.view, index, state.form)
                }
                onClick={() => {
                  void run(async (own) => {
                    const entry = owned(true);
                    if (
                      !entry.form ||
                      Boolean(
                        entry.form &&
                        operationStockRequiredFieldsMessage(
                          identity.operation,
                          entry.form,
                        ),
                      ) ||
                      !canSubmitOperationStock(
                        entry.view,
                        latest.current,
                        entry.form,
                      )
                    )
                      throw Error(
                        'Save and review the complete stock before queueing.',
                      );
                    await entry.session.submit();
                    entry.view = entry.session.view;
                    entry.message =
                      'The exact stock command is queued for Sync. Only its original server receipt confirms the outcome.';
                    publish(entry, own);
                  });
                }}
              >
                Queue saved stock command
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
            Read original stock status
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
              Check original stock receipt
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
                refreshed = await requestOperationStockReview(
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
                    'The reviewed source changed. Reopen the retained stock to compare its original and current values.';
                  publish(entry, own);
                } else
                  setState((prior) => ({
                    ...prior,
                    message: 'Reopen the current stock source after Sync.',
                  }));
                return;
              }
              await load(own);
            }, true);
          }}
        >
          Review current stock source
        </button>
      )}
      {state.failed && seed && (
        <a href={operationStockLink(identity)}>
          Open full saved stock movement
        </a>
      )}
      {state.failed && (
        <button
          type="button"
          disabled={waiting}
          onClick={() => {
            void run(load, true);
          }}
        >
          Reopen retained stock
        </button>
      )}
      {state.pending > 0 && (
        <p role="status">Saving stock fields on this phone…</p>
      )}
      {state.view?.message && state.view.message !== state.message && (
        <p role="status">{state.view.message}</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <details>
        <summary>Earlier stock preparations</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory();
            }}
          >
            Review earlier stock preparations
          </button>
        )}
        <OperationStockHistoryList items={state.copies} />
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier stock preparations are saved for this original.</p>
        )}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory(state.next!);
            }}
          >
            More earlier stock preparations
          </button>
        )}
      </details>
    </div>
  );
}
