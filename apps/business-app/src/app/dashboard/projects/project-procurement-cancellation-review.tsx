'use client';

import { useRef, useState } from 'react';
import { ProjectProcurementFields } from './project-procurement-fields';
import { projectProcurementTitle } from './project-procurement-model';
import type { PhoneRow } from '../phone-editor';
import {
  openProjectProcurementCancellation,
  openProjectProcurementCancellationHistory,
  projectProcurementCancellationIdentity,
  type ProjectProcurementCancellationReview,
  type ProjectProcurementCancellationSession,
} from './project-procurement-cancellation';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved command remains retained. Reopen its review before continuing.';

export function ProjectProcurementCancellationPanel({
  review,
  busy,
  unconfirmed,
  cancel,
}: {
  review: ProjectProcurementCancellationReview;
  busy: boolean;
  unconfirmed: boolean;
  cancel: () => Promise<void>;
}) {
  const cancelled = review.status === 'cancelled';
  return (
    <div aria-label="Procurement command cancellation review">
      <h4>{projectProcurementTitle(review.operation)}</h4>
      <p>Original procurement version {review.target.version}.</p>
      <ProjectProcurementFields
        operation={review.operation}
        values={review.values}
        readOnly
      />
      <p>
        {cancelled
          ? 'Cancelled before dispatch. The full original copy remains on this phone; this procurement command was not sent.'
          : review.status === 'done'
            ? 'This procurement command already has a server acknowledgment.'
            : review.status === 'sending'
              ? 'The command is waiting for confirmation. Review its original server receipt.'
              : 'The original command remains saved while you review it.'}
      </p>
      {!!review.reason && <p>{review.reason}</p>}
      {review.canCancel && !cancelled && (
        <>
          <p>
            Phone storage confirms this command has never been sent. Cancel it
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
              : 'Cancel unsent procurement command and keep copy'}
          </button>
        </>
      )}
    </div>
  );
}

/** This queue entry survives a deleted material or revoked material-command write grant.
 * It can inspect native proof, but never derives permission from row.state. */
export function ProjectProcurementCancellationControl({
  row,
}: {
  row: PhoneRow;
}) {
  const identity = projectProcurementCancellationIdentity(row);
  const working = useRef(false);
  const session = useRef<ProjectProcurementCancellationSession | null>(null);
  const [review, setReview] =
    useState<ProjectProcurementCancellationReview | null>(null);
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
    return (
      <p>The saved procurement command needs its original project review.</p>
    );
  return (
    <div>
      <p>
        Procurement command unchanged until server confirmation.{' '}
        <a href={'/dashboard/projects/' + identity.projectId + '/procurement'}>
          Review retained procurement command
        </a>
      </p>
      {!review ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => {
              const opened = await openProjectProcurementCancellation(identity);
              session.current = opened;
              setReview(opened.view);
            });
          }}
        >
          Review procurement command cancellation
        </button>
      ) : (
        <>
          <ProjectProcurementCancellationPanel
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
 * commands reachable after restart. Opening this section performs no write. */
export function ProjectProcurementCancellationHistory() {
  const reader = useRef<ReturnType<
    typeof openProjectProcurementCancellationHistory
  > | null>(null);
  const working = useRef(false);
  const [items, setItems] = useState<ProjectProcurementCancellationReview[]>(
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
      reader.current ??= openProjectProcurementCancellationHistory();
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
      setNext(page.nextCursor);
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
      <summary>Cancelled procurement commands</summary>
      <p>
        Original commands cancelled before dispatch remain saved here, including
        commands for materials that were removed from the project.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review cancelled procurement commands
      </button>
      {loaded && !items.length && (
        <p>
          No cancelled procurement commands are available with current project
          access.
        </p>
      )}
      {items.map((item) => (
        <article key={item.key}>
          <h4>{projectProcurementTitle(item.operation)}</h4>
          <p>
            Cancelled before dispatch · Original procurement version{' '}
            {item.target.version}
          </p>
          <ProjectProcurementFields
            operation={item.operation}
            values={item.values}
            readOnly
          />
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
          Review more cancelled commands
        </button>
      )}
      {!!message && <p role="status">{message}</p>}
    </details>
  );
}
