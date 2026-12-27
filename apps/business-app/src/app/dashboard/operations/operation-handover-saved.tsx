'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { isOperationHandover, type PhoneRow } from '../phone-editor';
import { OperationHandoverEditor } from './operation-handover-editor';
import {
  operationHandoverActionSchema,
  operationHandoverTitle,
} from './operation-handover-model';
import {
  operationHandoverIdentitySchema,
  operationHandoverKey,
  type OperationHandoverIdentity,
  type OperationHandoverSaved,
} from './operation-handover-native';
import { operationHandoverLink } from './operation-handover-review';
import { openOperationHandoverSaved } from './operation-handover-session';

export function operationHandoverRowIdentity(
  row: PhoneRow,
): OperationHandoverIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: z.uuid(),
      epoch: z.uuid(),
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse(
      (row as PhoneRow & { operationHandover?: unknown }).operationHandover,
    );
  const p = operationHandoverIdentitySchema.safeParse({
    operation: row.input.operation,
    projectId: row.input.projectId,
    recordId: marker.success ? marker.data.recordId : undefined,
  });
  return row.kind === 'site' &&
    marker.success &&
    p.success &&
    marker.data.sourceId === p.data.operation + ':' + p.data.recordId
    ? p.data
    : null;
}
export function isOperationHandoverRow(row: PhoneRow): boolean {
  return (
    row.kind === 'site' &&
    operationHandoverActionSchema.safeParse(row.input.operation).success
  );
}
export function isLegacyOperationHandoverRow(row: PhoneRow): boolean {
  return isOperationHandover(row) && !isOperationHandoverRow(row);
}
export function OperationHandoverRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationHandoverRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved handover preparations to inspect the exact native original.
        This row does not grant an editable handover identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a
        href={operationHandoverLink(
          identity.operation,
          identity.projectId,
          identity.recordId,
        )}
      >
        Open current handover source
      </a>
      <OperationHandoverEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationHandoverRetainedRow({ row }: { row: PhoneRow }) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier handover remains read-only in its original saved record. An
        uncertain outcome must be resolved through its original recovery path
        before another handover command can be dispatched.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy handover"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationHandoverSavedCommands({
  projectId,
  onResume,
}: {
  projectId?: string;
  onResume?: (identity: OperationHandoverIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationHandoverSaved> | null>(
      null,
    ),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationHandoverSaved['items']>([]),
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
        'Current handover access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationHandoverSaved();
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
          : 'Saved handover preparations could not be confirmed.',
      );
    } finally {
      if (epoch.current === own) {
        running.current = false;
        setBusy(false);
      }
    }
  };
  const shown = projectId
    ? items.filter(
        (item) =>
          item.projectId === projectId && item.operation === 'handover_create',
      )
    : items;
  return (
    <section className="space-y-3" aria-label="Saved handover preparations">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved handover preparations
      </button>
      {shown.map((item) => {
        const identity = {
          operation: item.operation,
          projectId: item.projectId,
          recordId: item.recordId,
        };
        return (
          <article
            className="space-y-2 rounded border p-3"
            key={operationHandoverKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationHandoverTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved handover preparation
              </button>
            ) : (
              <>
                <a
                  href={operationHandoverLink(
                    item.operation,
                    item.projectId,
                    item.recordId,
                  )}
                >
                  Open current handover source
                </a>
                <OperationHandoverEditor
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
        <p>No saved handover preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved handover preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
