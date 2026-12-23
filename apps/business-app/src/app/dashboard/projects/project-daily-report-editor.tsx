'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useProjectDailyReportIndex } from './project-daily-report-context';
import { ProjectDailyReportFields } from './project-daily-report-fields';
import {
  ProjectDailyReportEntryReview,
  projectDailyReportPhase,
} from './project-daily-report-entry-review';
import { requestProjectDailyReportReview } from './project-daily-report-review';
import {
  canEditProjectDailyReport,
  canSubmitProjectDailyReport,
  sameProjectDailyReportForm,
  sameProjectDailyReportPolicy,
  sameProjectDailyReportTarget,
  selectProjectDailyReport,
  type ProjectDailyReportSelection,
  type ProjectDailyReportView,
} from './project-daily-report-model';
import {
  newProjectDailyReportForm,
  projectDailyReportFormSchema,
  validateProjectDailyReportSubmission,
} from './project-daily-report-schema';
import {
  openProjectDailyReportSession,
  readProjectDailyReportHistory,
  type ProjectDailyReportHistory,
  type ProjectDailyReportSession,
} from './project-daily-report-session';
import type { ProjectDailyReportForm } from './project-daily-report-types';

export type ProjectDailyReportPanelState = {
  view: ProjectDailyReportView | null;
  form: ProjectDailyReportForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  changed: boolean;
  message: string;
  copies: ProjectDailyReportHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
export type ProjectDailyReportControls = {
  change: (patch: Partial<ProjectDailyReportForm>) => void;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  start: (fresh: boolean) => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<void>;
};
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'This daily report needs review. All original work-update text remains retained.';
export function ProjectDailyReportPanel({
  projectId,
  state,
  selection,
  controls,
  readOnly = false,
}: {
  projectId: string;
  state: ProjectDailyReportPanelState;
  selection: ProjectDailyReportSelection | null;
  controls: ProjectDailyReportControls;
  readOnly?: boolean;
}) {
  const { view, form } = state;
  const waiting = state.busy || state.pendingWrites > 0;
  const editable =
    !readOnly &&
    !state.busy &&
    !state.failed &&
    !state.changed &&
    canEditProjectDailyReport(view, selection);
  const restartable =
    !readOnly &&
    !waiting &&
    !state.failed &&
    !state.changed &&
    selection?.submit &&
    view?.currentTarget &&
    sameProjectDailyReportTarget(view.currentTarget, selection.target) &&
    sameProjectDailyReportPolicy(view.policy, selection.policy);
  let validation = '';
  if (view?.status === 'draft' && view.values) {
    try {
      validateProjectDailyReportSubmission(form, view.policy);
    } catch (error) {
      validation = explain(error);
    }
  }
  return (
    <div className="pv2-form" aria-label="Saved daily report">
      {view && (
        <>
          <p>
            Retained work update:{' '}
            <strong>{projectDailyReportPhase(view.status)}</strong>.
          </p>
          {view.receipt && (
            <p role="status">
              The original daily report is recorded. Manager review and
              construction progress remain separate.
            </p>
          )}
          {!view.currentTarget && (
            <p>
              No current editable reporting source is available. Original
              reports remain available for review.
            </p>
          )}
        </>
      )}
      {state.changed && (
        <p role="status">
          The reporting phase, access or server date window changed. Review the
          saved work update against the current source.
        </p>
      )}
      {state.pendingWrites > 0 && (
        <p role="status">Saving report text on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <div className="pv2-form-fields">
        <ProjectDailyReportFields
          values={form}
          disabled={!editable}
          readOnly={readOnly}
          change={controls.change}
        />
      </div>
      {!readOnly && view?.policy && (
        <p>
          Current reporting dates: {view.policy.minDate} to{' '}
          {view.policy.maxDate}. Worker counts must be whole numbers from 0 to
          10,000; leave tomorrow&apos;s workers empty when unspecified.
        </p>
      )}
      {validation && <p role="status">{validation}</p>}
      {!readOnly && view?.status === 'draft' && (
        <button
          type="button"
          className="pv2-button pv2-primary"
          disabled={
            !editable ||
            waiting ||
            !canSubmitProjectDailyReport(view, selection, form)
          }
          onClick={() => {
            void controls.submit();
          }}
        >
          Queue saved daily report
        </button>
      )}
      <button
        type="button"
        className="pv2-button"
        disabled={waiting}
        onClick={() => {
          void controls.review();
        }}
      >
        Review current report source
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(true);
          }}
        >
          Archive unsent copy and start again
        </button>
      )}
      {restartable && view.status !== 'draft' && view.canStartCurrent && (
        <button
          type="button"
          className="pv2-button"
          onClick={() => {
            void controls.start(false);
          }}
        >
          Start another daily report
        </button>
      )}
      {view && ['sending', 'review'].includes(view.status) && (
        <button
          type="button"
          className="pv2-button"
          disabled={waiting}
          onClick={() => {
            void controls.checkReceipt();
          }}
        >
          Check original daily report receipt
        </button>
      )}
      <details>
        <summary>Earlier saved daily reports</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history();
            }}
          >
            Review earlier saved daily reports
          </button>
        )}
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier daily report copies are saved.</p>
        )}
        {state.copies.map((copy) => (
          <article key={copy.id}>
            <h4>
              Work update · {copy.values.report_date || 'Date not entered'}
            </h4>
            <p>{projectDailyReportPhase(copy.status)}</p>
            <div className="pv2-form-fields">
              <ProjectDailyReportFields readOnly values={copy.values} />
            </div>
            {copy.submissionId && (
              <ProjectDailyReportEntryReview
                key={copy.submissionId}
                projectId={projectId}
                entryKey={copy.submissionId}
              />
            )}
          </article>
        ))}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history(state.next!);
            }}
          >
            Review more saved daily reports
          </button>
        )}
      </details>
    </div>
  );
}
type Binding = {
  session: ProjectDailyReportSession;
  scope: string | null;
  current: ProjectDailyReportForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  message: string;
  serial: Promise<void>;
  copies: ProjectDailyReportHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
const empty = (): ProjectDailyReportPanelState => ({
  view: null,
  form: newProjectDailyReportForm(),
  busy: false,
  pendingWrites: 0,
  failed: false,
  changed: false,
  message: '',
  copies: [],
  historyLoaded: false,
  next: null,
});
export function ProjectDailyReportEditor({ projectId }: { projectId: string }) {
  const inventory = useProjectDailyReportIndex();
  const latest = useRef(inventory);
  const live = useRef(false);
  const opening = useRef(false);
  const binding = useRef<Binding | null>(null);
  const [state, setState] = useState<ProjectDailyReportPanelState>(empty);
  const [scope, setScope] = useState<string | null>(null);
  useLayoutEffect(() => {
    latest.current = inventory;
  }, [inventory]);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const selection = selectProjectDailyReport(inventory, projectId);
  const selected = () => selectProjectDailyReport(latest.current, projectId);
  const publish = (entry: Binding) => {
    if (!live.current || binding.current !== entry) return;
    setState({
      view: entry.session.view,
      form: structuredClone(entry.current),
      busy: entry.busy,
      pendingWrites: entry.pendingWrites,
      failed: entry.failed,
      changed: false,
      message: entry.message,
      copies: entry.copies,
      historyLoaded: entry.historyLoaded,
      next: entry.next,
    });
  };
  const owned = () => {
    const entry = binding.current;
    const current = selected();
    if (!entry || !current || entry.failed || entry.scope !== current.scope)
      throw Error(
        'Review the saved daily report against the current project reporting source.',
      );
    return { entry, current };
  };
  const load = async () => {
    if (!latest.current || latest.current.projectId !== projectId)
      throw Error('Reopen this exact project to review saved daily reports.');
    const current = selected();
    const session = await openProjectDailyReportSession(projectId);
    if (!live.current) return;
    const entry: Binding = {
      session,
      scope: current?.scope ?? null,
      current: session.view.values ?? session.view.currentValues,
      busy: false,
      pendingWrites: 0,
      failed: false,
      message:
        session.view.message ||
        'Review the original work update. Saving text on this phone does not submit a report.',
      serial: Promise.resolve(),
      copies: [],
      historyLoaded: false,
      next: null,
    };
    binding.current = entry;
    setScope(entry.scope);
    publish(entry);
  };
  const run = async (task: () => Promise<void>) => {
    const entry = binding.current;
    if (opening.current || entry?.busy || (entry?.pendingWrites ?? 0) > 0)
      return;
    opening.current = true;
    if (entry) {
      entry.busy = true;
      entry.message = '';
      publish(entry);
    } else setState((prior) => ({ ...prior, busy: true, message: '' }));
    try {
      await task();
    } catch (error) {
      if (entry && binding.current === entry) {
        entry.failed = true;
        entry.message = explain(error);
        publish(entry);
      } else if (live.current)
        setState((prior) => ({
          ...prior,
          failed: true,
          message: explain(error),
        }));
    } finally {
      opening.current = false;
      if (entry && binding.current === entry) {
        entry.busy = false;
        publish(entry);
      } else if (live.current) setState((prior) => ({ ...prior, busy: false }));
    }
  };
  const controls: ProjectDailyReportControls = {
    change: (patch) => {
      try {
        const { entry, current } = owned();
        if (
          entry.busy ||
          opening.current ||
          !canEditProjectDailyReport(entry.session.view, current)
        )
          return;
        const form = projectDailyReportFormSchema.parse({
          ...entry.current,
          ...patch,
        });
        entry.current = form;
        entry.pendingWrites++;
        entry.message = '';
        publish(entry);
        const write = entry.serial
          .then(async () => {
            const current = selected();
            if (entry.failed || !current || entry.scope !== current.scope)
              throw Error(
                'The report source changed while text was saving. Keep the visible text and review the retained copy.',
              );
            // Check acknowledgment at the serialized head: A→B→A must persist the
            // final A even when B has not yet received its storage acknowledgment.
            if (!sameProjectDailyReportForm(entry.session.view.values, form))
              await entry.session.save(form);
            entry.message =
              'Daily report text saved on this phone. Queue this work update explicitly when ready.';
          })
          .catch((error: unknown) => {
            entry.failed = true;
            entry.message = explain(error);
          })
          .finally(() => {
            entry.pendingWrites--;
            publish(entry);
          });
        entry.serial = write;
      } catch (error) {
        if (live.current)
          setState((prior) => ({
            ...prior,
            failed: true,
            message: explain(error),
          }));
      }
    },
    submit: () =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !canSubmitProjectDailyReport(
            entry.session.view,
            current,
            entry.current,
          )
        )
          throw Error(
            'Save the current report date, worker counts, completed work and next plan before queueing.',
          );
        await entry.session.submit();
        entry.message =
          'Daily report queued for Sync. Its original text is unchanged until the exact server receipt is confirmed.';
        publish(entry);
      }),
    review: () =>
      run(async () => {
        const entry = binding.current;
        const current = selected();
        const target =
          current?.target ??
          entry?.session.view.currentTarget ??
          entry?.session.view.target;
        if (!latest.current || !target) {
          await load();
          return;
        }
        const unchanged = await requestProjectDailyReportReview(
          projectId,
          latest.current.organizationId,
          target,
        );
        if (!live.current) return;
        if (!unchanged) {
          if (entry) {
            entry.failed = true;
            entry.message =
              'The reporting source or date window changed. Review the saved report against the current project.';
            publish(entry);
          }
          return;
        }
        await load();
      }),
    start: (fresh) =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !current.submit ||
          !entry.session.view.currentTarget ||
          !sameProjectDailyReportTarget(
            current.target,
            entry.session.view.currentTarget,
          )
        )
          throw Error(
            'Review current reporting access before starting another work update.',
          );
        await (fresh
          ? entry.session.startFresh()
          : entry.session.startCurrent());
        entry.current =
          entry.session.view.values ?? entry.session.view.currentValues;
        entry.copies = [];
        entry.historyLoaded = false;
        entry.next = null;
        entry.message =
          'The earlier report is retained independently. A new daily report is open; nothing in this new form has been queued.';
        publish(entry);
      }),
    history: (cursor = '') =>
      run(async () => {
        const entry = binding.current;
        const page = entry
          ? await entry.session.history(cursor)
          : await readProjectDailyReportHistory(projectId, cursor);
        if (entry) {
          entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
          entry.next = page.next;
          entry.historyLoaded = true;
          publish(entry);
        } else if (live.current)
          setState((prior) => ({
            ...prior,
            copies: cursor ? [...prior.copies, ...page.items] : page.items,
            next: page.next,
            historyLoaded: true,
          }));
      }),
    checkReceipt: () =>
      run(async () => {
        const entry = binding.current;
        if (!entry) throw Error('Open the original daily report first.');
        await entry.session.checkReceipt();
        entry.message =
          entry.session.view.status === 'done'
            ? 'The exact original daily report receipt is confirmed.'
            : 'Original daily report receipt check requested. Sync checks acknowledgment without sending another work update.';
        publish(entry);
      }),
  };
  return (
    <div id="project-daily-report">
      <button
        type="button"
        className="pv2-button"
        disabled={state.busy || state.pendingWrites > 0}
        onClick={() => {
          void run(load);
        }}
      >
        Review saved daily report
      </button>
      {!inventory && (
        <p role="status">
          Sync and reopen this exact project to review daily reports.
        </p>
      )}
      {!state.view && inventory?.message && (
        <p role="status">{inventory.message}</p>
      )}
      <ProjectDailyReportPanel
        projectId={projectId}
        state={{
          ...state,
          changed: !!state.view && scope !== (selection?.scope ?? null),
        }}
        selection={selection}
        controls={controls}
      />
    </div>
  );
}
