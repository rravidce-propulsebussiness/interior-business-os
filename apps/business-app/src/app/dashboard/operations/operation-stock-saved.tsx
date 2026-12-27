'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { isOperationStock, type PhoneRow } from '../phone-editor';
import { OperationStockEditor } from './operation-stock-editor';
import { operationStockTitle } from './operation-stock-model';
import {
  operationStockKey,
  operationStockIdentityFrom,
  type OperationStockIdentity,
  type OperationStockSaved,
} from './operation-stock-native';
import { operationStockCurrentLink } from './operation-stock-review';
import { operationStockCancellationIdentity } from './operation-stock-cancellation';
import type { OperationStockAction } from './operation-stock-types';
import { openOperationStockSaved } from './operation-stock-session';

export function operationStockRowIdentity(
  row: PhoneRow,
): OperationStockIdentity | null {
  const found = operationStockCancellationIdentity(row);
  if (!found) return null;
  const { key, ...identity } = found;
  void key;
  return identity;
}
export function isOperationStockRow(row: PhoneRow): boolean {
  return operationStockRowIdentity(row) !== null;
}
export function isLegacyOperationStockRow(row: PhoneRow): boolean {
  return isOperationStock(row) && !isOperationStockRow(row);
}
export function OperationStockRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationStockRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved stock preparations to inspect the exact native original. This
        row does not grant an editable stock identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a href={operationStockCurrentLink(identity)}>
        Open current stock source
      </a>
      <OperationStockEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationStockRetainedRow({ row }: { row: PhoneRow }) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier stock remains read-only in its original saved record. Its
        stored status is evidence only and does not confirm an exact canonical
        receipt. Any delivery uncertainty remains held.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy stock"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationStockSavedCommands({
  projectId,
  operation,
  usage,
  onResume,
}: {
  projectId?: string | null;
  operation?: OperationStockAction;
  usage?: { lotId: string; sourceLocationId: string };
  onResume?: (identity: OperationStockIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationStockSaved> | null>(
      null,
    ),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationStockSaved['items']>([]),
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
      setLoaded(false);
      setBusy(false);
      setMessage(
        'Current stock access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationStockSaved();
      }
      const page = await reader.current!.read(cursor);
      if (epoch.current !== own) return;
      setItems((prior) => (cursor ? [...prior, ...page.items] : page.items));
      setNext(page.nextCursor);
      setLoaded(true);
    } catch (error) {
      if (epoch.current !== own) return;
      reader.current?.close();
      reader.current = null;
      setItems([]);
      setNext(null);
      setLoaded(false);
      setMessage(
        error instanceof Error
          ? error.message
          : 'Saved stock preparations could not be confirmed.',
      );
    } finally {
      if (epoch.current === own) {
        running.current = false;
        setBusy(false);
      }
    }
  };
  const shown = items.filter(
    (item) =>
      (projectId === undefined || item.projectId === projectId) &&
      (!operation || item.operation === operation) &&
      (!usage ||
        (item.usage?.lotId === usage.lotId &&
          item.usage.sourceLocationId === usage.sourceLocationId)),
  );
  return (
    <section className="space-y-3" aria-label="Saved stock preparations">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved stock preparations
      </button>
      {shown.map((item) => {
        const identity = operationStockIdentityFrom(item);
        return (
          <article
            className="space-y-2 rounded border p-3"
            key={operationStockKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationStockTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved stock preparation
              </button>
            ) : (
              <>
                <a href={operationStockCurrentLink(identity)}>
                  Open current stock source
                </a>
                <OperationStockEditor
                  identity={identity}
                  index={null}
                  readOnly
                />
              </>
            )}
          </article>
        );
      })}
      {loaded && !shown.length && (
        <p>No saved stock preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved stock preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
