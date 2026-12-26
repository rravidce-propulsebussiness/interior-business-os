'use client';

import { useRef, useState } from 'react';
import { ProjectMaterialTransitionFields } from './project-material-transition-fields';
import type { PhoneRow } from '../phone-editor';
import {
  openProjectMaterialTransitionCancellation,
  openProjectMaterialTransitionCancellationHistory,
  projectMaterialTransitionCancellationIdentity,
  type ProjectMaterialTransitionCancellationReview,
  type ProjectMaterialTransitionCancellationSession,
} from './project-material-transition-cancellation';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved command remains retained. Reopen its review before continuing.';

export function ProjectMaterialTransitionCancellationPanel({
  review,
  busy,
  unconfirmed,
  cancel,
}: {
  review: ProjectMaterialTransitionCancellationReview;
  busy: boolean;
  unconfirmed: boolean;
  cancel: () => Promise<void>;
}) {
  const cancelled = review.status === 'cancelled';
  return (
    <div aria-label="Material command cancellation review">
      <h4>{review.target.item}</h4>
      <p>
        Original requirement: {review.target.quantity} {review.target.unit} ·
        Original material version {review.target.version}.
      </p>
      <ProjectMaterialTransitionFields values={review.values} readOnly />
      <p>
        {cancelled
          ? 'Cancelled before dispatch. The full original copy remains on this phone; this material command was not sent.'
          : review.status === 'done'
            ? 'This material command already has a server acknowledgment.'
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
              : 'Cancel unsent material command and keep copy'}
          </button>
        </>
      )}
    </div>
  );
}

/** This queue entry survives a deleted material or revoked material-command write grant.
 * It can inspect native proof, but never derives permission from row.state. */
export function ProjectMaterialTransitionCancellationControl({
  row,
}: {
  row: PhoneRow;
}) {
  const identity = projectMaterialTransitionCancellationIdentity(row);
  const working = useRef(false);
  const session = useRef<ProjectMaterialTransitionCancellationSession | null>(
    null,
  );
  const [review, setReview] =
    useState<ProjectMaterialTransitionCancellationReview | null>(null);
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
    return <p>The saved material command needs its original project review.</p>;
  return (
    <div>
      <p>
        Material command unchanged until server confirmation.{' '}
        <a href={'/dashboard/projects/' + identity.projectId + '/procurement'}>
          Review retained material command
        </a>
      </p>
      {!review ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => {
              const opened =
                await openProjectMaterialTransitionCancellation(identity);
              session.current = opened;
              setReview(opened.view);
            });
          }}
        >
          Review material command cancellation
        </button>
      ) : (
        <>
          <ProjectMaterialTransitionCancellationPanel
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
export function ProjectMaterialTransitionCancellationHistory() {
  const reader = useRef<ReturnType<
    typeof openProjectMaterialTransitionCancellationHistory
  > | null>(null);
  const working = useRef(false);
  const [items, setItems] = useState<
    ProjectMaterialTransitionCancellationReview[]
  >([]);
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
      reader.current ??= openProjectMaterialTransitionCancellationHistory();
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
      <summary>Cancelled material commands</summary>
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
        Review cancelled material commands
      </button>
      {loaded && !items.length && (
        <p>
          No cancelled material commands are available with current project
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
          <ProjectMaterialTransitionFields values={item.values} readOnly />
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
