'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { isOperationSnag, type PhoneRow } from '../phone-editor';
import { OperationSnagEditor } from './operation-snag-editor';
import { operationSnagTitle } from './operation-snag-model';
import {
  operationSnagKey,
  operationSnagIdentityFrom,
  type OperationSnagIdentity,
  type OperationSnagSaved,
} from './operation-snag-native';
import { operationSnagCurrentLink } from './operation-snag-review';
import { operationSnagCancellationIdentity } from './operation-snag-cancellation';
import type { OperationSnagAction } from './operation-snag-types';
import { openOperationSnagSaved } from './operation-snag-session';

export function operationSnagRowIdentity(
  row: PhoneRow,
): OperationSnagIdentity | null {
  const found = operationSnagCancellationIdentity(row);
  if (!found) return null;
  const { key, ...identity } = found;
  void key;
  return identity;
}
export function isOperationSnagRow(row: PhoneRow): boolean {
  return operationSnagRowIdentity(row) !== null;
}
export function isLegacyOperationSnagRow(row: PhoneRow): boolean {
  return isOperationSnag(row) && !isOperationSnagRow(row);
}
export function OperationSnagRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationSnagRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved snag preparations to inspect the exact native original. This
        row does not grant an editable snag identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a href={operationSnagCurrentLink(identity)}>Open current snag source</a>
      <OperationSnagEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationSnagRetainedRow({ row }: { row: PhoneRow }) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier snag remains read-only in its original saved record. Its
        stored status is evidence only and does not confirm an exact canonical
        receipt. Any delivery uncertainty remains held.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy snag"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationSnagSavedCommands({
  projectId,
  operation,
  onResume,
}: {
  projectId?: string;
  operation?: OperationSnagAction;
  onResume?: (identity: OperationSnagIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationSnagSaved> | null>(null),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationSnagSaved['items']>([]),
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
        'Current snag access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationSnagSaved();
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
          : 'Saved snag preparations could not be confirmed.',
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
      (!projectId || item.projectId === projectId) &&
      (!operation || item.operation === operation),
  );
  return (
    <section className="space-y-3" aria-label="Saved snag preparations">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved snag preparations
      </button>
      {shown.map((item) => {
        const identity = operationSnagIdentityFrom(item);
        return (
          <article
            className="space-y-2 rounded border p-3"
            key={operationSnagKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationSnagTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved snag preparation
              </button>
            ) : (
              <>
                <a href={operationSnagCurrentLink(identity)}>
                  Open current snag source
                </a>
                <OperationSnagEditor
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
        <p>No saved snag preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved snag preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
