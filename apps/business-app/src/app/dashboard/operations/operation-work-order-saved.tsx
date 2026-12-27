'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { isOperationWorkOrder, type PhoneRow } from '../phone-editor';
import { OperationWorkOrderEditor } from './operation-work-order-editor';
import {
  operationWorkOrderActionSchema,
  operationWorkOrderTitle,
} from './operation-work-order-model';
import {
  operationWorkOrderIdentitySchema,
  operationWorkOrderKey,
  type OperationWorkOrderIdentity,
  type OperationWorkOrderSaved,
} from './operation-work-order-native';
import { operationWorkOrderLink } from './operation-work-order-review';
import { openOperationWorkOrderSaved } from './operation-work-order-session';

export function operationWorkOrderRowIdentity(
  row: PhoneRow,
): OperationWorkOrderIdentity | null {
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
      (row as PhoneRow & { operationWorkOrder?: unknown }).operationWorkOrder,
    );
  const p = operationWorkOrderIdentitySchema.safeParse({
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
export function isOperationWorkOrderRow(row: PhoneRow): boolean {
  return (
    row.kind === 'site' &&
    operationWorkOrderActionSchema.safeParse(row.input.operation).success
  );
}
export function isLegacyOperationWorkOrderRow(row: PhoneRow): boolean {
  return isOperationWorkOrder(row) && !isOperationWorkOrderRow(row);
}
export function OperationWorkOrderRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationWorkOrderRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved work order preparations to inspect the exact native original.
        This row does not grant an editable work order identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a
        href={operationWorkOrderLink(
          identity.operation,
          identity.projectId,
          identity.operation === 'work_order_create' ? null : identity.recordId,
        )}
      >
        Open current work order source
      </a>
      <OperationWorkOrderEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationWorkOrderRetainedRow({
  row,
}: {
  row: PhoneRow;
}) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier work order remains read-only in its original saved record.
        An uncertain outcome must be resolved through its original recovery path
        before another work order command can be dispatched.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy work order"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationWorkOrderSavedCommands({
  projectId,
  onResume,
}: {
  projectId?: string;
  onResume?: (identity: OperationWorkOrderIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationWorkOrderSaved> | null>(
      null,
    ),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationWorkOrderSaved['items']>([]),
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
        'Current work order access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationWorkOrderSaved();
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
          : 'Saved work order preparations could not be confirmed.',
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
          item.projectId === projectId &&
          item.operation === 'work_order_create',
      )
    : items;
  return (
    <section className="space-y-3" aria-label="Saved work order preparations">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved work order preparations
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
            key={operationWorkOrderKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationWorkOrderTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved work order preparation
              </button>
            ) : (
              <>
                <a
                  href={operationWorkOrderLink(
                    item.operation,
                    item.projectId,
                    item.operation === 'work_order_create'
                      ? null
                      : item.recordId,
                  )}
                >
                  Open current work order source
                </a>
                <OperationWorkOrderEditor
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
        <p>No saved work order preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved work order preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
