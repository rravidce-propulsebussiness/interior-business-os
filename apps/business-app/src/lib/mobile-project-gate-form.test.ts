import { describe, expect, it } from 'vitest';
import {
  canReviewProjectGate,
  canReviewUnopenedProjectGate,
  canStartAnotherProjectGate,
  canWriteNextProjectGate,
  decodeProjectGateForm,
  newProjectGateForm,
  projectGateSelection,
  retainProjectGateSubmitHold,
  validateProjectGateSubmission,
  type ProjectGateReview,
} from '../app/dashboard/projects/project-gate-draft-model';
import {
  sameProjectGateAuthority,
  sameProjectScheduleAuthority,
} from '../app/dashboard/projects/project-schedule-review';

const projectId = '44444444-4444-4444-8444-444444444444';
const organizationId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const access = { schemaVersion: 1, complete: true, submit: true } as const;
const selection = projectGateSelection({ projectId, organizationId, access })!;
const form = {
  kind: 'visitor',
  description: '  Site visitor\narrived  ',
  notes: '  Keep the exact note\n  ',
};
const key = JSON.stringify(form);
const draftId = '33333333-3333-4333-8333-333333333333';
function review(change: Partial<ProjectGateReview> = {}): ProjectGateReview {
  return {
    draftId,
    scope: selection.scope,
    projectId,
    organizationId,
    acknowledged: key,
    pristine: null,
    failed: false,
    busy: false,
    pendingWrites: 0,
    held: true,
    view: {
      projectId,
      draftId,
      status: 'done',
      conflict: false,
      canStartAnother: true,
      canSaveDraft: false,
      canSubmit: false,
      canWriteNext: true,
    },
    ...change,
  };
}

describe('fixed gate raw form and independent admission', () => {
  it('retains unfinished values and exact whitespace without inventing a record version', () => {
    expect(decodeProjectGateForm(form)).toEqual(form);
    expect(validateProjectGateSubmission(form)).toEqual(form);
    expect(
      decodeProjectGateForm({ kind: '', description: '', notes: '' }),
    ).toEqual({ kind: '', description: '', notes: '' });
    expect(newProjectGateForm()).toEqual({
      kind: 'labour',
      description: '',
      notes: '',
    });
  });
  it.each([
    { ...form, kind: 'survey' },
    { ...form, description: 'x'.repeat(16001) },
    { ...form, notes: 'x'.repeat(16001) },
    { ...form, notes: 42 },
    { ...form, version: 1 },
    { kind: 'labour', description: 'An entry' },
  ])('rejects unsupported or malformed retained input %#', (invalid) => {
    expect(() => decodeProjectGateForm(invalid)).toThrow(/review/i);
  });
  it.each([
    { kind: '', description: 'Some description', notes: '' },
    { kind: 'labour', description: '', notes: '' },
    { kind: 'labour', description: '  x  ', notes: '' },
    { kind: 'labour', description: '😀😀', notes: '' },
  ])('saves incomplete input but does not submit it %#', (incomplete) => {
    expect(decodeProjectGateForm(incomplete)).toEqual(incomplete);
    expect(() => validateProjectGateSubmission(incomplete)).toThrow(
      /3 characters/,
    );
  });
  it('matches canonical code-point length and trims only literal spaces for validation', () => {
    for (const description of ['  😀😀😀  ', '\tA\n', '\n\n\n']) {
      const input = { kind: 'labour', description, notes: '' };
      expect(validateProjectGateSubmission(input)).toEqual(input);
    }
  });
  it.each([
    { ...form, description: '😀'.repeat(1500), notes: '' },
    { ...form, description: 'Entry', notes: '😀'.repeat(3000) },
  ])(
    'retains and submits canonical astral text without a UTF-16 truncation %#',
    (input) => {
      expect(decodeProjectGateForm(input)).toEqual(input);
      expect(validateProjectGateSubmission(input)).toEqual(input);
    },
  );
  it.each([
    { ...form, description: '😀'.repeat(1501) },
    { ...form, notes: '😀'.repeat(3001) },
    { ...form, description: 'x'.repeat(16000) },
    { ...form, notes: 'x'.repeat(16000) },
  ])(
    'keeps overlong canonical text as raw input until reviewed %#',
    (input) => {
      expect(decodeProjectGateForm(input)).toEqual(input);
      expect(() => validateProjectGateSubmission(input)).toThrow(/at most/);
    },
  );
  it.each(['\u0000', '\ud800', '\udfff'])(
    'retains unsupported PostgreSQL text in raw state but never submits it %#',
    (text) => {
      const input = { ...form, notes: text };
      expect(decodeProjectGateForm(input)).toEqual(input);
      expect(() => validateProjectGateSubmission(input)).toThrow(
        /unsupported text/,
      );
    },
  );
  it('keeps multibyte raw values available even when the canonical JSONB payload is too large', () => {
    const large = {
      kind: 'labour',
      description: '\u20b9'.repeat(1500),
      notes: '\u20b9'.repeat(3000),
    };
    expect(validateProjectGateSubmission(large)).toEqual(large);
    const control = {
      kind: 'labour',
      description: '\u0001'.repeat(1500),
      notes: '\u0001'.repeat(3000),
    };
    expect(decodeProjectGateForm(control)).toEqual(control);
    expect(() => validateProjectGateSubmission(control)).toThrow(/too large/);
  });
  it.each([
    undefined,
    null,
    {},
    { complete: true, submit: true },
    { ...access, complete: false },
    { ...access, unrelated: true },
  ])(
    'never infers a gate capability from older or incomplete metadata %#',
    (grant) => {
      expect(
        projectGateSelection({
          projectId,
          organizationId,
          access: grant,
        } as Parameters<typeof projectGateSelection>[0]),
      ).toBeNull();
    },
  );
  it('keeps a complete read-only gate grant inspectable and changes its mounted scope', () => {
    const denied = projectGateSelection({
      projectId,
      organizationId,
      access: { ...access, submit: false },
    })!;
    expect(denied.submit).toBe(false);
    expect(denied.scope).not.toBe(selection.scope);
    expect(
      projectGateSelection({ projectId: 'fixture', organizationId, access }),
    ).toBeNull();
    expect(
      projectGateSelection({ projectId, organizationId: 'fixture', access }),
    ).toBeNull();
  });
});

describe('independent gate capture and explicit next-entry admission', () => {
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'can capture a new entry from a durable %s source only under its explicit native capability',
    (status) => {
      const entry = review();
      entry.view.status = status;
      expect(canWriteNextProjectGate(entry, selection, key)).toBe(true);
      expect(canStartAnotherProjectGate(entry, selection, key)).toBe(
        status === 'done',
      );
    },
  );
  it.each([false, undefined, 'true'])(
    'does not infer next-entry permission from status when the capability is %s',
    (flag) => {
      const entry = review();
      entry.view.canWriteNext = flag as boolean;
      expect(canWriteNextProjectGate(entry, selection, key)).toBe(false);
    },
  );
  it.each([
    { failed: true },
    { busy: true },
    { pendingWrites: 1 },
    { acknowledged: 'unsaved tail' },
    { scope: 'old scope' },
    { draftId: organizationId },
    { draftId: null },
  ])('keeps the current copy on an unsafe next-entry boundary %#', (change) => {
    expect(canWriteNextProjectGate(review(change), selection, key)).toBe(false);
  });
  it('never parks or submits an unsent draft through the next-entry action', () => {
    const entry = review();
    entry.view.status = 'draft';
    entry.view.canSaveDraft = true;
    entry.view.canSubmit = false;
    entry.held = false;
    expect(canWriteNextProjectGate(entry, selection, key)).toBe(false);
    expect(canReviewProjectGate(entry, selection, key)).toBe(true);
    entry.acknowledged = 'older raw';
    expect(canReviewProjectGate(entry, selection, key)).toBe(false);
  });
  it('does not clear raw save eligibility or silently renew a held submit after another receipt', () => {
    const entry = review();
    entry.view.status = 'draft';
    entry.held = false;
    entry.view.canSaveDraft = true;
    entry.view.canSubmit = false;
    expect(retainProjectGateSubmitHold(entry.view.canSubmit, true)).toBe(false);
    expect(entry.view.canSaveDraft).toBe(true);
    expect(retainProjectGateSubmitHold(true, false)).toBe(false);
    expect(retainProjectGateSubmitHold(true, true)).toBe(true);
    expect(canReviewProjectGate(entry, selection, key)).toBe(true);
  });
});

describe('durable gate review and explicit acknowledged reset', () => {
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'allows read-only inspection of a durable %s copy',
    (status) => {
      const entry = review();
      entry.view.status = status;
      expect(canReviewProjectGate(entry, selection, key)).toBe(true);
      expect(canStartAnotherProjectGate(entry, selection, key)).toBe(
        status === 'done',
      );
    },
  );
  it.each([
    { failed: true },
    { busy: true },
    { pendingWrites: 1 },
    { acknowledged: 'different saved copy' },
  ])(
    'does not replace a failed, inflight or unacknowledged tail %#',
    (change) => {
      const entry = review(change);
      expect(canReviewProjectGate(entry, selection, key)).toBe(false);
      expect(canStartAnotherProjectGate(entry, selection, key)).toBe(false);
    },
  );
  it('requires exact visible raw and project/organization identity', () => {
    for (const entry of [
      review({ projectId: userId }),
      review({ organizationId: userId }),
      review({ view: { ...review().view, projectId: userId } }),
    ]) {
      expect(canReviewProjectGate(entry, selection, key)).toBe(false);
      expect(canStartAnotherProjectGate(entry, selection, key)).toBe(false);
    }
    expect(canReviewProjectGate(review(), selection, key + ' changed')).toBe(
      false,
    );
    expect(
      canStartAnotherProjectGate(review(), selection, key + ' changed'),
    ).toBe(false);
  });
  it('keeps an old mounted grant held until deliberate review without adopting a new token', () => {
    const entry = review({ scope: 'older mounted scope' });
    expect(canReviewProjectGate(entry, selection, key)).toBe(true);
    expect(canStartAnotherProjectGate(entry, selection, key)).toBe(false);
    entry.scope = selection.scope;
    expect(canStartAnotherProjectGate(entry, selection, key)).toBe(true);
  });
  it.each([false, undefined, 'true'])(
    'denies start when native capability is not literal true: %s',
    (capability) => {
      const entry = review();
      entry.view.canStartAnother = capability as boolean;
      expect(canStartAnotherProjectGate(entry, selection, key)).toBe(false);
    },
  );
  it('cannot start on current denial or unresolved conflict, even with a stale done flag', () => {
    const denied = projectGateSelection({
      projectId,
      organizationId,
      access: { ...access, submit: false },
    })!;
    expect(
      canStartAnotherProjectGate(review({ scope: denied.scope }), denied, key),
    ).toBe(false);
    const conflict = review();
    conflict.view.conflict = true;
    expect(canStartAnotherProjectGate(conflict, selection, key)).toBe(false);
    const draft = review();
    draft.view.status = 'draft';
    expect(canStartAnotherProjectGate(draft, selection, key)).toBe(false);
  });
  it('allows a pristine explicit review after grant metadata overtakes the first read without writing an empty entry', () => {
    const activation = { ...selection, seed: newProjectGateForm() };
    const current = projectGateSelection({
      projectId,
      organizationId,
      access: { ...access, submit: false },
    })!;
    const pristine = JSON.stringify(activation.seed);
    expect(canReviewUnopenedProjectGate(activation, current, pristine)).toBe(
      true,
    );
    expect(canReviewUnopenedProjectGate(activation, current, key)).toBe(false);
    expect(canReviewUnopenedProjectGate(activation, selection, pristine)).toBe(
      false,
    );
    const entry = review({
      scope: 'older mounted scope',
      acknowledged: null,
      pristine,
    });
    entry.view.status = 'draft';
    expect(canReviewProjectGate(entry, current, pristine)).toBe(true);
    expect(canStartAnotherProjectGate(entry, current, pristine)).toBe(false);
  });
});

describe('only the reviewed inline authority may change', () => {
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
        flow: { userId, curing: null },
        agreement: { canAuthorizeException: false },
        stages: [
          {
            id: userId,
            activities: ['Keep an unrelated failed-write editor mounted'],
          },
        ],
      },
      clientAccess: null,
      gateAccess: { ...access } as {
        schemaVersion: 1;
        complete: boolean;
        submit: boolean;
      },
      scheduleAccess: { ...access } as {
        schemaVersion: 1;
        complete: boolean;
        submit: boolean;
      },
      scheduleSources: [] as unknown[],
    },
    shell: { navigation: [{ href: '/dashboard/projects', label: 'Projects' }] },
  });
  it('retains rich topology on a gate review while replacing only gate metadata', () => {
    const before = entry(),
      after = entry();
    after.props.gateAccess.submit = false;
    after.props.data.stages = [];
    after.props.scheduleSources = [{ changed: 'data only' }];
    expect(sameProjectGateAuthority(before, after)).toBe(true);
    expect(sameProjectScheduleAuthority(before, after)).toBe(false);
  });
  it('does not silently retain revoked schedule permissions on a gate review', () => {
    const before = entry(),
      after = entry();
    after.props.scheduleAccess.submit = false;
    expect(sameProjectGateAuthority(before, after)).toBe(false);
    expect(sameProjectScheduleAuthority(before, after)).toBe(true);
  });
  it.each(['manage', 'payments', 'team'] as const)(
    'locks a broader %s permission change',
    (permission) => {
      const before = entry(),
        after = entry();
      after.props.data.permissions[permission] = false;
      expect(sameProjectGateAuthority(before, after)).toBe(false);
    },
  );
  it('requires complete independent authority, while two older absent optional masks remain compatible', () => {
    const before = entry(),
      after = entry();
    delete (after.props as Partial<typeof after.props>).scheduleAccess;
    expect(sameProjectGateAuthority(before, after)).toBe(false);
    delete (before.props as Partial<typeof before.props>).scheduleAccess;
    expect(sameProjectGateAuthority(before, after)).toBe(true);
    delete (after.props.data as Partial<typeof after.props.data>).site;
    expect(sameProjectGateAuthority(before, after)).toBe(false);
  });
});
