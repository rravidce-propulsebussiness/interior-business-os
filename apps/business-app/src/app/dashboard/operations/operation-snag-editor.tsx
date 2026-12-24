'use client';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  OperationSnagFields,
  OperationSnagRaw,
  OperationSnagSourceSummary,
} from './operation-snag-fields';
import {
  operationSnagKey,
  operationSnagIdentitySchema,
  operationSnagPhase,
  operationSnagSubmission,
  operationSnagTitle,
  parseOperationSnagRaw,
  sameOperationSnagReview,
} from './operation-snag-model';
import {
  canEditOperationSnag,
  canSubmitOperationSnag,
  sameOperationSnagCurrent,
  sameOperationSnagReadScope,
  type OperationSnagHistory,
  type OperationSnagView,
} from './operation-snag-native';
import {
  openOperationSnagHistory,
  openOperationSnagSession,
  type OperationSnagSession,
} from './operation-snag-session';
import { requestOperationSnagReview } from './operation-snag-review';
import type {
  OperationSnagContext,
  OperationSnagForm,
  OperationSnagIdentity,
} from './operation-snag-types';

export function OperationSnagHistoryList({
  items,
}: {
  items: OperationSnagHistory['items'];
}) {
  return (
    <div className="space-y-3">
      {items.map((copy) => (
        <article className="space-y-3 rounded border p-3" key={copy.id}>
          <h4>{operationSnagPhase(copy.status)}</h4>
          <p>
            {copy.target
              ? 'Original snag version ' + copy.target.version
              : 'Unfinished snag preparation'}
          </p>
          <OperationSnagSourceSummary source={copy.review} original />
          <OperationSnagRaw values={copy.values} />
          {copy.receipt && (
            <p>
              Confirmed snag {copy.receipt.result.record.number} ·{' '}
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
  view: OperationSnagView | null;
  form: OperationSnagForm | null;
  busy: boolean;
  pending: number;
  failed: boolean;
  message: string;
  copies: OperationSnagHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
type Binding = State & {
  session: OperationSnagSession;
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
    : 'This snag needs review. Its raw preparation remains retained.';

export function OperationSnagEditor({
  identity,
  index,
  prepare = false,
  readOnly = false,
}: {
  identity: OperationSnagIdentity;
  index: OperationSnagContext | null;
  prepare?: boolean;
  readOnly?: boolean;
}) {
  return (
    <BoundSnagEditor
      key={(index?.organizationId ?? '') + ':' + operationSnagKey(identity)}
      identity={identity}
      index={index}
      prepare={prepare}
      readOnly={readOnly}
    />
  );
}

function BoundSnagEditor({
  identity,
  index,
  prepare,
  readOnly,
}: {
  identity: OperationSnagIdentity;
  index: OperationSnagContext | null;
  prepare: boolean;
  readOnly: boolean;
}) {
  const pinnedIdentity = useMemo(
      () =>
        operationSnagIdentitySchema.parse({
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
    historyReader = useRef<ReturnType<typeof openOperationSnagHistory> | null>(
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
            'Current snag access changed. Reopen the project before reading its retained originals.',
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
    const session = await openOperationSnagSession(pinnedIdentity);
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
      canEditOperationSnag(initial, latest.current)
    ) {
      const seed = structuredClone(initial.currentValues);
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
          'Snag fields stay on this phone. Capture the selected source and queue the complete command when ready.',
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
      !sameOperationSnagReadScope(entry.view, latest.current) ||
      (authoring && !sameOperationSnagCurrent(entry.view, latest.current))
    )
      throw Error(
        'Review the snag against its current source before changing the retained preparation.',
      );
    return entry;
  };
  const change = (value: OperationSnagForm) => {
    try {
      const entry = owned();
      if (
        readOnly ||
        working.current ||
        entry.busy ||
        !canEditOperationSnag(entry.view, latest.current)
      )
        return;
      const raw = parseOperationSnagRaw(
        identity.operation,
        structuredClone(value),
      );
      if (!raw)
        throw Error(
          'These raw fields exceed the retained snag preparation limit. The earlier saved values remain available.',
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
            !sameOperationSnagReadScope(entry.view, latest.current)
          )
            throw Error(
              'The current snag source changed while fields were saving. Reopen the retained original before continuing.',
            );
          await entry.session.save(raw);
          if (epoch.current !== own) return;
          entry.view = entry.session.view;
          entry.message =
            'Snag fields saved on this phone. The earlier source review stays unchanged until you capture a new review.';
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
      historyReader.current ??= openOperationSnagHistory(identity);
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
      !!state.view && !!index && !sameOperationSnagCurrent(state.view, index),
    editable =
      !readOnly &&
      !state.busy &&
      !state.failed &&
      canEditOperationSnag(state.view, index),
    record =
      index?.records.find((entry) => entry.record.id === identity.recordId)
        ?.record ?? null;
  let invalid = '';
  if (state.view?.status === 'draft' && state.form) {
    try {
      operationSnagSubmission(identity, state.form, state.view.review);
    } catch (error) {
      invalid = explain(error);
    }
  }
  return (
    <div
      className="space-y-4 rounded border p-4"
      aria-label="Saved snag command"
      data-snag-record={identity.recordId}
    >
      <h3>{operationSnagTitle(identity.operation)}</h3>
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
            ? 'Open independent snag preparation'
            : 'Open saved snag command'}
        </button>
      )}
      {state.view && (
        <>
          <p>
            <strong>{operationSnagPhase(state.view.status)}</strong>
          </p>
          <OperationSnagSourceSummary source={state.view.review} original />
          {!readOnly &&
            state.view.currentReview &&
            !sameOperationSnagReview(
              state.view.review,
              state.view.currentReview,
            ) && (
              <details open>
                <summary>Current selected snag source for review</summary>
                <OperationSnagSourceSummary source={state.view.currentReview} />
              </details>
            )}
          {state.view.receipt && (
            <p role="status">
              Original snag {state.view.receipt.result.record.number} confirmed
              as {state.view.receipt.result.status.replaceAll('_', ' ')} at
              version {state.view.receipt.result.version}.
            </p>
          )}
          {state.form && (state.view.values !== null || editable) && (
            <OperationSnagFields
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
              The current snag source or permission changed. Raw fields remain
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
                  !sameOperationSnagCurrent(state.view, index)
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
                      'The selected snag source was captured. Raw fields are unchanged and the preceding preparation is retained in history.';
                    publish(entry, own);
                  });
                }}
              >
                Capture reviewed snag source
              </button>
              <button
                type="button"
                className="bos-btn bos-btn-primary"
                disabled={
                  !editable ||
                  waiting ||
                  !state.form ||
                  !canSubmitOperationSnag(state.view, index, state.form)
                }
                onClick={() => {
                  void run(async (own) => {
                    const entry = owned(true);
                    if (
                      !entry.form ||
                      !canSubmitOperationSnag(
                        entry.view,
                        latest.current,
                        entry.form,
                      )
                    )
                      throw Error(
                        'Save and review the complete snag before queueing.',
                      );
                    await entry.session.submit();
                    entry.view = entry.session.view;
                    entry.message =
                      'The exact snag command is queued for Sync. Only its original server receipt confirms the outcome.';
                    publish(entry, own);
                  });
                }}
              >
                Queue saved snag command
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
            Read original snag status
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
              Check original snag receipt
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
                refreshed = await requestOperationSnagReview(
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
                    'The reviewed source changed. Reopen the retained snag to compare its original and current values.';
                  publish(entry, own);
                } else
                  setState((prior) => ({
                    ...prior,
                    message: 'Reopen the current snag source after Sync.',
                  }));
                return;
              }
              await load(own);
            }, true);
          }}
        >
          Review current snag source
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
          Reopen retained snag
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
                  'The earlier original remains archived. Review this new snag preparation before queueing.';
                publish(entry, own);
              });
            }}
          >
            Start from current snag source
          </button>
        )}
      {state.pending > 0 && (
        <p role="status">Saving snag fields on this phone…</p>
      )}
      {state.view?.message && state.view.message !== state.message && (
        <p role="status">{state.view.message}</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <details>
        <summary>Earlier snag preparations</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory();
            }}
          >
            Review earlier snag preparations
          </button>
        )}
        <OperationSnagHistoryList items={state.copies} />
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier snag preparations are saved for this original.</p>
        )}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void loadHistory(state.next!);
            }}
          >
            More earlier snag preparations
          </button>
        )}
      </details>
    </div>
  );
}
