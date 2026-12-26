import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ services: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({ pageServices: mock.services }));
import {
  coherentProjectDailyReportContext,
  loadProjectDailyReportContext,
  parseProjectDailyReportContext,
} from '../app/dashboard/projects/project-daily-report-data';
import {
  reportOrg,
  reportOther,
  reportPolicy,
  reportProject,
  reportTarget,
} from './mobile-project-daily-report-fixtures';
const data = (patch: Record<string, unknown> = {}) => ({
  organization_id: reportOrg,
  project_id: reportProject,
  complete: true,
  can_submit: true,
  target: reportTarget,
  policy: reportPolicy,
  reason: null,
  ...patch,
});
const parse = (value: unknown = data()) =>
  parseProjectDailyReportContext(value, reportOrg, reportProject);
const rich = (patch: Record<string, unknown> = {}) => ({
  site: {
    stage: 'execution',
    role: 'site_engineer',
    canManage: false,
    ...patch,
  },
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({ client: { rpc: mock.rpc } });
  mock.rpc.mockResolvedValue({ data: data(), error: null });
});
describe('authoritative append-only report source and date policy', () => {
  it('reads one stable source without initializing state or dispatching', async () => {
    const context = await loadProjectDailyReportContext(
      reportOrg,
      reportProject,
    );
    expect(context).toEqual({
      access: { schemaVersion: 1, complete: true, submit: true },
      target: reportTarget,
      policy: reportPolicy,
      reason: null,
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_report_context',
      { p_org: reportOrg, p_project: reportProject },
    );
    expect(coherentProjectDailyReportContext(rich() as never, context)).toEqual(
      context,
    );
  });
  it.each([
    { organization_id: reportOther },
    { project_id: reportOther },
    { complete: false },
    { target: null },
    { policy: null },
    { reason: '' },
    { reason: 'Partial read' },
    { target: { ...reportTarget, version: 1 } },
    { policy: { ...reportPolicy, maxDate: '2026-12-25' } },
    { partial: true },
  ])('rejects foreign partial or incoherent source metadata %#', (patch) => {
    expect(() => parse(data(patch))).toThrow();
  });
  it('holds an incomplete source with its explicit reason and no partial authority', () => {
    const context = parse(
      data({
        complete: false,
        can_submit: false,
        target: null,
        policy: null,
        reason: 'Current project source could not be read.',
      }),
    );
    expect(context.access).toEqual({
      schemaVersion: 1,
      complete: false,
      submit: false,
    });
    expect(coherentProjectDailyReportContext({ site: null }, context)).toEqual(
      context,
    );
  });
  it.each([
    { target: reportTarget },
    { policy: reportPolicy },
    { can_submit: true },
    { reason: null },
  ])('never mixes incomplete context with partial privilege %#', (patch) => {
    expect(() =>
      parse(
        data({
          complete: false,
          can_submit: false,
          target: null,
          policy: null,
          reason: 'Source unavailable',
          ...patch,
        }),
      ),
    ).toThrow();
  });
  it('keeps current source and server policy for read-only historical recovery', () => {
    const context = parse(data({ can_submit: false }));
    expect(
      coherentProjectDailyReportContext(
        rich({ role: 'watchman' }) as never,
        context,
      ),
    ).toEqual(context);
    expect(context.target).toEqual(reportTarget);
    expect(context.policy).toEqual(reportPolicy);
  });
  it.each(['design', 'client_approved', 'handover'])(
    'exposes an existing %s source without a fresh report grant',
    (stage) => {
      const context = parse(data({ can_submit: false }));
      expect(
        coherentProjectDailyReportContext(rich({ stage }) as never, context),
      ).toEqual(context);
    },
  );
  it('keeps an absent site uninitialized with a read-only date policy', () => {
    const context = parse(data({ can_submit: false, target: null }));
    expect(coherentProjectDailyReportContext({ site: null }, context)).toEqual(
      context,
    );
    expect(
      coherentProjectDailyReportContext(
        rich({ stage: 'not_started', role: '' }) as never,
        context,
      ),
    ).toEqual(context);
  });
  it.each(['stage', 'role', 'grant', 'absent', 'target'])(
    'rejects mismatched canonical rich %s',
    (kind) => {
      const context = parse();
      const workspace = rich();
      if (kind === 'stage') workspace.site.stage = 'handover';
      if (kind === 'role') workspace.site.role = 'watchman';
      if (kind === 'grant') context.access.submit = false;
      if (kind === 'target') context.target = null;
      expect(() =>
        coherentProjectDailyReportContext(
          kind === 'absent' ? { site: null } : (workspace as never),
          context,
        ),
      ).toThrow();
    },
  );
  it.each([
    { role: 'manager', canManage: false },
    { role: '', canManage: true },
  ])('accepts the current canonical manager grant %#', (patch) => {
    expect(
      coherentProjectDailyReportContext(rich(patch) as never, parse()).access
        .submit,
    ).toBe(true);
  });
  it('holds a denied refresh without any source-creation fallback', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect(
      await loadProjectDailyReportContext(reportOrg, reportProject),
    ).toMatchObject({
      access: { complete: false, submit: false },
      target: null,
      policy: null,
    });
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('does not turn an unknown server failure into a complete empty source', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: '08006' } });
    await expect(
      loadProjectDailyReportContext(reportOrg, reportProject),
    ).rejects.toThrow();
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('rejects malformed tenant identity before reading', async () => {
    await expect(
      loadProjectDailyReportContext('bad', reportProject),
    ).rejects.toThrow();
    expect(mock.services).not.toHaveBeenCalled();
  });
});
