'use client';

import { useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import { ProjectDailyReportFields } from './project-daily-report-fields';
import {
  openProjectDailyReportCancellation,
  openProjectDailyReportCancellationHistory,
  projectDailyReportCancellationIdentity,
  type ProjectDailyReportCancellationReview,
  type ProjectDailyReportCancellationSession,
} from './project-daily-report-cancellation';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved request remains retained. Reopen its review before continuing.';

export function ProjectDailyReportCancellationPanel({
  review,
  busy,
  unconfirmed,
  cancel,
}: {
  review: ProjectDailyReportCancellationReview;
  busy: boolean;
  unconfirmed: boolean;
  cancel: () => Promise<void>;
}) {
  const cancelled = review.status === 'cancelled';
  return (
    <div aria-label="Daily report cancellation review">
      <h4>Original daily report · {review.values.report_date}</h4>
      <div className="pv2-form-fields">
        <ProjectDailyReportFields readOnly values={review.values} />
      </div>
      <p>
        {cancelled
          ? 'Cancelled before dispatch. The full original copy remains on this phone; this daily report was not sent.'
          : review.status === 'done'
            ? 'This daily report already has a server acknowledgment.'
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
              : 'Cancel unsent daily report and keep copy'}
          </button>
        </>
      )}
    </div>
  );
}

/** This queue entry survives a changed project reporting phase or revoked daily-report write grant.
 * It can inspect native proof, but never derives permission from row.state. */
export function ProjectDailyReportCancellationControl({
  row,
}: {
  row: PhoneRow;
}) {
  const identity = projectDailyReportCancellationIdentity(row);
  const working = useRef(false);
  const session = useRef<ProjectDailyReportCancellationSession | null>(null);
  const [review, setReview] =
    useState<ProjectDailyReportCancellationReview | null>(null);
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
    return <p>The saved daily report needs its original project review.</p>;
  return (
    <div>
      <p>
        Daily report unchanged until server confirmation.{' '}
        <a href={'/dashboard/projects/' + identity.projectId + '/execution'}>
          Review retained daily report
        </a>
      </p>
      {!review ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => {
              const opened = await openProjectDailyReportCancellation(identity);
              session.current = opened;
              setReview(opened.view);
            });
          }}
        >
          Review daily report cancellation
        </button>
      ) : (
        <>
          <ProjectDailyReportCancellationPanel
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

/** The encrypted native locator inventory keeps cancelled, earlier-phase
 * requests reachable after restart. Opening this section performs no write. */
export function ProjectDailyReportCancellationHistory() {
  const reader = useRef<ReturnType<
    typeof openProjectDailyReportCancellationHistory
  > | null>(null);
  const working = useRef(false);
  const [items, setItems] = useState<ProjectDailyReportCancellationReview[]>(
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
      reader.current ??= openProjectDailyReportCancellationHistory();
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
      <summary>Cancelled daily reports</summary>
      <p>
        Original requests cancelled before dispatch remain saved here, including
        requests for reporting phases that have ended.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review cancelled daily reports
      </button>
      {loaded && !items.length && (
        <p>
          No cancelled daily reports are available with current project access.
        </p>
      )}
      {items.map((item) => (
        <article key={item.key}>
          <h4>Original daily report · {item.values.report_date}</h4>
          <p>Cancelled before dispatch</p>
          <div className="pv2-form-fields">
            <ProjectDailyReportFields readOnly values={item.values} />
          </div>
          <a href={'/dashboard/projects/' + item.projectId + '/execution'}>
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
