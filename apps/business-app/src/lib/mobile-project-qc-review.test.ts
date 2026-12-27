import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestProjectStageQcReview } from '../app/dashboard/projects/project-stage-qc-review';
import {
  sameProjectGateAuthority,
  sameProjectScheduleAuthority,
  sameProjectStageQcAuthority,
  sameProjectStageLifecycleAuthority,
  sameProjectMarketplaceRequestAuthority,
} from '../app/dashboard/projects/project-schedule-review';

const projectId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const stageId = '33333333-3333-4333-8333-333333333333';
const target = {
  stageId,
  stageTitle: 'Structural works',
  index: 0,
  title: 'Inspect foundation reinforcement',
  fieldCheckId: '44444444-4444-4444-8444-444444444444',
  fieldStatus: 'passed' as const,
  fieldActor: organizationId,
  context: '55555555-5555-4555-8555-555555555555:' + 'a'.repeat(32),
  version: 2,
  status: 'ready_for_qc' as const,
};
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

function page(path = '/timeline') {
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
      events.addEventListener('business-project-stage-qc-review', (event) =>
        handle(event as Review),
      ),
  };
}

describe('explicit on-site QC review stays on its exact active project', () => {
  it.each([
    '',
    '/overview',
    '/milestones',
    '/timeline',
    '/checks',
    '/execution',
  ])(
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
        requestProjectStageQcReview(projectId, organizationId, target),
      ).resolves.toBe(true);
      expect(p.dispatch).toHaveBeenCalledOnce();
      expect(p.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['/labour', '/procurement', '/timeline/other'])(
    'does not dispatch from an unrelated %s route',
    async (path) => {
      const p = page(path);
      await expect(
        requestProjectStageQcReview(projectId, organizationId, target),
      ).resolves.toBe(false);
      expect(p.dispatch).not.toHaveBeenCalled();
    },
  );

  it('rejects navigation during a reply and cannot be upgraded by a later callback', async () => {
    const p = page();
    p.listen((event) => {
      event.preventDefault();
      p.location.href = root + '/checks';
      event.detail.complete(true);
      p.location.href = root + '/timeline';
      event.detail.complete(true);
    });
    await expect(
      requestProjectStageQcReview(projectId, organizationId, target),
    ).resolves.toBe(false);
  });

  it('holds an unhandled review or changed-source reply without opening a write channel', async () => {
    const p = page();
    await expect(
      requestProjectStageQcReview(projectId, organizationId, target),
    ).resolves.toBe(false);
    p.listen((event) => {
      event.preventDefault();
      event.detail.complete(false);
    });
    await expect(
      requestProjectStageQcReview(projectId, organizationId, target),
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
    const result = requestProjectStageQcReview(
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
      requestProjectStageQcReview('other', organizationId, target),
    ).resolves.toBe(false);
    await expect(
      requestProjectStageQcReview(projectId, '', target),
    ).resolves.toBe(false);
    await expect(
      requestProjectStageQcReview(projectId, organizationId, {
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
      stageQcSources: [{ ...target }],
      stageQcPhotos: [
        { mediaId: stageId, generation: organizationId, version: 1 },
      ],
      marketplaceRequestAccess: { ...grant },
      lifecycleAccess: { ...grant },
      gateAccess: { ...grant },
      scheduleAccess: { ...grant },
    },
    shell: { navigation: [{ href: '/dashboard/projects', label: 'Projects' }] },
  };
}

describe('QC refresh retains other forms only under unchanged authority', () => {
  it('allows only its own grant and source projection to change', () => {
    const before = authority(),
      after = authority();
    after.props.stageQcAccess.submit = false;
    after.props.stageQcAccess.upload = false;
    after.props.stageQcPhotos[0]!.version++;
    after.props.stageQcSources[0]!.version++;
    after.props.data.stages = [];
    expect(sameProjectStageQcAuthority(before, after)).toBe(true);
    expect(sameProjectScheduleAuthority(before, after)).toBe(false);
    expect(sameProjectGateAuthority(before, after)).toBe(false);
  });

  it.each([
    'gateAccess',
    'scheduleAccess',
    'lifecycleAccess',
    'marketplaceRequestAccess',
  ] as const)('locks if independent %s changes or disappears', (field) => {
    const before = authority(),
      after = authority();
    after.props[field].submit = false;
    expect(sameProjectStageQcAuthority(before, after)).toBe(false);
    delete (after.props as Partial<typeof after.props>)[field];
    expect(sameProjectStageQcAuthority(before, after)).toBe(false);
  });

  it('an upload permission change locks every neighboring editor review', () => {
    const before = authority(),
      after = authority();
    after.props.stageQcAccess.upload = false;
    expect(sameProjectStageQcAuthority(before, after)).toBe(true);
    for (const compare of [
      sameProjectGateAuthority,
      sameProjectScheduleAuthority,
      sameProjectStageLifecycleAuthority,
      sameProjectMarketplaceRequestAuthority,
    ]) {
      expect(compare(before, before)).toBe(true);
      expect(compare(before, after)).toBe(false);
    }
  });

  it.each(['manage', 'payments', 'team', 'purchaseManage'] as const)(
    'locks a broader %s permission change',
    (permission) => {
      const before = authority(),
        after = authority();
      after.props.data.permissions[permission] = false;
      expect(sameProjectStageQcAuthority(before, after)).toBe(false);
    },
  );

  it('locks another actor, organization, QC authority, or navigation descriptor', () => {
    const before = authority();
    for (const change of [
      (next: ReturnType<typeof authority>) => {
        next.props.data.org = stageId;
      },
      (next: ReturnType<typeof authority>) => {
        next.props.data.flow.userId = organizationId;
      },
      (next: ReturnType<typeof authority>) => {
        next.props.data.stageQc.canReview = true;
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
      expect(sameProjectStageQcAuthority(before, after)).toBe(false);
    }
  });
});
