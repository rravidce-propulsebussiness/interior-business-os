import { describe, expect, it } from 'vitest';
import {
  canEditProjectStageLifecycle,
  canSubmitProjectStageLifecycle,
  projectStageLifecycleIndex,
  selectProjectStageLifecycle,
  sameProjectStageLifecycleTarget,
  type ProjectStageLifecycleView,
} from './project-stage-lifecycle-model';
import {
  PROJECT_STAGE_LIFECYCLE_MAX_VERSION,
  type ProjectStageLifecycleSource,
} from './project-stage-lifecycle-types';

const projectId = '33333333-3333-4333-8333-333333333333';
const organizationId = '22222222-2222-4222-8222-222222222222';
const stageId = '44444444-4444-4444-8444-444444444444';
const context = '55555555-5555-4555-8555-555555555555:' + 'a'.repeat(32);
const source = (): ProjectStageLifecycleSource => ({
  stageId,
  title: 'Foundation',
  context,
  version: 8,
  status: 'in_progress',
  actions: ['pause', 'submit_for_qc'],
  blockers: [],
});
const input = () => ({
  projectId,
  organizationId,
  access: { schemaVersion: 1 as const, complete: true, submit: true },
  sources: [source()],
});
const selection = () =>
  selectProjectStageLifecycle(
    projectStageLifecycleIndex(input()),
    projectId,
    stageId,
  )!;
const view = (): ProjectStageLifecycleView => ({
  supported: true,
  projectId,
  token: 'token',
  target: selection().target,
  currentTarget: selection().target,
  values: { action: 'pause' },
  currentValues: { action: '' },
  status: 'draft',
  conflict: false,
  message: '',
  actions: ['pause', 'submit_for_qc'],
  canStartCurrent: false,
  canStartFresh: false,
});

describe('Current stage lifecycle source grants', () => {
  it('requires a complete authoritative inventory and the exact project and stage', () => {
    const data = input();
    const before = structuredClone(data);
    const index = projectStageLifecycleIndex(data);
    expect(
      selectProjectStageLifecycle(index, projectId, stageId),
    ).toMatchObject({ submit: true, actions: ['pause', 'submit_for_qc'] });
    expect(
      selectProjectStageLifecycle(index, organizationId, stageId),
    ).toBeNull();
    expect(selectProjectStageLifecycle(index, projectId, projectId)).toBeNull();
    expect(
      projectStageLifecycleIndex({ ...data, sources: undefined }).access,
    ).toBeNull();
    expect(
      projectStageLifecycleIndex({
        ...data,
        access: { ...data.access, complete: false },
      }).access,
    ).toBeNull();
    expect(
      projectStageLifecycleIndex({ ...data, sources: [source(), source()] })
        .access,
    ).toBeNull();
    expect(data).toEqual(before);
  });

  it.each([
    { context: '55555555-5555-4555-8555-555555555555' },
    { context: context.slice(0, -1) + 'z' },
    { context: context.replace('55555555', 'AB555555') },
    { title: 'Invalid\u0000title' },
    { title: 'Invalid\ud800title' },
    { title: 'Invalid\udc00title' },
    { version: -1 },
    { version: 0.5 },
    { version: 2147483648 },
    { actions: ['pause', 'pause'] },
    { actions: ['certify'] },
    { status: 'approved' },
    { title: '  x  ' },
  ])('fails closed for a malformed current source %#', (change) => {
    const data = input();
    Object.assign(data.sources[0]!, change);
    expect(projectStageLifecycleIndex(data).access).toBeNull();
  });

  it('retains an exact raw stage title while validating the canonical character length', () => {
    const data = input();
    data.sources[0]!.title = '  ' + '🏠'.repeat(180) + '  ';
    expect(projectStageLifecycleIndex(data).sources.get(stageId)?.title).toBe(
      data.sources[0]!.title,
    );
    data.sources[0]!.title += 'x';
    expect(projectStageLifecycleIndex(data).access).toBeNull();
  });

  it('does not infer a write grant from a display status or past permission', () => {
    const selected = selection();
    const saved = view();
    expect(
      canSubmitProjectStageLifecycle(saved, selected, { action: 'pause' }),
    ).toBe(true);
    expect(
      canSubmitProjectStageLifecycle(
        saved,
        { ...selected, submit: false },
        { action: 'pause' },
      ),
    ).toBe(false);
    expect(
      canSubmitProjectStageLifecycle(
        saved,
        { ...selected, actions: [] },
        { action: 'pause' },
      ),
    ).toBe(false);
    expect(
      canSubmitProjectStageLifecycle({ ...saved, actions: [] }, selected, {
        action: 'pause',
      }),
    ).toBe(false);
    expect(
      canSubmitProjectStageLifecycle(saved, selected, { action: 'resume' }),
    ).toBe(false);
    expect(
      canSubmitProjectStageLifecycle(saved, selected, { action: '' }),
    ).toBe(false);
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'keeps a %s command immutable',
    (status) => {
      const saved = { ...view(), status };
      expect(canEditProjectStageLifecycle(saved, selection())).toBe(false);
      expect(
        canSubmitProjectStageLifecycle(saved, selection(), { action: 'pause' }),
      ).toBe(false);
    },
  );

  it('pins agreement scope, generation, version, saved status and the exact title', () => {
    const saved = view();
    for (const change of [
      { version: 9 },
      { status: 'on_hold' as const },
      { title: 'Foundation revised' },
      { context: context.replace(/a/g, 'b') },
    ]) {
      const changed = {
        ...selection(),
        target: { ...selection().target, ...change },
      };
      expect(
        sameProjectStageLifecycleTarget(saved.target, changed.target),
      ).toBe(false);
      expect(
        canSubmitProjectStageLifecycle(saved, changed, { action: 'pause' }),
      ).toBe(false);
    }
    const data = input();
    const before = selectProjectStageLifecycle(
      projectStageLifecycleIndex(data),
      projectId,
      stageId,
    )!;
    data.access.submit = false;
    const after = selectProjectStageLifecycle(
      projectStageLifecycleIndex(data),
      projectId,
      stageId,
    )!;
    expect(after.scope).not.toBe(before.scope);
  });

  it('permits final-version and final-stage history without a writable command', () => {
    for (const change of [
      { version: PROJECT_STAGE_LIFECYCLE_MAX_VERSION + 1 },
      { status: 'certified' as const },
      { status: 'completed' as const },
    ]) {
      const data = input();
      Object.assign(data.sources[0]!, change);
      const selected = selectProjectStageLifecycle(
        projectStageLifecycleIndex(data),
        projectId,
        stageId,
      );
      expect(selected).not.toBeNull();
      expect(selected?.submit).toBe(false);
    }
  });
});
