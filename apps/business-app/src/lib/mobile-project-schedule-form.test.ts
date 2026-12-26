import { describe, expect, it } from 'vitest';
import {
  canRestartProjectSchedule,
  canReviewProjectSchedule,
  canReviewUnopenedProjectSchedule,
  decodeProjectScheduleForm,
  projectScheduleId,
  projectScheduleIndex,
  projectScheduleSeed,
  selectProjectSchedule,
  type ProjectScheduleReview,
} from '../app/dashboard/projects/project-schedule-draft-model';
import type {
  ProjectScheduleAccess,
  ProjectScheduleSource,
  ProjectScheduleTarget,
} from '../app/dashboard/projects/project-schedule-types';
import { sameProjectScheduleAuthority } from '../app/dashboard/projects/project-schedule-review';

const projectId = '44444444-4444-4444-8444-444444444444';
const organizationId = '11111111-1111-4111-8111-111111111111';
const stageId = '66666666-6666-4666-8666-666666666666';
const target: ProjectScheduleTarget = {
  projectId,
  stageId,
  kind: 'work',
  index: 0,
  title: 'Excavate foundation trenches',
  version: 0,
};
const grant: ProjectScheduleAccess = {
  schemaVersion: 1,
  complete: true,
  submit: true,
};
const source = (
  change: Partial<ProjectScheduleSource> = {},
): ProjectScheduleSource => ({
  id: projectScheduleId(target),
  stageId,
  kind: 'work',
  index: 0,
  title: target.title,
  version: 0,
  plannedStart: null,
  plannedFinish: null,
  note: '',
  ...change,
});
const saved = source({
  version: 2,
  plannedStart: '2026-12-24',
  plannedFinish: '2026-12-26',
  note: 'Current saved sequence',
});
const inventory = (
  sources: ProjectScheduleSource[] = [source()],
  access = { ...grant },
) => projectScheduleIndex({ projectId, organizationId, access, sources });
const form = {
  planned_start: '2026-12-22',
  planned_finish: '',
  note: '  Retain the unfinished note  ',
};
const key = JSON.stringify(form);
function review(
  change: Partial<ProjectScheduleReview> = {},
): ProjectScheduleReview {
  const selection = selectProjectSchedule(inventory([saved]), target)!;
  return {
    scope: selection.scope,
    target: selection.target,
    acknowledged: key,
    pristine: null,
    failed: false,
    busy: false,
    pendingWrites: 0,
    held: true,
    view: {
      version: 1,
      currentVersion: 2,
      target: { ...target, version: 1 },
      status: 'draft',
      conflict: true,
      canStartFresh: true,
      canStartCurrent: false,
    },
    ...change,
  };
}

describe('complete canonical schedule sources', () => {
  it('uses explicit absence for version zero and keeps work/check identities independent', () => {
    const check = source({
      id: `${stageId}:check:0`,
      kind: 'check',
      title: 'Verify founding depth',
    });
    const index = inventory([source(), check]);
    expect(index.sources.size).toBe(2);
    expect(selectProjectSchedule(index, target)?.target.version).toBe(0);
    expect(
      selectProjectSchedule(index, {
        ...target,
        kind: 'check',
        title: check.title,
      })?.source,
    ).toEqual(check);
    expect(
      selectProjectSchedule(index, { ...target, kind: 'material' }),
    ).toBeNull();
  });
  it.each([
    { access: undefined, sources: [source()] },
    { access: { ...grant, complete: false }, sources: [source()] },
    { access: grant, sources: undefined },
    { access: { ...grant, schemaVersion: 2 }, sources: [source()] },
  ])(
    'never infers absence from incomplete or older metadata %#',
    (metadata) => {
      const index = projectScheduleIndex({
        projectId,
        organizationId,
        ...metadata,
      } as Parameters<typeof projectScheduleIndex>[0]);
      expect(index.sources.size).toBe(0);
      expect(selectProjectSchedule(index, target)).toBeNull();
      expect(index.message).not.toBe('');
    },
  );
  it.each([
    source({ version: 0, plannedStart: '2026-12-22' }),
    source({ version: 0, note: 'A row exists' }),
    source({ version: 1, plannedStart: null, plannedFinish: null }),
    { ...saved, plannedStart: '2026-12-27' },
    { ...saved, plannedFinish: '2026-02-29' },
    source({ id: `${stageId}:check:0` }),
    source({ title: ' Wrong title spacing ' }),
    source({ version: 2147483648 }),
    source({ index: 50, id: `${stageId}:work:50` }),
  ])(
    'rejects the whole inventory when a source is inconsistent %#',
    (invalid) => {
      expect(inventory([source(), invalid]).access).toBeNull();
    },
  );
  it('rejects duplicate canonical identities even when their versions disagree', () => {
    expect(inventory([source(), saved]).access).toBeNull();
  });
  it('requires exact project, organization identity and title; never matches by display text alone', () => {
    const index = inventory();
    expect(
      selectProjectSchedule(index, { ...target, projectId: organizationId }),
    ).toBeNull();
    expect(
      selectProjectSchedule(index, { ...target, title: 'Renamed activity' }),
    ).toBeNull();
    expect(
      projectScheduleIndex({
        projectId,
        organizationId: 'fixture-org',
        access: grant,
        sources: [source()],
      }).access,
    ).toBeNull();
  });
  it('retains read-only sources when planning is denied or the version cannot increment', () => {
    const readOnly = inventory([saved], { ...grant, submit: false });
    expect(selectProjectSchedule(readOnly, target)).toMatchObject({
      submit: false,
      source: saved,
    });
    expect(
      selectProjectSchedule(
        inventory([{ ...saved, version: 2147483647 }]),
        target,
      )?.submit,
    ).toBe(false);
  });
  it('changes scope for version, organization, saved seed or permission changes', () => {
    const first = selectProjectSchedule(inventory([saved]), target)!;
    for (const index of [
      inventory([{ ...saved, version: 3 }]),
      inventory([{ ...saved, note: 'Different saved note' }]),
      inventory([saved], { ...grant, submit: false }),
      projectScheduleIndex({
        projectId,
        organizationId: stageId,
        access: grant,
        sources: [saved],
      }),
    ])
      expect(selectProjectSchedule(index, target)?.scope).not.toBe(first.scope);
  });
});

describe('raw dates and authoritative restart seeds', () => {
  it('preserves unfinished blank dates, reversed dates, whitespace and unicode notes', () => {
    expect(decodeProjectScheduleForm(form)).toEqual(form);
    const reversed = {
      planned_start: '2028-02-29',
      planned_finish: '2028-02-28',
      note: '  météo · 施工  ',
    };
    expect(decodeProjectScheduleForm(reversed)).toEqual(reversed);
    expect(
      decodeProjectScheduleForm({ ...form, planned_start: '' }).planned_start,
    ).toBe('');
  });
  it.each([
    '2026-02-29',
    '2026-2-03',
    '2026-12-22T00:00:00Z',
    '2026-13-01',
    'tomorrow',
  ])('rejects a date input that cannot be restored exactly: %s', (date) => {
    expect(() =>
      decodeProjectScheduleForm({ ...form, planned_start: date }),
    ).toThrow('need review');
  });
  it('holds malformed or oversized values without coercing them', () => {
    expect(() =>
      decodeProjectScheduleForm({ ...form, note: 'x'.repeat(501) }),
    ).toThrow();
    expect(() =>
      decodeProjectScheduleForm({ ...form, planned_finish: null }),
    ).toThrow();
    expect(() => decodeProjectScheduleForm({ ...form, version: 2 })).toThrow();
  });
  it('uses the existing baseline only for proved absence; positive versions use exact saved fields', () => {
    expect(projectScheduleSeed(source(), '2026-12-21', '2026-12-23')).toEqual({
      planned_start: '2026-12-21',
      planned_finish: '2026-12-23',
      note: '',
    });
    expect(projectScheduleSeed(saved, '2026-01-01', '2026-01-02')).toEqual({
      planned_start: saved.plannedStart,
      planned_finish: saved.plannedFinish,
      note: saved.note,
    });
  });
});

describe('explicit item-only review and restart', () => {
  const selected = selectProjectSchedule(inventory([saved]), target)!;
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'permits only read-only inspection of a durable %s copy',
    (status) => {
      const entry = review();
      entry.view.status = status;
      entry.view.canStartFresh = false;
      expect(canReviewProjectSchedule(entry, selected, key)).toBe(true);
      expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(false);
      expect(canRestartProjectSchedule(entry, selected, key, false)).toBe(
        false,
      );
    },
  );
  it.each([
    { acknowledged: null },
    { acknowledged: 'another raw copy' },
    { failed: true },
    { busy: true },
    { pendingWrites: 1 },
  ])(
    'never remounts or restarts an unacknowledged or in-flight tail %#',
    (change) => {
      const entry = review(change);
      expect(canReviewProjectSchedule(entry, selected, key)).toBe(false);
      expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(false);
    },
  );
  it('does not silently adopt a refreshed source in the original mounted binding', () => {
    const entry = review({
      scope: 'old mounted scope',
      target: { ...target, version: 1 },
    });
    expect(canReviewProjectSchedule(entry, selected, key)).toBe(true);
    expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(false);
  });
  it('keeps explicit review available if a held pristine source later returns to its previous descriptor', () => {
    const entry = review({ acknowledged: null, pristine: key, held: true });
    entry.view = {
      ...entry.view,
      version: 2,
      target: selected.target,
      conflict: false,
      canStartFresh: false,
    };
    expect(canReviewProjectSchedule(entry, selected, key)).toBe(true);
    expect(
      canReviewProjectSchedule({ ...entry, held: false }, selected, key),
    ).toBe(false);
  });
  it('allows explicit review when metadata overtakes the first locked READ, but never a changed visible seed', () => {
    const initial = selectProjectSchedule(inventory(), target)!;
    const activation = { ...initial, seed: form };
    expect(canReviewUnopenedProjectSchedule(activation, selected, key)).toBe(
      true,
    );
    expect(
      canReviewUnopenedProjectSchedule(activation, selected, key + ' changed'),
    ).toBe(false);
    expect(canReviewUnopenedProjectSchedule(activation, initial, key)).toBe(
      false,
    );
    expect(canReviewUnopenedProjectSchedule(null, selected, key)).toBe(false);
    expect(
      canReviewUnopenedProjectSchedule(
        { ...activation, target: { ...target, kind: 'check' } },
        selected,
        key,
      ),
    ).toBe(false);
  });
  it('permits explicit review of a proven pristine seed without first writing baseline dates', () => {
    const entry = review({
      scope: 'old mounted scope',
      acknowledged: null,
      pristine: key,
    });
    expect(canReviewProjectSchedule(entry, selected, key)).toBe(true);
    expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(false);
    expect(canReviewProjectSchedule(entry, selected, key + ' changed')).toBe(
      false,
    );
    expect(
      canReviewProjectSchedule({ ...entry, failed: true }, selected, key),
    ).toBe(false);
    expect(
      canReviewProjectSchedule({ ...entry, pendingWrites: 1 }, selected, key),
    ).toBe(false);
    entry.view.status = 'review';
    expect(canReviewProjectSchedule(entry, selected, key)).toBe(false);
  });
  it('requires a new explicit current binding and strict native capability for stale unsent restart', () => {
    const entry = review();
    expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(true);
    entry.view.canStartFresh = false;
    expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(false);
    entry.view.canStartFresh = undefined as unknown as boolean;
    expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(false);
  });
  it('keeps acknowledged restart separate and requires an older confirmed copy', () => {
    const entry = review();
    entry.view.status = 'done';
    entry.view.canStartCurrent = true;
    expect(canRestartProjectSchedule(entry, selected, key, false)).toBe(true);
    expect(canRestartProjectSchedule(entry, selected, key, true)).toBe(false);
    entry.view.version = 2;
    expect(canRestartProjectSchedule(entry, selected, key, false)).toBe(false);
  });
  it('allows inspecting a renamed canonical tuple without relabeling or restarting its old raw copy', () => {
    const renamed = selectProjectSchedule(
      inventory([{ ...saved, title: 'Current renamed work' }]),
      { ...target, title: 'Current renamed work' },
    )!;
    const entry = review();
    expect(canReviewProjectSchedule(entry, renamed, key)).toBe(true);
    entry.scope = renamed.scope;
    entry.target = renamed.target;
    expect(canRestartProjectSchedule(entry, renamed, key, true)).toBe(false);
  });
  it('cannot review another canonical item or restart after permission loss', () => {
    const entry = review({ target: { ...selected.target, kind: 'check' } });
    expect(canReviewProjectSchedule(entry, selected, key)).toBe(false);
    const denied = selectProjectSchedule(
      inventory([saved], { ...grant, submit: false }),
      target,
    )!;
    expect(
      canRestartProjectSchedule(
        review({ scope: denied.scope }),
        denied,
        key,
        true,
      ),
    ).toBe(false);
  });
});

describe('project authority during an item-only review', () => {
  const entry = () => ({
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
        stages: [
          {
            id: stageId,
            activities: ['Original', 'Removed but retained input'],
          },
        ],
      },
      clientAccess: null,
      scheduleAccess: grant,
      scheduleSources: [source()],
    },
    shell: { navigation: [{ href: '/dashboard/projects', label: 'Projects' }] },
  });
  it('permits schedule metadata updates while retaining the old rich body and its removed-item inputs', () => {
    const before = entry(),
      after = entry();
    after.props.data.stages[0]!.activities.pop();
    after.props.scheduleSources = [saved];
    after.props.scheduleAccess = { ...grant, submit: false };
    expect(sameProjectScheduleAuthority(before, after)).toBe(true);
  });
  it.each([
    'manage',
    'finance',
    'contractManage',
    'payments',
    'purchases',
    'purchaseManage',
    'team',
    'quotation',
    'linkQuotation',
  ] as const)('locks on a changed %s capability', (permission) => {
    const before = entry(),
      after = entry();
    after.props.data.permissions[permission] =
      !after.props.data.permissions[permission];
    expect(sameProjectScheduleAuthority(before, after)).toBe(false);
  });
  it.each([
    ['props', 'data', 'org'],
    ['props', 'data', 'flow', 'userId'],
    ['props', 'data', 'site', 'role'],
    ['props', 'data', 'site', 'canManage'],
    ['props', 'data', 'stageQc', 'canReview'],
    ['props', 'data', 'stageQc', 'isOwner'],
    ['props', 'data', 'materialAccess', 'canOrder'],
    ['props', 'data', 'agreement', 'canAuthorizeException'],
    ['props', 'clientAccess'],
    ['shell', 'navigation'],
    ['props', 'data', 'flow', 'curing'],
  ])('locks when a non-schedule authority field is absent: %j', (...path) => {
    const before = entry(),
      after = entry();
    let container: Record<string, unknown> = after;
    for (const field of path.slice(0, -1))
      container = container[field] as Record<string, unknown>;
    delete container[path[path.length - 1]!];
    expect(sameProjectScheduleAuthority(before, after)).toBe(false);
  });
  it('compares complete client, material and navigation descriptors without object-key-order dependence', () => {
    const before = entry(),
      after = entry();
    after.shell.navigation = [
      { label: 'Projects', href: '/dashboard/projects' },
    ];
    expect(sameProjectScheduleAuthority(before, after)).toBe(true);
    after.shell.navigation.push({
      label: 'Finance',
      href: '/dashboard/finance',
    });
    expect(sameProjectScheduleAuthority(before, after)).toBe(false);
  });
});
