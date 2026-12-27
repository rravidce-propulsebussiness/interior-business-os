'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { isOperationRequest, type PhoneRow } from '../phone-editor';
import { OperationRequestEditor } from './operation-request-editor';
import {
  operationRequestActionSchema,
  operationRequestTitle,
} from './operation-request-model';
import {
  operationRequestIdentitySchema,
  operationRequestKey,
  type OperationRequestIdentity,
  type OperationRequestSaved,
} from './operation-request-native';
import { operationRequestLink } from './operation-request-review';
import { openOperationRequestSaved } from './operation-request-session';

export function operationRequestRowIdentity(
  row: PhoneRow,
): OperationRequestIdentity | null {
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
      (row as PhoneRow & { operationRequest?: unknown }).operationRequest,
    );
  const p = operationRequestIdentitySchema.safeParse({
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
export function isOperationRequestRow(row: PhoneRow): boolean {
  return (
    row.kind === 'site' &&
    operationRequestActionSchema.safeParse(row.input.operation).success
  );
}
export function isLegacyOperationRequestRow(row: PhoneRow): boolean {
  return isOperationRequest(row) && !isOperationRequestRow(row);
}
export function OperationRequestRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationRequestRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved request preparations to inspect the exact native original.
        This row does not grant an editable request identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a
        href={operationRequestLink(
          identity.operation,
          identity.projectId,
          identity.operation === 'request_create' ? null : identity.recordId,
        )}
      >
        Open current request source
      </a>
      <OperationRequestEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationRequestRetainedRow({ row }: { row: PhoneRow }) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier material request remains read-only in its original saved
        record. An uncertain outcome must be resolved through its original
        recovery path before another request command can be dispatched.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy material request"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationRequestSavedCommands({
  projectId,
  onResume,
}: {
  projectId?: string;
  onResume?: (identity: OperationRequestIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationRequestSaved> | null>(
      null,
    ),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationRequestSaved['items']>([]),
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
        'Current request access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationRequestSaved();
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
          : 'Saved request preparations could not be confirmed.',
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
          item.projectId === projectId && item.operation === 'request_create',
      )
    : items;
  return (
    <section
      className="space-y-3"
      aria-label="Saved material request preparations"
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved request preparations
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
            key={operationRequestKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationRequestTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved request preparation
              </button>
            ) : (
              <>
                <a
                  href={operationRequestLink(
                    item.operation,
                    item.projectId,
                    item.operation === 'request_create' ? null : item.recordId,
                  )}
                >
                  Open current request source
                </a>
                <OperationRequestEditor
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
        <p>No saved request preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved request preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
