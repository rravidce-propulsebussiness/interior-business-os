'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { isOperationPlan, type PhoneRow } from '../phone-editor';
import { OperationPlanEditor } from './operation-plan-editor';
import {
  operationPlanActionSchema,
  operationPlanTitle,
} from './operation-plan-model';
import {
  operationPlanIdentitySchema,
  operationPlanKey,
  type OperationPlanIdentity,
  type OperationPlanSaved,
} from './operation-plan-native';
import { operationPlanLink } from './operation-plan-review';
import { openOperationPlanSaved } from './operation-plan-session';

export function operationPlanRowIdentity(
  row: PhoneRow,
): OperationPlanIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: z.uuid(),
      epoch: z.uuid(),
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse((row as PhoneRow & { operationPlan?: unknown }).operationPlan);
  const p = operationPlanIdentitySchema.safeParse({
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
export function isOperationPlanRow(row: PhoneRow): boolean {
  return (
    row.kind === 'site' &&
    operationPlanActionSchema.safeParse(row.input.operation).success
  );
}
export function isLegacyOperationPlanRow(row: PhoneRow): boolean {
  return isOperationPlan(row) && !isOperationPlanRow(row);
}
export function OperationPlanRetainedRow({ row }: { row: PhoneRow }) {
  const identity = operationPlanRowIdentity(row);
  if (!identity)
    return (
      <p>
        Open saved execution plan preparations to inspect the exact native
        original. This row does not grant an editable execution plan identity.
      </p>
    );
  return (
    <div className="space-y-3">
      <a
        href={operationPlanLink(
          identity.operation,
          identity.projectId,
          identity.recordId,
        )}
      >
        Open current execution plan source
      </a>
      <OperationPlanEditor identity={identity} index={null} readOnly />
    </div>
  );
}
export function LegacyOperationPlanRetainedRow({ row }: { row: PhoneRow }) {
  return (
    <div>
      <p>Stored original status: {row.state}</p>
      <p>
        This earlier execution plan remains read-only in its original saved
        record. Its stored status is evidence only and does not confirm an exact
        canonical receipt. Any delivery uncertainty remains held.
      </p>
      <pre
        className="whitespace-pre-wrap break-words"
        aria-label="Original legacy execution plan"
      >
        {JSON.stringify(row.input, null, 2)}
      </pre>
    </div>
  );
}
export function OperationPlanSavedCommands({
  projectId,
  onResume,
}: {
  projectId?: string;
  onResume?: (identity: OperationPlanIdentity) => void;
} = {}) {
  const reader = useRef<ReturnType<typeof openOperationPlanSaved> | null>(null),
    epoch = useRef<object>({}),
    running = useRef(false);
  const [items, setItems] = useState<OperationPlanSaved['items']>([]),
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
        'Current execution plan access changed. Reopen saved preparations with current access.',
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
        reader.current = openOperationPlanSaved();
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
          : 'Saved execution plan preparations could not be confirmed.',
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
          item.projectId === projectId && item.operation === 'plan_create',
      )
    : items;
  return (
    <section
      className="space-y-3"
      aria-label="Saved execution plan preparations"
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void read();
        }}
      >
        Find saved execution plan preparations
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
            key={operationPlanKey(item)}
          >
            <h4>{item.title}</h4>
            <p>{operationPlanTitle(item.operation)}</p>
            {onResume ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(identity)}
              >
                Open this saved execution plan preparation
              </button>
            ) : (
              <>
                <a
                  href={operationPlanLink(
                    item.operation,
                    item.projectId,
                    item.recordId,
                  )}
                >
                  Open current execution plan source
                </a>
                <OperationPlanEditor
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
        <p>No saved execution plan preparations are listed on this page.</p>
      )}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void read(next);
          }}
        >
          More saved execution plan preparations
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
