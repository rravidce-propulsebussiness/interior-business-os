'use client';

import { useRef, useState } from 'react';
import { ProjectStageFieldRawValues } from './project-stage-field-values';
import type { PhoneRow } from '../phone-editor';
import { ProjectStageFieldPhotoReview } from './project-stage-field-photo-review';
import {
  openProjectStageFieldCancellation,
  openProjectStageFieldCancellationHistory,
  projectStageFieldCancellationIdentity,
  type ProjectStageFieldCancellationReview,
  type ProjectStageFieldCancellationSession,
} from './project-stage-field-cancellation';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved request remains retained. Reopen its review before continuing.';

export function ProjectStageFieldCancellationPanel({
  review,
  busy,
  unconfirmed,
  cancel,
}: {
  review: ProjectStageFieldCancellationReview;
  busy: boolean;
  unconfirmed: boolean;
  cancel: () => Promise<void>;
}) {
  const cancelled = review.status === 'cancelled';
  return (
    <div aria-label="field command cancellation review">
      <h4>{review.target.title}</h4>
      <ProjectStageFieldRawValues values={review.values} />
      {review.values.photo && (
        <p>
          {review.attachment?.name ?? review.values.photo.filename} ·{' '}
          {review.values.photo.byteSize} bytes
        </p>
      )}
      {review.values.photo?.kind === 'existing' && (
        <a
          href={
            '/dashboard/projects/' +
            review.projectId +
            '/site/media/' +
            review.values.photo.mediaId
          }
          target="_blank"
          rel="noopener noreferrer"
        >
          Open current project photograph
        </a>
      )}
      {review.attachment && (
        <ProjectStageFieldPhotoReview
          identity={{
            projectId: review.projectId,
            stageId: review.stageId,
            kind: review.kind,
            index: review.index,
          }}
          attachment={review.attachment}
          archive={review.archive}
        />
      )}
      <p>
        {cancelled
          ? 'Cancelled before dispatch. The full original copy remains on this phone; this field command was not sent.'
          : review.status === 'done'
            ? 'This field command already has a server acknowledgment.'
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
              : 'Cancel unsent field command and keep copy'}
          </button>
        </>
      )}
    </div>
  );
}

/** This queue entry survives a deleted field item or revoked field permission.
 * It can inspect native proof, but never derives permission from row.state. */
export function ProjectStageFieldCancellationControl({
  row,
}: {
  row: PhoneRow;
}) {
  const identity = projectStageFieldCancellationIdentity(row);
  const working = useRef(false);
  const session = useRef<ProjectStageFieldCancellationSession | null>(null);
  const [review, setReview] =
    useState<ProjectStageFieldCancellationReview | null>(null);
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
    return <p>The saved field command needs its original project review.</p>;
  return (
    <div>
      <p>
        field command unchanged until server confirmation.{' '}
        <a href={'/dashboard/projects/' + identity.projectId + '/timeline'}>
          Review retained field command
        </a>
      </p>
      {!review ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => {
              const opened = await openProjectStageFieldCancellation(identity);
              session.current = opened;
              setReview(opened.view);
            });
          }}
        >
          Review field cancellation
        </button>
      ) : (
        <>
          <ProjectStageFieldCancellationPanel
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

/** The encrypted native locator inventory keeps cancelled, deleted-item
 * requests reachable after restart. Opening this section performs no write. */
export function ProjectStageFieldCancellationHistory() {
  const reader = useRef<ReturnType<
    typeof openProjectStageFieldCancellationHistory
  > | null>(null);
  const working = useRef(false);
  const [items, setItems] = useState<ProjectStageFieldCancellationReview[]>([]);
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
      reader.current ??= openProjectStageFieldCancellationHistory();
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
      <summary>Cancelled field commands</summary>
      <p>
        Original requests cancelled before dispatch remain saved here, including
        requests for field items that were removed from the project.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review cancelled field commands
      </button>
      {loaded && !items.length && (
        <p>
          No cancelled field commands are available with current project access.
        </p>
      )}
      {items.map((item) => (
        <article key={item.key}>
          <h4>{item.target.title}</h4>
          <p>
            Cancelled before dispatch · Original field-source version{' '}
            {item.target.version}
          </p>
          <ProjectStageFieldRawValues values={item.values} />
          {item.values.photo && (
            <p>{item.attachment?.name ?? item.values.photo.filename}</p>
          )}
          {item.values.photo?.kind === 'existing' && (
            <a
              href={
                '/dashboard/projects/' +
                item.projectId +
                '/site/media/' +
                item.values.photo.mediaId
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              Open current project photograph
            </a>
          )}
          {item.attachment && (
            <ProjectStageFieldPhotoReview
              identity={{
                projectId: item.projectId,
                stageId: item.stageId,
                kind: item.kind,
                index: item.index,
              }}
              attachment={item.attachment}
              archive={item.archive}
            />
          )}
          <a href={'/dashboard/projects/' + item.projectId + '/timeline'}>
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
