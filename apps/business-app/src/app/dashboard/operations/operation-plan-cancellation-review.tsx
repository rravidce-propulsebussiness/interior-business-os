'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import { OperationPlanRaw } from './operation-plan-fields';
import { operationPlanPhase, operationPlanTitle } from './operation-plan-model';
import {
  operationPlanCancellationIdentity,
  openOperationPlanCancellation,
  openOperationPlanCancellationHistory,
  type OperationPlanCancellationIdentity,
  type OperationPlanCancellationView,
  type OperationPlanCancellationSession,
  type OperationPlanCancellationHistory as CancellationHistory,
} from './operation-plan-cancellation';
import { operationPlanKey } from './operation-plan-native';
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The original execution plan cancellation could not be confirmed.';

export function OperationPlanCancellationControl({ row }: { row: PhoneRow }) {
  const identity = operationPlanCancellationIdentity(row);
  return identity ? (
    <CancellationControl
      key={operationPlanKey(identity) + ':' + identity.key}
      identity={identity}
    />
  ) : null;
}
function CancellationControl({
  identity,
}: {
  identity: OperationPlanCancellationIdentity;
}) {
  const session = useRef<OperationPlanCancellationSession | null>(null),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [view, setView] = useState<OperationPlanCancellationView | null>(null),
    [confirmed, setConfirmed] = useState(false),
    [unconfirmed, setUnconfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  useLayoutEffect(() => {
    const close = () => {
      epoch.current = {};
      session.current?.close();
      session.current = null;
      running.current = false;
    };
    const revoke = () => {
      close();
      setView(null);
      setConfirmed(false);
      setUnconfirmed(false);
      setBusy(false);
      setMessage(
        'Current execution plan access changed. Inspect the original again.',
      );
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      close();
      window.removeEventListener('business-access-revoked', revoke);
    };
  }, []);
  const run = async (action: 'inspect' | 'cancel' | 'reinspect') => {
    if (running.current) return;
    const own = epoch.current;
    running.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (action === 'inspect') {
        const next = await openOperationPlanCancellation(identity);
        if (epoch.current !== own) {
          next.close();
          return;
        }
        session.current?.close();
        session.current = next;
      } else if (action === 'cancel') {
        if (!session.current || (!confirmed && !session.current.unconfirmed))
          throw Error(
            'Confirm cancellation of this exact unsent original first.',
          );
        await session.current.cancel();
      } else {
        if (!session.current) throw Error('Inspect the original first.');
        await session.current.reinspect();
      }
      if (epoch.current !== own || !session.current) return;
      setView(session.current.view);
      setUnconfirmed(session.current.unconfirmed);
      setConfirmed(false);
    } catch (error) {
      if (epoch.current !== own) return;
      setMessage(explain(error));
      setUnconfirmed(session.current?.unconfirmed ?? false);
      if (action !== 'cancel') {
        session.current?.close();
        session.current = null;
        setView(null);
        setConfirmed(false);
      }
    } finally {
      if (epoch.current === own) {
        running.current = false;
        setBusy(false);
      }
    }
  };
  return (
    <section
      className="space-y-3"
      aria-label="Cancel never dispatched execution plan"
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void run('inspect');
        }}
      >
        Inspect unsent execution plan cancellation
      </button>
      {view && (
        <>
          <p>{operationPlanPhase(view.status)}</p>
          <OperationPlanRaw values={view.values} />
          <p>{view.reason}</p>
          {view.status === 'cancelled' ? (
            <p role="status">
              This original execution plan command was cancelled before
              dispatch. Its exact values remain archived.
            </p>
          ) : (
            <>
              {view.canCancel && (
                <label>
                  <input
                    type="checkbox"
                    checked={confirmed}
                    disabled={busy || unconfirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />{' '}
                  Cancel only this exact command without dispatching it.
                  Preserve its original values in history.
                </label>
              )}
              {view.canCancel && (
                <button
                  type="button"
                  disabled={busy || (!confirmed && !unconfirmed)}
                  onClick={() => {
                    void run('cancel');
                  }}
                >
                  {unconfirmed
                    ? 'Confirm the same execution plan cancellation'
                    : 'Cancel this unsent execution plan command'}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void run('reinspect');
                }}
              >
                Inspect original cancellation status
              </button>
            </>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
export function OperationPlanCancellationHistory() {
  const reader = useRef<ReturnType<
      typeof openOperationPlanCancellationHistory
    > | null>(null),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<CancellationHistory['items']>([]),
    [next, setNext] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [loaded, setLoaded] = useState(false);
  useLayoutEffect(() => {
    const close = () => {
      epoch.current = {};
      reader.current?.close();
      reader.current = null;
      running.current = false;
    };
    const revoke = () => {
      close();
      setItems([]);
      setNext(null);
      setBusy(false);
      setLoaded(false);
      setMessage(
        'Current execution plan access changed. Reopen cancelled originals with current access.',
      );
    };
    window.addEventListener('business-access-revoked', revoke);
    return () => {
      close();
      window.removeEventListener('business-access-revoked', revoke);
    };
  }, []);
  const read = async (cursor?: string) => {
    if (running.current) return;
    const own = epoch.current;
    running.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (cursor === undefined) {
        reader.current?.close();
        reader.current = openOperationPlanCancellationHistory();
      }
      const page = await reader.current!.read(cursor);
      if (epoch.current !== own) return;
      setItems((prior) => (cursor ? [...prior, ...page.items] : page.items));
      setNext(page.nextCursor);
      setLoaded(true);
    } catch (error) {
      if (epoch.current === own) {
        reader.current?.close();
        reader.current = null;
        setItems([]);
        setNext(null);
        setLoaded(false);
        setMessage(explain(error));
      }
    } finally {
      if (epoch.current === own) {
        running.current = false;
        setBusy(false);
      }
    }
  };
  return (
    <section
      className="space-y-3"
      aria-label="Cancelled execution plan originals"
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Review cancelled execution plan originals
      </button>
      {items.map((item) => (
        <article
          className="rounded border p-3"
          key={operationPlanKey(item) + ':' + item.key}
        >
          <h4>{operationPlanTitle(item.operation)}</h4>
          <p>Cancelled before dispatch · {item.projectId}</p>
          <OperationPlanRaw values={item.values} />
          <p>{item.reason}</p>
        </article>
      ))}
      {loaded && !items.length && (
        <p>No cancelled execution plan originals are saved.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More cancelled execution plan originals
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
