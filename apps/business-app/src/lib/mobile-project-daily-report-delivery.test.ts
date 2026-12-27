import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  services: vi.fn(),
  authenticate: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: mock.services,
  activeOrganization: mock.active,
}));
vi.mock('../app/dashboard/projects/[id]/site/r2-media', () => ({
  r2MediaEnabled: vi.fn(),
  r2MediaKey: vi.fn(),
  r2MediaHash: vi.fn(),
  r2MediaPut: vi.fn(),
  r2MediaDelete: vi.fn(),
}));
import { deliverProjectDailyReport } from '../app/api/mobile/editor/project-daily-report';
import {
  lookupProjectDailyReport,
  submitProjectDailyReport,
} from '../app/dashboard/projects/[id]/site/daily-report-actions';
import { saveProjectSite } from '../app/dashboard/projects/[id]/site/actions';
import {
  reportActor,
  reportCommand,
  reportDatabaseReceipt,
  reportId,
  reportOrg,
  reportOther,
  reportProject,
  reportSubmission,
} from './mobile-project-daily-report-fixtures';
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: mock.authenticate },
  });
  mock.authenticate.mockResolvedValue({ id: reportActor });
  mock.active.mockResolvedValue({ organizationId: reportOrg });
  mock.rpc.mockResolvedValue({ data: reportDatabaseReceipt(), error: null });
});
const args = (command = reportCommand()) => ({
  p_org: reportOrg,
  p_project: reportProject,
  p_target: command.target,
  p_values: command.values,
  p_submission: reportSubmission,
});
describe('one canonical daily-report command and pure original receipt lookup', () => {
  it('passes all eight original strings to the fixed atomic writer and accepts its exact receipt', async () => {
    const command = reportCommand();
    expect(await deliverProjectDailyReport(command, reportSubmission)).toEqual({
      ok: true,
      ...command,
      submissionId: reportSubmission,
      reportId,
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_report_commit',
      args(),
    );
    expect(mock.authenticate).toHaveBeenCalledOnce();
  });
  it('looks up an aged original without dispatching or checking a new server-day policy', async () => {
    const command = reportCommand();
    command.values.report_date = '2024-02-29';
    mock.rpc.mockResolvedValue({
      data: reportDatabaseReceipt(command),
      error: null,
    });
    expect(
      await deliverProjectDailyReport(command, reportSubmission, true),
    ).toMatchObject({ ok: true, values: command.values });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_report_receipt_read',
      args(command),
    );
  });
  it.each([null, {}, true, { saved: true }])(
    'holds unknown or malformed receipt %# with no fallback',
    async (data) => {
      mock.rpc.mockResolvedValue({ data, error: null });
      expect(
        await lookupProjectDailyReport(reportCommand(), reportSubmission),
      ).toMatchObject({ ok: false });
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'project_site_report_receipt_read',
        args(),
      );
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );
  it.each([
    { organization_id: reportOther },
    { project_id: reportOther },
    { submission_id: reportOther },
    { report_id: 'invalid' },
    { target: { context: reportOther } },
    { values: { ...reportCommand().values, worker_count: '5' } },
    { values: { ...reportCommand().values, tomorrow_workers: '0' } },
    {
      values: {
        ...reportCommand().values,
        completed_work: reportCommand().values.completed_work.trim(),
      },
    },
    { accepted: true },
  ])('rejects a mismatched original acknowledgment %#', async (patch) => {
    mock.rpc.mockResolvedValue({
      data: { ...reportDatabaseReceipt(), ...patch },
      error: null,
    });
    expect(
      await submitProjectDailyReport(reportCommand(), reportSubmission),
    ).toMatchObject({ ok: false });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
    expect(mock.revalidate).not.toHaveBeenCalled();
  });
  it.each(['commit', 'lookup'])(
    'preserves accepted %s even when cache invalidation fails',
    async (kind) => {
      mock.revalidate.mockImplementation(() => {
        throw Error('refresh unavailable');
      });
      expect(
        await deliverProjectDailyReport(
          reportCommand(),
          reportSubmission,
          kind === 'lookup',
        ),
      ).toMatchObject({ ok: true, reportId });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it.each(['42501', '40001', '22023', '08006'])(
    'retains uncertainty/refusal %s without retry',
    async (code) => {
      mock.rpc.mockResolvedValue({
        data: null,
        error: { code, message: 'Original report remains held' },
      });
      expect(
        await deliverProjectDailyReport(reportCommand(), reportSubmission),
      ).toEqual({ ok: false, message: 'Original report remains held' });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it('retains transport uncertainty without silently resubmitting', async () => {
    mock.rpc.mockRejectedValue(Error('Reply lost'));
    expect(
      await submitProjectDailyReport(reportCommand(), reportSubmission),
    ).toEqual({ ok: false, message: 'Reply lost' });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it.each(['auth', 'company'])(
    'requires current %s before any database access',
    async (kind) => {
      if (kind === 'auth')
        mock.authenticate.mockRejectedValue(Error('Sign in'));
      else mock.active.mockResolvedValue(null);
      expect(
        await submitProjectDailyReport(reportCommand(), reportSubmission),
      ).toMatchObject({ ok: false });
      expect(mock.rpc).not.toHaveBeenCalled();
    },
  );
  it.each(['uuid', 'raw', 'kind', 'lookup'])(
    'rejects invalid %s before services or dispatch',
    async (kind) => {
      const command = reportCommand();
      const value =
        kind === 'raw'
          ? { ...command, values: { ...command.values, worker_count: '' } }
          : kind === 'kind'
            ? { ...command, operation: 'report_add' }
            : command;
      expect(
        await deliverProjectDailyReport(
          value,
          kind === 'uuid' ? 'bad' : reportSubmission,
          kind === 'lookup' ? ('true' as never) : false,
        ),
      ).toMatchObject({ ok: false });
      expect(mock.services).not.toHaveBeenCalled();
    },
  );
});
describe('existing website report acknowledgment boundary', () => {
  const form = () => {
    const value = new FormData();
    for (const [key, text] of Object.entries(reportCommand().values))
      value.set(key, text);
    return value;
  };
  it('keeps canonical raw arguments and accepted success through view refresh failure', async () => {
    mock.rpc.mockResolvedValue({
      data: { id: reportId, action: 'report_add' },
      error: null,
    });
    mock.revalidate.mockImplementation(() => {
      throw Error('refresh unavailable');
    });
    expect(await saveProjectSite(reportProject, 'report_add', form())).toEqual({
      saved: true,
      message: 'Daily report saved.',
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith('project_site_command', {
      p_organization_id: reportOrg,
      p_project_id: reportProject,
      p_action: 'report_add',
      p_input: reportCommand().values,
    });
  });
  it.each([
    null,
    {},
    true,
    { id: reportId, action: 'material_add' },
    { id: reportId, action: 'report_add', saved: true },
  ])('does not claim empty or wrong canonical success %#', async (data) => {
    mock.rpc.mockResolvedValue({ data, error: null });
    expect(
      await saveProjectSite(reportProject, 'report_add', form()),
    ).toMatchObject({ saved: false });
    expect(mock.revalidate).not.toHaveBeenCalled();
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
});
