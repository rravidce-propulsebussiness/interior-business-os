'use client';

import { useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import {
  openProjectMarketplaceCancellation,
  openProjectMarketplaceCancellationHistory,
  projectMarketplaceCancellationIdentity,
  type ProjectMarketplaceCancellationReview,
  type ProjectMarketplaceCancellationSession,
} from './project-marketplace-request-cancellation';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved request remains retained. Reopen its review before continuing.';

export function ProjectMarketplaceCancellationPanel({
  review,
  busy,
  unconfirmed,
  cancel,
}: {
  review: ProjectMarketplaceCancellationReview;
  busy: boolean;
  unconfirmed: boolean;
  cancel: () => Promise<void>;
}) {
  const cancelled = review.status === 'cancelled';
  return (
    <div aria-label="Supplier request cancellation review">
      <h4>{review.target.item}</h4>
      <p>
        Original supplier quote: <strong>{review.values.offer.name}</strong> ·
        Original material version {review.target.version}
      </p>
      <p>
        {review.values.offer.sellerName} · {review.values.offer.sku} ·{' '}
        {review.values.offer.currency} {review.values.offer.price} /{' '}
        {review.values.offer.unit}
      </p>
      <p>
        Original requirement: {review.target.quantity} {review.target.unit}.
        Minimum supplier quantity: {review.values.offer.minQuantity}{' '}
        {review.values.offer.unit}.
      </p>
      <p>
        {cancelled
          ? 'Cancelled before dispatch. The full original copy remains on this phone; this supplier request was not sent.'
          : review.status === 'done'
            ? 'This supplier request already has a server acknowledgment.'
            : review.status === 'sending'
              ? 'The request is waiting for confirmation. Review its original server receipt.'
              : 'The original request remains saved while you review it.'}
      </p>
      {!!review.reason && <p>{review.reason}</p>}
      {review.canCancel && !cancelled && (
        <>
          <p>
            Phone storage confirms this request has never been sent. Cancel it
            to release the queue and keep its full original saved copy.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void cancel();
            }}
          >
            {unconfirmed
              ? 'Retry same cancellation'
              : 'Cancel unsent supplier request and keep copy'}
          </button>
        </>
      )}
    </div>
  );
}

/** This queue entry survives a deleted material or revoked supplier-request write grant.
 * It can inspect native proof, but never derives permission from row.state. */
export function ProjectMarketplaceCancellationControl({
  row,
}: {
  row: PhoneRow;
}) {
  const identity = projectMarketplaceCancellationIdentity(row);
  const working = useRef(false);
  const session = useRef<ProjectMarketplaceCancellationSession | null>(null);
  const [review, setReview] =
    useState<ProjectMarketplaceCancellationReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const run = async (task: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      setMessage(explain(error));
    } finally {
      working.current = false;
      setUnconfirmed(session.current?.unconfirmed ?? false);
      setBusy(false);
    }
  };
  if (!identity)
    return <p>The saved supplier request needs its original project review.</p>;
  return (
    <div>
      <p>
        Supplier request unchanged until server confirmation.{' '}
        <a href={'/dashboard/projects/' + identity.projectId + '/procurement'}>
          Review retained supplier request
        </a>
      </p>
      {!review ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => {
              const opened = await openProjectMarketplaceCancellation(identity);
              session.current = opened;
              setReview(opened.view);
            });
          }}
        >
          Review supplier request cancellation
        </button>
      ) : (
        <>
          <ProjectMarketplaceCancellationPanel
            review={review}
            busy={busy}
            unconfirmed={unconfirmed}
            cancel={() =>
              run(async () => {
                const original = session.current;
                if (!original) throw Error('Reopen the original saved review.');
                await original.cancel();
                setReview(original.view);
                setMessage(
                  'Cancelled before dispatch. The original copy is retained.',
                );
              })
            }
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void run(async () => {
                const original = session.current;
                if (!original) throw Error('Reopen the original saved review.');
                await original.reinspect();
                setReview(original.view);
                setMessage(
                  original.view.status === 'cancelled'
                    ? 'The original cancellation is confirmed and its full copy is retained.'
                    : 'Current cancellation eligibility reviewed. Any cancellation still requires your explicit choice.',
                );
              });
            }}
          >
            Review current cancellation state
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              session.current = null;
              setReview(null);
              setUnconfirmed(false);
              setMessage('');
            }}
          >
            Close cancellation review
          </button>
        </>
      )}
      {!!message && <p role="status">{message}</p>}
    </div>
  );
}

/** The encrypted native locator inventory keeps cancelled, deleted-material
 * requests reachable after restart. Opening this section performs no write. */
export function ProjectMarketplaceCancellationHistory() {
  const reader = useRef<ReturnType<
    typeof openProjectMarketplaceCancellationHistory
  > | null>(null);
  const working = useRef(false);
  const [items, setItems] = useState<ProjectMarketplaceCancellationReview[]>(
    [],
  );
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = async (cursor?: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      reader.current ??= openProjectMarketplaceCancellationHistory();
      const page = await reader.current.read(cursor);
      setItems((prior) =>
        cursor === undefined
          ? page.items
          : [
              ...new Map(
                [...prior, ...page.items].map((item) => [item.key, item]),
              ).values(),
            ],
      );
      setNext(page.next);
      setLoaded(true);
    } catch (error) {
      reader.current = null;
      setItems([]);
      setNext(null);
      setLoaded(false);
      setMessage(explain(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return (
    <details>
      <summary>Cancelled supplier requests</summary>
      <p>
        Original requests cancelled before dispatch remain saved here, including
        requests for materials that were removed from the project.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review cancelled supplier requests
      </button>
      {loaded && !items.length && (
        <p>
          No cancelled supplier requests are available with current project
          access.
        </p>
      )}
      {items.map((item) => (
        <article key={item.key}>
          <h4>{item.target.item}</h4>
          <p>
            Cancelled before dispatch · Original material version{' '}
            {item.target.version}
          </p>
          <p>
            {item.values.offer.name} · {item.values.offer.sellerName} ·{' '}
            {item.values.offer.currency} {item.values.offer.price} /{' '}
            {item.values.offer.unit}
          </p>
          <a href={'/dashboard/projects/' + item.projectId + '/procurement'}>
            Open current project
          </a>
        </article>
      ))}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void load(next);
          }}
        >
          Review more cancelled requests
        </button>
      )}
      {!!message && <p role="status">{message}</p>}
    </details>
  );
}
