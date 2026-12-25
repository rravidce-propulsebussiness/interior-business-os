'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import {
  OperationSnagRaw,
  OperationSnagSourceSummary,
} from './operation-snag-fields';
import { operationSnagPhase, operationSnagTitle } from './operation-snag-model';
import {
  operationSnagCancellationIdentity,
  openOperationSnagCancellation,
  openOperationSnagCancellationHistory,
  type OperationSnagCancellationIdentity,
  type OperationSnagCancellationView,
  type OperationSnagCancellationSession,
  type OperationSnagCancellationHistory as CancellationHistory,
} from './operation-snag-cancellation';
import { operationSnagKey } from './operation-snag-native';
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The original snag cancellation could not be confirmed.';

export function OperationSnagCancellationControl({ row }: { row: PhoneRow }) {
  const identity = operationSnagCancellationIdentity(row);
  return identity ? (
    <CancellationControl
      key={operationSnagKey(identity) + ':' + identity.key}
      identity={identity}
    />
  ) : null;
}
function CancellationControl({
  identity,
}: {
  identity: OperationSnagCancellationIdentity;
}) {
  const session = useRef<OperationSnagCancellationSession | null>(null),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [view, setView] = useState<OperationSnagCancellationView | null>(null),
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
      setMessage('Current snag access changed. Inspect the original again.');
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
        const next = await openOperationSnagCancellation(identity);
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
    <section className="space-y-3" aria-label="Cancel never dispatched snag">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void run('inspect');
        }}
      >
        Inspect unsent snag cancellation
      </button>
      {view && (
        <>
          <p>{operationSnagPhase(view.status)}</p>
          <OperationSnagSourceSummary source={view.source} original />
          <OperationSnagRaw values={view.values} />
          <p>{view.reason}</p>
          {view.status === 'cancelled' ? (
            <p role="status">
              This original snag command was cancelled before dispatch. Its
              exact values remain archived.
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
                    ? 'Confirm the same snag cancellation'
                    : 'Cancel this unsent snag command'}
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
export function OperationSnagCancellationHistory() {
  const reader = useRef<ReturnType<
      typeof openOperationSnagCancellationHistory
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
        'Current snag access changed. Reopen cancelled originals with current access.',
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
        reader.current = openOperationSnagCancellationHistory();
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
    <section className="space-y-3" aria-label="Cancelled snag originals">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Review cancelled snag originals
      </button>
      {items.map((item) => (
        <article
          className="rounded border p-3"
          key={operationSnagKey(item) + ':' + item.key}
        >
          <h4>{operationSnagTitle(item.operation)}</h4>
          <p>Cancelled before dispatch · {item.projectId}</p>
          <OperationSnagSourceSummary source={item.source} original />
          <OperationSnagRaw values={item.values} />
          <p>{item.reason}</p>
        </article>
      ))}
      {loaded && !items.length && <p>No cancelled snag originals are saved.</p>}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More cancelled snag originals
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
