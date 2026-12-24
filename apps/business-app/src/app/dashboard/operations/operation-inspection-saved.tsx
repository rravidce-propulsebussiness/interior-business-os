'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { isOperationInspection, type PhoneRow } from '../phone-editor';
import { OperationInspectionEditor } from './operation-inspection-editor';
import { operationInspectionTitle } from './operation-inspection-model';
import {
  operationInspectionKey,
  operationInspectionIdentityFrom,
  type OperationInspectionIdentity,
  type OperationInspectionSaved,
} from './operation-inspection-native';
import { operationInspectionCurrentLink } from './operation-inspection-review';
import { operationInspectionCancellationIdentity } from './operation-inspection-cancellation';
import type { OperationInspectionAction } from './operation-inspection-types';
import { openOperationInspectionSaved } from './operation-inspection-session';

export function operationInspectionRowIdentity(
  row: PhoneRow,
): OperationInspectionIdentity | null {
  const found = operationInspectionCancellationIdentity(row);
  if (!found) return null;
  const { key, ...identity } = found;
  void key;
  return identity;
}
export function isOperationInspectionRow(row: PhoneRow): boolean {
  return operationInspectionRowIdentity(row) !== null;
}
export function isLegacyOperationInspectionRow(row: PhoneRow): boolean {
  return isOperationInspection(row) && !isOperationInspectionRow(row);
}
export function OperationInspectionRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationInspectionRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved inspection preparations to inspect the exact native original.
        This row does not grant an editable inspection identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a href={operationInspectionCurrentLink(identity)}>
        Open current inspection source
      </a>
      <OperationInspectionEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationInspectionRetainedRow({
  row,
}: {
  row: PhoneRow;
}) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier inspection remains read-only in its original saved record.
        Its stored status is evidence only and does not confirm an exact
        canonical receipt. Any delivery uncertainty remains held.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy inspection"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationInspectionSavedCommands({
  projectId,
  operation,
  onResume,
}: {
  projectId?: string;
  operation?: OperationInspectionAction;
  onResume?: (identity: OperationInspectionIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationInspectionSaved> | null>(
      null,
    ),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationInspectionSaved['items']>([]),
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
        'Current inspection access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationInspectionSaved();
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
          : 'Saved inspection preparations could not be confirmed.',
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
    <section className="space-y-3" aria-label="Saved inspection preparations">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved inspection preparations
      </button>
      {shown.map((item) => {
        const identity = operationInspectionIdentityFrom(item);
        return (
          <article
            className="space-y-2 rounded border p-3"
            key={operationInspectionKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationInspectionTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved inspection preparation
              </button>
            ) : (
              <>
                <a href={operationInspectionCurrentLink(identity)}>
                  Open current inspection source
                </a>
                <OperationInspectionEditor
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
        <p>No saved inspection preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved inspection preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
