'use client';

import { useRef, useState } from 'react';
import { ProjectDailyReportFields } from './project-daily-report-fields';
import { openProjectDailyReportEntry } from './project-daily-report-session';
import type { ProjectDailyReportEntry } from './project-daily-report-native';

export function projectDailyReportPhase(status: string) {
  return status === 'done'
    ? 'Original daily report acknowledged'
    : status === 'cancelled'
      ? 'Cancelled before dispatch'
      : status === 'sending'
        ? 'Waiting for confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'pending'
            ? 'Queued for Sync'
            : 'Unsent daily report draft';
}
/** A retained command is addressed by its original key, independently of the
 * current project editor. It has no raw-save or restart control. */
export function ProjectDailyReportEntryReview({
  projectId,
  entryKey,
  label = 'Review this original daily report',
}: {
  projectId: string;
  entryKey: string;
  label?: string;
}) {
  const working = useRef(false);
  const session = useRef<Awaited<
    ReturnType<typeof openProjectDailyReportEntry>
  > | null>(null);
  const [view, setView] = useState<ProjectDailyReportEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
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
      setMessage(
        error instanceof Error
          ? error.message
          : 'The original daily report remains retained. Reopen its review.',
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return (
    <section aria-label="Original saved daily report">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void run(async () => {
            const opened = await openProjectDailyReportEntry(
              projectId,
              entryKey,
            );
            session.current = opened;
            setView(opened.view);
          });
        }}
      >
        {label}
      </button>
      {view && (
        <>
          <p>
            <strong>{projectDailyReportPhase(view.status)}</strong>
          </p>
          <div className="pv2-form-fields">
            <ProjectDailyReportFields readOnly values={view.values} />
          </div>
          {view.receipt && (
            <p>
              The original work update is recorded. Manager review and
              construction progress remain separate.
            </p>
          )}
          {['sending', 'review'].includes(view.status) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void run(async () => {
                  if (!session.current)
                    throw Error('Open the exact original daily report first.');
                  await session.current.checkReceipt();
                  setView(session.current.view);
                  setMessage(
                    session.current.view.status === 'done'
                      ? 'The exact original daily report receipt is confirmed.'
                      : 'Original daily report receipt check requested. Sync checks acknowledgment without sending another work update.',
                  );
                });
              }}
            >
              Check this original daily report receipt
            </button>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
