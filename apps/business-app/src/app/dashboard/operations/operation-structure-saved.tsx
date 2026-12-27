'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { isOperationStructure, type PhoneRow } from '../phone-editor';
import { OperationStructureEditor } from './operation-structure-editor';
import { operationStructureTitle } from './operation-structure-model';
import {
  operationStructureKey,
  type OperationStructureIdentity,
  type OperationStructureSaved,
} from './operation-structure-native';
import { operationStructureCurrentLink } from './operation-structure-review';
import { operationStructureCancellationIdentity } from './operation-structure-cancellation';
import type { OperationStructureAction } from './operation-structure-types';
import { openOperationStructureSaved } from './operation-structure-session';

export function operationStructureRowIdentity(
  row: PhoneRow,
): OperationStructureIdentity | null {
  const found = operationStructureCancellationIdentity(row);
  if (!found) return null;
  const { key, ...identity } = found;
  void key;
  return identity;
}
export function isOperationStructureRow(row: PhoneRow): boolean {
  return operationStructureRowIdentity(row) !== null;
}
export function isLegacyOperationStructureRow(row: PhoneRow): boolean {
  return isOperationStructure(row) && !isOperationStructureRow(row);
}
export function OperationStructureRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationStructureRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved structure preparations to inspect the exact native original.
        This row does not grant an editable structure identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a href={operationStructureCurrentLink(identity)}>
        Open current structure source
      </a>
      <OperationStructureEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationStructureRetainedRow({
  row,
}: {
  row: PhoneRow;
}) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier structure remains read-only in its original saved record.
        Its stored status is evidence only and does not confirm an exact
        canonical receipt. Any delivery uncertainty remains held.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy structure"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationStructureSavedCommands({
  projectId,
  planId,
  operation,
  onResume,
}: {
  projectId?: string;
  planId?: string;
  operation?: OperationStructureAction;
  onResume?: (identity: OperationStructureIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationStructureSaved> | null>(
      null,
    ),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationStructureSaved['items']>([]),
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
        'Current structure access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationStructureSaved();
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
          : 'Saved structure preparations could not be confirmed.',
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
      (!planId || item.planId === planId) &&
      (!operation || item.operation === operation),
  );
  return (
    <section className="space-y-3" aria-label="Saved structure preparations">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved structure preparations
      </button>
      {shown.map((item) => {
        const identity = {
          operation: item.operation,
          projectId: item.projectId,
          recordId: item.recordId,
          planId: item.planId,
          mode: item.mode,
        };
        return (
          <article
            className="space-y-2 rounded border p-3"
            key={operationStructureKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationStructureTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved structure preparation
              </button>
            ) : (
              <>
                <a href={operationStructureCurrentLink(identity)}>
                  Open current structure source
                </a>
                <OperationStructureEditor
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
        <p>No saved structure preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved structure preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
