import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestProjectDailyReportReview } from '../app/dashboard/projects/project-daily-report-review';
import {
  sameProjectGateAuthority,
  sameProjectScheduleAuthority,
  sameProjectStageQcAuthority,
  sameProjectDailyReportAuthority,
  sameProjectStageLifecycleAuthority,
  sameProjectMarketplaceRequestAuthority,
} from '../app/dashboard/projects/project-schedule-review';

const projectId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const stageId = '33333333-3333-4333-8333-333333333333';
const target = { context: '55555555-5555-4555-8555-555555555555' };
const grant = { schemaVersion: 1 as const, complete: true, submit: true };
const root = 'https://local.test/dashboard/projects/' + projectId;
type Review = CustomEvent<{
  projectId: string;
  organizationId: string;
  target: typeof target;
  complete: (unchanged: boolean) => void;
}>;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function page(path = '/execution') {
  const events = new EventTarget();
  const location = { href: root + path };
  const dispatch = vi.fn((event: Event) => events.dispatchEvent(event));
  vi.stubGlobal('window', {
    location,
    setTimeout,
    clearTimeout,
    dispatchEvent: dispatch,
  });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  return {
    location,
    dispatch,
    fetch,
    listen: (handle: (event: Review) => void) =>
      events.addEventListener('business-project-daily-report-review', (event) =>
        handle(event as Review),
      ),
  };
}

describe('explicit daily report review stays on its exact active project', () => {
  it.each(['', '/execution'])(
    'asks the active %s view to review a cloned exact target without a write',
    async (path) => {
      const p = page(path);
      p.listen((event) => {
        event.preventDefault();
        expect(event.detail).toMatchObject({
          projectId,
          organizationId,
          target,
        });
        expect(event.detail.target).not.toBe(target);
        event.detail.complete(true);
      });
      await expect(
        requestProjectDailyReportReview(projectId, organizationId, target),
      ).resolves.toBe(true);
      expect(p.dispatch).toHaveBeenCalledOnce();
      expect(p.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    '/labour',
    '/procurement',
    '/checks',
    '/timeline',
    '/execution/other',
  ])('does not dispatch from an unrelated %s route', async (path) => {
    const p = page(path);
    await expect(
      requestProjectDailyReportReview(projectId, organizationId, target),
    ).resolves.toBe(false);
    expect(p.dispatch).not.toHaveBeenCalled();
  });

  it('rejects navigation during a reply and cannot be upgraded by a later callback', async () => {
    const p = page();
    p.listen((event) => {
      event.preventDefault();
      p.location.href = root + '/checks';
      event.detail.complete(true);
      p.location.href = root + '/execution';
      event.detail.complete(true);
    });
    await expect(
      requestProjectDailyReportReview(projectId, organizationId, target),
    ).resolves.toBe(false);
  });

  it('holds an unhandled review or changed-source reply without opening a write channel', async () => {
    const p = page();
    await expect(
      requestProjectDailyReportReview(projectId, organizationId, target),
    ).resolves.toBe(false);
    p.listen((event) => {
      event.preventDefault();
      event.detail.complete(false);
    });
    await expect(
      requestProjectDailyReportReview(projectId, organizationId, target),
    ).resolves.toBe(false);
    expect(p.fetch).not.toHaveBeenCalled();
  });

  it('bounds a lost native review reply and ignores a late acknowledgement', async () => {
    vi.useFakeTimers();
    const p = page();
    let reply: Review['detail']['complete'] | undefined;
    p.listen((event) => {
      event.preventDefault();
      reply = event.detail.complete;
    });
    const result = requestProjectDailyReportReview(
      projectId,
      organizationId,
      target,
    );
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBe(false);
    reply!(true);
    await expect(result).resolves.toBe(false);
  });

  it('refuses malformed identity or source context before dispatch', async () => {
    const p = page();
    await expect(
      requestProjectDailyReportReview('other', organizationId, target),
    ).resolves.toBe(false);
    await expect(
      requestProjectDailyReportReview(projectId, '', target),
    ).resolves.toBe(false);
    await expect(
      requestProjectDailyReportReview(projectId, organizationId, {
        ...target,
        context: 'unknown',
      }),
    ).resolves.toBe(false);
    expect(p.dispatch).not.toHaveBeenCalled();
  });
});

function authority() {
  return {
    module: 'project-workspaces:' + projectId,
    props: {
      id: projectId,
      data: {
        project: { id: projectId, status: 'active' },
        org: organizationId,
        email: 'fixture@example.test',
        permissions: {
          manage: true,
          finance: true,
          contractManage: true,
          payments: true,
          purchases: true,
          purchaseManage: true,
          team: true,
          quotation: true,
          linkQuotation: false,
        },
        site: { role: 'manager', canManage: true },
        stageQc: { canReview: false, isOwner: true, inspectorAssigned: false },
        materialAccess: { canOrder: true, canApprove: true, grants: [] },
        flow: { userId: stageId, curing: null },
        agreement: { canAuthorizeException: false },
        stages: [{ id: stageId, activities: ['Unfinished neighboring form'] }],
      },
      clientAccess: null,
      stageQcAccess: { ...grant, upload: true },
      dailyReportAccess: { ...grant },
      dailyReportTarget: { ...target },
      dailyReportPolicy: {
        today: '2026-12-23',
        minDate: '2026-12-16',
        maxDate: '2026-12-24',
      },
      marketplaceRequestAccess: { ...grant },
      lifecycleAccess: { ...grant },
      gateAccess: { ...grant },
      scheduleAccess: { ...grant },
    },
    shell: { navigation: [{ href: '/dashboard/projects', label: 'Projects' }] },
  };
}

describe('daily report review retains neighboring forms under unchanged authority', () => {
  it('replaces its source, policy and grant without replacing another raw form', () => {
    const before = authority(),
      after = authority();
    after.props.dailyReportAccess.submit = false;
    after.props.dailyReportTarget.context = stageId;
    after.props.dailyReportPolicy = {
      today: '2026-12-24',
      minDate: '2026-12-17',
      maxDate: '2026-12-25',
    };
    after.props.data.stages = [];
    expect(sameProjectDailyReportAuthority(before, after)).toBe(true);
    for (const compare of [
      sameProjectGateAuthority,
      sameProjectScheduleAuthority,
      sameProjectStageLifecycleAuthority,
      sameProjectMarketplaceRequestAuthority,
      sameProjectStageQcAuthority,
    ]) {
      expect(compare(before, before)).toBe(true);
      expect(compare(before, after)).toBe(false);
    }
  });
  it.each([
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
    'stageQcAccess',
  ] as const)('locks a changed or absent independent %s grant', (field) => {
    const before = authority(),
      after = authority();
    after.props[field].submit = false;
    expect(sameProjectDailyReportAuthority(before, after)).toBe(false);
    delete (after.props as Partial<typeof after.props>)[field];
    expect(sameProjectDailyReportAuthority(before, after)).toBe(false);
  });
  it('locks when adjacent QC photograph upload permission changes', () => {
    const before = authority(),
      after = authority();
    after.props.stageQcAccess.upload = false;
    expect(sameProjectDailyReportAuthority(before, after)).toBe(false);
  });
  it.each(['manage', 'payments', 'team', 'purchaseManage'] as const)(
    'locks a broader %s permission change',
    (permission) => {
      const before = authority(),
        after = authority();
      after.props.data.permissions[permission] = false;
      expect(sameProjectDailyReportAuthority(before, after)).toBe(false);
    },
  );
  it('locks another actor, company, site role, or navigation descriptor', () => {
    const before = authority();
    for (const change of [
      (next: ReturnType<typeof authority>) => {
        next.props.data.org = stageId;
      },
      (next: ReturnType<typeof authority>) => {
        next.props.data.flow.userId = organizationId;
      },
      (next: ReturnType<typeof authority>) => {
        next.props.data.site.role = 'watchman';
      },
      (next: ReturnType<typeof authority>) => {
        next.shell.navigation.push({
          href: '/dashboard/finance',
          label: 'Finance',
        });
      },
    ]) {
      const after = authority();
      change(after);
      expect(sameProjectDailyReportAuthority(before, after)).toBe(false);
    }
  });
});
