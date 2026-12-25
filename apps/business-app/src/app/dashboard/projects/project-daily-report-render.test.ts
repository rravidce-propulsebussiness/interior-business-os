import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Sessions from './project-daily-report-session';
import type * as Cancellations from './project-daily-report-cancellation';
import { ProjectDailyReportProvider } from './project-daily-report-context';
import { ProjectDailyReportPanel } from './project-daily-report-editor';
import { ProjectDailyReportFields } from './project-daily-report-fields';
import { SiteReportForm } from './project-v2-forms';
import {
  ProjectDailyReportCancellationControl,
  ProjectDailyReportCancellationHistory,
  ProjectDailyReportCancellationPanel,
} from './project-daily-report-cancellation-review';
import {
  ProjectDailyReportRetainedReport,
  ProjectDailyReportRetainedRow,
  ProjectDailyReportSavedReports,
} from './project-daily-report-saved';
import { ProjectDailyReportEntryReview } from './project-daily-report-entry-review';
import {
  projectDailyReportIndex,
  selectProjectDailyReport,
} from './project-daily-report-model';
import { newProjectDailyReportForm } from './project-daily-report-schema';
import { PROJECT_DAILY_REPORT_FIELDS } from './project-daily-report-types';
import {
  doneView,
  form,
  nativeView,
  other,
  policy,
  projectId,
  provider,
  submissionId,
  target,
} from './project-daily-report.test-fixtures';
import type { ProjectDailyReportCancellationReview } from './project-daily-report-cancellation';

const mock = vi.hoisted(() => ({
  local: true,
  open: vi.fn(),
  entry: vi.fn(),
  history: vi.fn(),
  saved: vi.fn(),
  cancel: vi.fn(),
  cancelled: vi.fn(),
  server: vi.fn(),
  legacy: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mock.local }));
vi.mock('./project-daily-report-session', async (original) => ({
  ...(await original<typeof Sessions>()),
  openProjectDailyReportSession: mock.open,
  openProjectDailyReportEntry: mock.entry,
  readProjectDailyReportHistory: mock.history,
  openProjectDailyReportSaved: mock.saved,
}));
vi.mock('./project-daily-report-cancellation', async (original) => ({
  ...(await original<typeof Cancellations>()),
  openProjectDailyReportCancellation: mock.cancel,
  openProjectDailyReportCancellationHistory: mock.cancelled,
}));
vi.mock('./[id]/site/actions', () => ({
  saveProjectSite: mock.server,
  uploadProjectSiteMedia: vi.fn(),
}));
vi.mock('./[id]/site/stage-checklist-actions', () => ({
  recordHomeownerDirectSupplierCashPayment: vi.fn(),
  saveProjectMaterials: vi.fn(),
}));
vi.mock('./[id]/site/construction-actions', () => ({
  syncConstructionFromProjectAgreement: vi.fn(),
  assignConstructionRole: vi.fn(),
  deactivateConstructionRole: vi.fn(),
}));
vi.mock('./[id]/site/agreement-actions', () => ({
  createAgreementException: vi.fn(),
  saveSignedAgreement: vi.fn(),
  waiveProjectAdvance: vi.fn(),
}));
vi.mock('./project-agreement-actions', () => ({
  prepareAgreementFromProjectQuote: vi.fn(),
}));
vi.mock('../finance/actions', () => ({ financeCommand: vi.fn() }));
vi.mock('./project-design-actions', () => ({ submitProjectDrawing: vi.fn() }));
vi.mock('../../../lib/mobile-form', () => ({ queueOnPhone: mock.legacy }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
beforeEach(() => {
  mock.local = true;
  vi.clearAllMocks();
});
const panel = (): ComponentProps<typeof ProjectDailyReportPanel> => ({
  projectId,
  state: {
    view: nativeView(),
    form: form(),
    busy: false,
    pendingWrites: 0,
    failed: false,
    changed: false,
    message: '',
    copies: [],
    historyLoaded: false,
    next: null,
  },
  selection: selectProjectDailyReport(
    projectDailyReportIndex(provider()),
    projectId,
  ),
  controls: {
    change: vi.fn(),
    submit: vi.fn(),
    review: vi.fn(),
    start: vi.fn(),
    history: vi.fn(),
    checkReceipt: vi.fn(),
  },
});
const render = (props = panel()) =>
  renderToStaticMarkup(createElement(ProjectDailyReportPanel, props));
const cancellation = (): ProjectDailyReportCancellationReview => ({
  supported: true,
  projectId,
  key: submissionId,
  target,
  values: form(),
  status: 'review',
  token: 'a'.repeat(64),
  canCancel: true,
  reason: 'This exact original report has never been sent.',
});

describe('shared daily report fields and retained editor rendering', () => {
  it('keeps the website eight fields, original grouping/defaults and canonical action', () => {
    mock.local = false;
    const html = renderToStaticMarkup(
      createElement(SiteReportForm, { id: projectId }),
    );
    for (const key of PROJECT_DAILY_REPORT_FIELDS)
      expect(html.match(new RegExp('name="' + key + '"', 'g'))).toHaveLength(1);
    expect(html.match(/class="pv2-two"/g)).toHaveLength(3);
    expect(html).toContain('Save daily work update');
    expect(html).toContain('type="date"');
    expect(html.match(/type="number"/g)).toHaveLength(2);
    expect(html).toMatch(/name="worker_count"[^>]*value="0"/);
    expect(html).not.toMatch(/name="tomorrow_workers"[^>]*value="0"/);
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain('Review saved daily report');
    expect(mock.server).not.toHaveBeenCalled();
    expect(mock.legacy).not.toHaveBeenCalled();
  });
  it('mounts the same eight native fields without reading, seeding, queueing or invoking legacy command transport during render', () => {
    const html = renderToStaticMarkup(
      createElement(
        ProjectDailyReportProvider,
        provider(),
        createElement(SiteReportForm, { id: projectId }),
      ),
    );
    for (const key of PROJECT_DAILY_REPORT_FIELDS)
      expect(html.match(new RegExp('name="' + key + '"', 'g'))).toHaveLength(1);
    expect(html).toContain('Review saved daily report');
    expect(html).not.toContain('type="number"');
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('type="file"');
    expect(html).toMatch(
      /<input(?=[^>]*name="report_date")(?=[^>]*disabled="")[^>]*>/,
    );
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.server).not.toHaveBeenCalled();
    expect(mock.legacy).not.toHaveBeenCalled();
  });
  it('keeps missing native source information visibly held', () => {
    const html = renderToStaticMarkup(
      createElement(SiteReportForm, { id: projectId }),
    );
    expect(html).toContain('Sync and reopen this exact project');
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
    expect(html).not.toContain('Queue saved daily report');
  });
  it('preserves invalid numeric/date spelling through controlled textual inputs and keeps all other original text', () => {
    const values = {
      ...form(),
      report_date: '2026-13-',
      worker_count: '1e+',
      tomorrow_workers: ' ',
      blockers: 'x'.repeat(2001),
    };
    const html = renderToStaticMarkup(
      createElement(ProjectDailyReportFields, { values, change: vi.fn() }),
    );
    expect(html).toContain('value="2026-13-"');
    expect(html).toContain('value="1e+"');
    expect(html).toContain('value=" "');
    expect(html).toContain('x'.repeat(2001));
    expect(html).not.toContain('type="number"');
    expect(html).toContain('maxLength="128"');
    expect(html).toContain('maxLength="16000"');
  });
  it('shows all exact saved raw strings and lets native authorize queueing separately', () => {
    const props = panel();
    const html = render(props);
    expect(html).toContain('value="  +005 "');
    expect(html).toContain('>  Installed first floor beams  </textarea>');
    expect(html).toContain('>  Beam dimensions checked  </textarea>');
    expect(html).toContain('Queue saved daily report');
    expect(html).not.toMatch(/disabled=""[^>]*>Queue saved daily report/);
    expect(props.controls.submit).not.toHaveBeenCalled();
  });
  it('keeps text editable during pending saves but holds queue and source review until the final acknowledgment', () => {
    const props = panel();
    props.state.pendingWrites = 2;
    const html = render(props);
    expect(html).toContain('Saving report text on this phone');
    expect(html).not.toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved daily report/);
    expect(html).toMatch(/disabled=""[^>]*>Review current report source/);
  });
  it('preserves visible raw text after storage failure and does not substitute the last acknowledged form', () => {
    const props = panel();
    props.state.form.completed_work = 'New observed work not yet saved';
    props.state.failed = true;
    props.state.message = 'Storage full';
    const html = render(props);
    expect(html).toContain('New observed work not yet saved');
    expect(html).toContain('Storage full');
    expect(html).toMatch(/disabled=""[^>]*>Queue saved daily report/);
    expect(html).not.toMatch(/disabled=""[^>]*>Review current report source/);
  });
  it('holds an aged date without clearing it or requiring another report/photo', () => {
    const props = panel();
    props.state.form.report_date = '2026-12-15';
    props.state.view!.values = props.state.form;
    props.state.view!.canSubmit = false;
    const html = render(props);
    expect(html).toContain('value="2026-12-15"');
    expect(html).toContain('outside the current server report window');
    expect(html).not.toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved daily report/);
    expect(html).not.toContain('Archive unsent copy and start again');
    expect(html).not.toContain('type="file"');
  });
  it('holds changed source authority instead of automatically retargeting the original work update', () => {
    const props = panel();
    props.state.changed = true;
    props.selection!.target = { context: other };
    const html = render(props);
    expect(html).toContain(
      'reporting phase, access or server date window changed',
    );
    expect(html).toContain('  Installed first floor beams  ');
    expect(html).toMatch(/disabled=""[^>]*>Queue saved daily report/);
    expect(props.controls.change).not.toHaveBeenCalled();
  });
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'keeps %s fields immutable while offering an explicit independent next report',
    (status) => {
      const props = panel();
      props.state.view =
        status === 'done'
          ? doneView()
          : {
              ...nativeView(),
              status,
              submissionId,
              canSave: false,
              canSubmit: false,
              canStartCurrent: true,
            };
      const html = render(props);
      expect(html).toMatch(/<textarea[^>]*disabled=""/);
      expect(html).not.toContain('Queue saved daily report');
      expect(html).toContain('Start another daily report');
      expect(props.controls.start).not.toHaveBeenCalled();
      if (status === 'done')
        expect(html).toContain(
          'Manager review and construction progress remain separate',
        );
    },
  );
  it('does not expose another start while native child retention/new-draft acknowledgment is outstanding', () => {
    const props = panel();
    props.state.view = {
      ...nativeView(),
      status: 'pending',
      submissionId,
      canSave: false,
      canSubmit: false,
      canStartCurrent: true,
    };
    props.state.busy = true;
    const html = render(props);
    expect(html).toContain('  Installed first floor beams  ');
    expect(html).not.toContain('Start another daily report');
    expect(html).toMatch(/disabled=""[^>]*>Review current report source/);
  });
  it('shows a new form only from native acknowledged defaults and keeps it unqueued', () => {
    const props = panel();
    props.state.form = newProjectDailyReportForm(policy);
    props.state.view = {
      ...nativeView(),
      values: props.state.form,
      canSubmit: false,
    };
    const html = render(props);
    expect(html).toContain('value="' + policy.today + '"');
    expect(html).toMatch(/name="worker_count"[^>]*value="0"/);
    expect(html).toMatch(/disabled=""[^>]*>Queue saved daily report/);
    expect(props.controls.submit).not.toHaveBeenCalled();
  });
  it('keeps complete read-only access and original receipts visible after the reporting state disappears', () => {
    const props = panel();
    props.selection = null;
    props.state.view = {
      ...doneView(),
      currentTarget: null,
      canStartCurrent: false,
    };
    const html = render(props);
    expect(html).toContain('Original daily report acknowledged');
    expect(html).toContain('No current editable reporting source');
    expect(html).toContain('value="  +005 "');
    expect(html).not.toContain('Start another daily report');
  });
  it('shows independent queued, cancelled and raw history without exposing another write control', () => {
    const props = panel();
    props.readOnly = true;
    props.selection = null;
    props.state.view = null;
    props.state.form = newProjectDailyReportForm();
    props.state.historyLoaded = true;
    props.state.copies = [
      {
        id: 'b'.repeat(64),
        status: 'pending',
        target,
        values: form(),
        submissionId,
        receipt: null,
      },
      {
        id: 'c'.repeat(64),
        status: 'draft',
        target,
        values: { ...form(), worker_count: '1e+' },
        submissionId: null,
        receipt: null,
      },
      {
        id: 'd'.repeat(64),
        status: 'cancelled',
        target,
        values: form(),
        submissionId: other,
        receipt: null,
      },
    ];
    const html = render(props);
    expect(html).toContain('Queued for Sync');
    expect(html).toContain('Cancelled before dispatch');
    expect(html).toContain('1e+');
    expect(html).toContain('Review this original daily report');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('Queue saved daily report');
    expect(mock.entry).not.toHaveBeenCalled();
  });
});

describe('daily report recovery discovery and native-proven cancellation', () => {
  it('mounts saved/history/older-entry controls without reading private storage during render', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(ProjectDailyReportSavedReports),
        createElement(ProjectDailyReportCancellationHistory),
        createElement(ProjectDailyReportRetainedReport, { projectId }),
        createElement(ProjectDailyReportEntryReview, {
          projectId,
          entryKey: submissionId,
        }),
      ),
    );
    expect(html).toContain('Saved daily reports');
    expect(html).toContain('Cancelled daily reports');
    expect(html).toContain('Open saved daily report');
    expect(html).toContain('Review this original daily report');
    for (const method of [
      mock.open,
      mock.entry,
      mock.saved,
      mock.cancelled,
      mock.history,
    ])
      expect(method).not.toHaveBeenCalled();
  });
  it('addresses a Phone saves row by its original entry UUID rather than opening the current raw project report', () => {
    const row = {
      key: submissionId,
      kind: 'site' as const,
      state: 'review' as const,
      label: 'Earlier daily report',
      input: { operation: 'site_report', projectId, target, values: form() },
    };
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(ProjectDailyReportRetainedRow, { row }),
        createElement(ProjectDailyReportCancellationControl, { row }),
      ),
    );
    expect(html).toContain('Review retained daily report');
    expect(html).toContain('Review daily report cancellation');
    expect(html).not.toContain('Cancel unsent daily report and keep copy');
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.entry).not.toHaveBeenCalled();
    expect(mock.cancel).not.toHaveBeenCalled();
  });
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'does not infer cancellation from %s phase',
    (status) => {
      const html = renderToStaticMarkup(
        createElement(ProjectDailyReportCancellationPanel, {
          review: { ...cancellation(), status, canCancel: false },
          busy: false,
          unconfirmed: false,
          cancel: vi.fn(),
        }),
      );
      expect(html).toContain('  +005 ');
      expect(html).toContain('Not specified');
      expect(html).not.toContain('Cancel unsent daily report and keep copy');
    },
  );
  it('retains all original text when cancellation is unconfirmed and offers only the same-cancellation retry', () => {
    const cancel = vi.fn();
    const html = renderToStaticMarkup(
      createElement(ProjectDailyReportCancellationPanel, {
        review: cancellation(),
        busy: false,
        unconfirmed: true,
        cancel,
      }),
    );
    expect(html).toContain('Retry same cancellation');
    expect(html).toContain('  Installed first floor beams  ');
    expect(html).toContain('  +005 ');
    expect(cancel).not.toHaveBeenCalled();
  });
  it('labels a terminal local cancellation separately from an acknowledged work update', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectDailyReportCancellationPanel, {
        review: {
          ...cancellation(),
          status: 'cancelled',
          canCancel: false,
          archive: 'c'.repeat(64),
          cancellation: other,
        },
        busy: false,
        unconfirmed: false,
        cancel: vi.fn(),
      }),
    );
    expect(html).toContain('Cancelled before dispatch');
    expect(html).not.toContain('already has a server acknowledgment');
    expect(html).not.toContain('Retry same cancellation');
    expect(html).toContain('  Beam dimensions checked  ');
  });
});
