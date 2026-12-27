'use client';

import { useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import { projectDailyReportCancellationIdentity } from './project-daily-report-cancellation';
import {
  ProjectDailyReportPanel,
  type ProjectDailyReportControls,
} from './project-daily-report-editor';
import { ProjectDailyReportEntryReview } from './project-daily-report-entry-review';
import type { ProjectDailyReportView } from './project-daily-report-model';
import { newProjectDailyReportForm } from './project-daily-report-schema';
import {
  openProjectDailyReportSaved,
  openProjectDailyReportSession,
  readProjectDailyReportHistory,
  type ProjectDailyReportHistory,
  type ProjectDailyReportSaved,
  type ProjectDailyReportSession,
} from './project-daily-report-session';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved daily report could not be reviewed. Its original text remains retained.';
export function ProjectDailyReportRetainedReport({
  projectId,
  label = 'Open saved daily report',
}: {
  projectId: string;
  label?: string;
}) {
  const session = useRef<ProjectDailyReportSession | null>(null);
  const working = useRef(false);
  const [view, setView] = useState<ProjectDailyReportView | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copies, setCopies] = useState<ProjectDailyReportHistory['items']>([]);
  const [loaded, setLoaded] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  const run = async (task: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      session.current = null;
      setView(null);
      setCopies([]);
      setHistoryLoaded(false);
      setNext(null);
      setMessage(explain(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const review = () =>
    run(async () => {
      setLoaded(true);
      const opened = await openProjectDailyReportSession(projectId);
      session.current = opened;
      setView(opened.view);
      setMessage(opened.view.message);
    });
  const controls: ProjectDailyReportControls = {
    review,
    change: () => {
      throw Error('Open the current project before editing a daily report.');
    },
    submit: async () => {
      throw Error('Open the current project before queueing a daily report.');
    },
    start: async () => {
      throw Error(
        'Open the current project before starting another daily report.',
      );
    },
    history: (cursor = '') =>
      run(async () => {
        const page = await readProjectDailyReportHistory(projectId, cursor);
        setCopies((prior) => (cursor ? [...prior, ...page.items] : page.items));
        setNext(page.next);
        setHistoryLoaded(true);
        setLoaded(true);
      }),
    checkReceipt: () =>
      run(async () => {
        if (!session.current)
          throw Error('Open the original daily report first.');
        await session.current.checkReceipt();
        setView(session.current.view);
        setMessage(
          session.current.view.status === 'done'
            ? 'The exact original daily report receipt is confirmed.'
            : 'Original daily report receipt check requested. Sync checks acknowledgment without sending another work update.',
        );
      }),
  };
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void review();
        }}
      >
        {label}
      </button>
      <a
        href={
          '/dashboard/projects/' + projectId + '/execution#project-daily-report'
        }
      >
        Open current daily report form
      </a>
      {loaded ? (
        <ProjectDailyReportPanel
          projectId={projectId}
          readOnly
          selection={null}
          controls={controls}
          state={{
            view,
            form: view?.values ?? newProjectDailyReportForm(view?.policy),
            busy,
            pendingWrites: 0,
            failed: false,
            changed: false,
            message,
            copies,
            historyLoaded,
            next,
          }}
        />
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void controls.history();
          }}
        >
          Review earlier saved daily reports
        </button>
      )}
      {!loaded && message && <p role="status">{message}</p>}
    </div>
  );
}
export function ProjectDailyReportRetainedRow({ row }: { row: PhoneRow }) {
  const identity = projectDailyReportCancellationIdentity(row);
  return identity ? (
    <ProjectDailyReportEntryReview
      projectId={identity.projectId}
      entryKey={identity.key}
      label="Review retained daily report"
    />
  ) : (
    <p>
      This earlier work update remains saved. Reopen its exact project to review
      the original before another submission.
    </p>
  );
}
export function ProjectDailyReportSavedReports() {
  const reader = useRef<ReturnType<typeof openProjectDailyReportSaved> | null>(
    null,
  );
  const working = useRef(false);
  const [items, setItems] = useState<ProjectDailyReportSaved['items']>([]);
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
      reader.current ??= openProjectDailyReportSaved();
      const page = await reader.current.read(cursor);
      setItems((prior) =>
        cursor === undefined
          ? page.items
          : [
              ...new Map(
                [...prior, ...page.items].map((item) => [item.projectId, item]),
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
      <summary>Saved daily reports</summary>
      <p>
        Original work updates and their independent queued or acknowledged
        copies remain reviewable after the project reporting phase changes.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review saved daily reports
      </button>
      {loaded && !items.length && (
        <p>No saved daily reports are available with current project access.</p>
      )}
      {items.map((item) => (
        <article key={item.projectId}>
          <h4>{item.projectTitle}</h4>
          <ProjectDailyReportRetainedReport projectId={item.projectId} />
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
          Review more saved daily reports
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
