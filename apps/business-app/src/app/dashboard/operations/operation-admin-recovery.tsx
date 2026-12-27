'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { operationDefinitions } from '@business-os/core/operations-command';
import { usesPhoneDraft } from '../phone-draft-mode';
import { openOperationAdminChannel } from '../phone-editor';
import {
  operationAdminContextSchema,
  operationAdminScopeSchema,
  operationAdminUuid,
  operationAdminOriginalSchema,
  operationAdminReceiptMatches,
  operationAdminLink,
  parseOperationAdminRaw,
  sameOperationAdmin,
  type OperationAdminCommand,
} from './operation-admin-model';
const status = z.enum([
  'draft',
  'pending',
  'sending',
  'review',
  'done',
  'cancelled',
]);
const history = z
  .object({
    items: z
      .array(
        z
          .object({
            draftId: operationAdminUuid,
            scope: operationAdminScopeSchema,
            status,
            created: z.number().int().positive(),
            submissionId: operationAdminUuid.optional(),
          })
          .strict(),
      )
      .max(25),
    next: operationAdminUuid.nullable(),
  })
  .strict();
const original = z
  .object({
    draftId: operationAdminUuid,
    scope: operationAdminScopeSchema,
    source: operationAdminContextSchema,
    values: z.unknown(),
    status,
    created: z.number().int().positive(),
    submissionId: operationAdminUuid.optional(),
    command: operationAdminOriginalSchema.optional(),
    attempted: z.literal(true).optional(),
    claim: operationAdminUuid.optional(),
    receipt: z.unknown().optional(),
    message: z.string().max(1000).optional(),
    reviews: z
      .array(
        z
          .object({
            source: operationAdminContextSchema,
            values: z.unknown(),
            at: z.number().int().positive(),
          })
          .strict(),
      )
      .max(25)
      .optional(),
  })
  .strict();
const view = z
  .object({
    original,
    token: z.string().regex(/^[a-f0-9]{64}$/),
    readOnly: z.literal(true),
    canCheckReceipt: z.boolean(),
    canCancel: z.boolean(),
  })
  .strict();
export function decodeAdministrationRecovery(
  value: unknown,
  id: string,
  owner: string,
) {
  const v = view.parse(value),
    r = v.original;
  if (
    r.draftId !== id ||
    `${r.source.actorId}:${r.source.organizationId}` !== owner ||
    r.scope.operation !== r.source.operation ||
    r.scope.projectId !== r.source.projectId ||
    r.scope.recordId !== r.source.target.recordId
  )
    throw Error('Keep the original administration identity.');
  parseOperationAdminRaw(r.scope.operation, r.values);
  for (const previous of r.reviews ?? []) {
    const c = previous.source;
    if (
      `${c.actorId}:${c.organizationId}` !== owner ||
      c.operation !== r.scope.operation ||
      c.projectId !== r.scope.projectId ||
      c.target.recordId !== r.scope.recordId
    )
      throw Error('Keep the original review scope.');
    parseOperationAdminRaw(r.scope.operation, previous.values);
  }
  if (
    ['pending', 'sending', 'review', 'done'].includes(r.status) &&
    !r.submissionId
  )
    throw Error('Original submission identity missing.');
  if (
    (r.status === 'draft' &&
      (r.attempted || r.submissionId || r.claim || r.receipt)) ||
    (r.attempted && !['sending', 'review', 'done'].includes(r.status)) ||
    (r.claim && r.status !== 'sending') ||
    (r.status === 'sending' && (!r.attempted || !r.claim)) ||
    (r.status === 'done' && !r.attempted) ||
    (r.status === 'cancelled' && r.attempted) ||
    (r.status !== 'done' && r.receipt !== undefined)
  )
    throw Error('Keep the original delivery state.');
  const command = {
    operation: r.scope.operation,
    projectId: r.scope.projectId,
    target: r.source.target,
    values: r.values,
  };
  if (r.submissionId && !sameOperationAdmin(r.command, command))
    throw Error('The original command changed.');
  if (
    v.canCheckReceipt !==
      (['sending', 'review'].includes(r.status) && r.attempted === true) ||
    v.canCancel !==
      (['draft', 'pending', 'review'].includes(r.status) &&
        r.attempted !== true)
  )
    throw Error('The original recovery capability changed.');
  if (
    r.status === 'done' &&
    (!r.submissionId ||
      !operationAdminReceiptMatches(
        r.receipt,
        command as OperationAdminCommand,
        r.submissionId,
        owner,
      ))
  )
    throw Error('The exact original receipt is not confirmed.');
  return v;
}
export function OperationAdminRecovery({ owner }: { owner: string }) {
  return (
    <section className="bos-stack">
      <h1>Saved administration originals</h1>
      {usesPhoneDraft() ? (
        <Recovery owner={owner} />
      ) : (
        <p>
          Preparations saved on an Android phone remain in that phone’s
          encrypted workspace. Open this page in the Android app to inspect them
          or check an original receipt.
        </p>
      )}
      <Link href="/dashboard/operations">Back to project execution</Link>
    </section>
  );
}
function Recovery({ owner }: { owner: string }) {
  const channel = useRef<ReturnType<typeof openOperationAdminChannel> | null>(
      null,
    ),
    [rows, setRows] = useState<z.infer<typeof history> | null>(null),
    [selected, setSelected] = useState<z.infer<typeof view> | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const c = openOperationAdminChannel();
    channel.current = c;
    void c
      .exchange({ action: 'recoverList', cursor: null })
      .then((v) => {
        c.assertCurrent();
        if (active) setRows(history.parse(v));
      })
      .catch((e) => {
        if (active)
          setError(
            e instanceof Error
              ? e.message
              : 'Saved originals are held until current read access is available.',
          );
      });
    return () => {
      active = false;
    };
  }, []);
  const run = async (action: string, id?: string) => {
    if (!channel.current) return;
    setBusy(true);
    setError('');
    try {
      const c = channel.current;
      if (action === 'more') {
        const page = history.parse(
          await c.exchange({
            action: 'recoverList',
            cursor: rows?.next ?? null,
          }),
        );
        c.assertCurrent();
        setRows((before) => ({
          items: [...(before?.items ?? []), ...page.items],
          next: page.next,
        }));
      } else {
        const draftId = id ?? selected?.original.draftId;
        if (!draftId) return;
        const response = await c.exchange({
          action,
          draftId,
          ...(action === 'recoverRead' ? {} : { token: selected?.token }),
        });
        c.assertCurrent();
        setSelected(decodeAdministrationRecovery(response, draftId, owner));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The original remains held.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p>
        Current read access protects these originals even when a complete
        editable source is unavailable. Reference choice lists are hidden here.
        Earlier fields, cancellations and exact receipts stay in their original
        storage.
      </p>
      {error && <p role="alert">{error}</p>}
      {rows ? (
        <ul>
          {rows.items.map((row) => (
            <li key={row.draftId}>
              <button
                type="button"
                className="bos-btn bos-btn-secondary"
                disabled={busy}
                onClick={() => void run('recoverRead', row.draftId)}
              >
                {operationDefinitions[row.scope.operation]!.label} ·{' '}
                {row.status} · {row.draftId.slice(0, 8)}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status">Loading protected originals…</p>
      )}
      {rows?.next && (
        <button type="button" disabled={busy} onClick={() => void run('more')}>
          More originals
        </button>
      )}
      {selected && (
        <section aria-label="Protected administration original">
          <h2>
            {operationDefinitions[selected.original.scope.operation]!.label}
          </h2>
          <p role="status">
            {selected.original.status === 'done'
              ? 'Exact original receipt confirmed'
              : selected.original.status === 'cancelled'
                ? 'Cancelled before delivery; original retained'
                : 'Saved original · ' + selected.original.status}
          </p>
          <pre className="whitespace-pre-wrap break-words">
            {JSON.stringify(selected.original, null, 2)}
          </pre>
          <div className="bos-inline-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('recoverRead')}
            >
              Reopen original status
            </button>
            {selected.canCheckReceipt && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run('recoverReceipt')}
              >
                Check original receipt
              </button>
            )}
            {selected.canCancel && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run('recoverCancel')}
              >
                Cancel unsent original
              </button>
            )}
            <Link
              href={operationAdminLink(
                selected.original.scope,
                selected.original.draftId,
              )}
            >
              Open with current complete source
            </Link>
          </div>
        </section>
      )}
    </>
  );
}
