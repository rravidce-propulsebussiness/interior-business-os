import { describe, expect, it } from 'vitest';
import {
  canReviewCurrentOperation,
  canStartFreshOperation,
} from '../app/dashboard/operations/operation-draft-review';
import type { OperationDraftView } from '../app/dashboard/phone-editor';

const raw = { form: { note: '  Earlier unsent note  ' } };
const formKey = JSON.stringify(raw.form);

function context() {
  const view: OperationDraftView = {
    values: raw,
    version: 7,
    currentVersion: 8,
    conflict: true,
    status: 'draft',
    message: 'Review the earlier copy.',
    canStartCurrent: false,
    canStartFresh: true,
  };
  return {
    local: true,
    editable: true,
    scope: 'task-current-v8',
    originalScope: 'task-current-v8',
    version: 8,
    formKey,
    binding: {
      scope: 'task-current-v8',
      version: 8,
      acknowledged: formKey,
      failed: false,
      submitting: false,
      pendingWrites: 0,
      session: { view },
    },
  };
}

function mountedEarlier() {
  const value = context();
  value.originalScope = 'task-earlier-v7';
  value.binding.scope = value.originalScope;
  value.binding.version = 7;
  value.binding.session.view.currentVersion = 7;
  value.binding.session.view.canStartFresh = false;
  return value;
}

describe('explicit review of unsent operation copies', () => {
  it('requires a fresh current binding and the native archive capability', () => {
    const value = context();
    expect(canStartFreshOperation(value)).toBe(true);
    expect(canReviewCurrentOperation(value)).toBe(false);
    value.binding.session.view.canStartFresh = false;
    expect(canStartFreshOperation(value)).toBe(false);
  });

  it('fails closed when an older native sender omits the capability', () => {
    const value = context();
    Object.assign(value.binding.session.view, { canStartFresh: undefined });
    expect(canStartFreshOperation(value)).toBe(false);
  });

  it('keeps the old mounted scope pinned until an explicit active-form remount', () => {
    const value = mountedEarlier();
    expect(canStartFreshOperation(value)).toBe(false);
    expect(canReviewCurrentOperation(value)).toBe(true);
    // A flag alone cannot adopt the newer scope on the retained component.
    value.binding.session.view.canStartFresh = true;
    value.binding.session.view.currentVersion = 8;
    expect(canStartFreshOperation(value)).toBe(false);
    expect(value.originalScope).toBe('task-earlier-v7');
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'does not reopen or archive a %s copy through the unsent path',
    (status) => {
      const fresh = context();
      const earlier = mountedEarlier();
      fresh.binding.session.view.status = status;
      earlier.binding.session.view.status = status;
      expect(canStartFreshOperation(fresh)).toBe(false);
      expect(canReviewCurrentOperation(earlier)).toBe(false);
    },
  );

  it.each(['dirty', 'failed', 'submitting', 'in-flight'] as const)(
    'retains a %s mounted tail instead of reopening or overwriting it',
    (condition) => {
      const fresh = context();
      const earlier = mountedEarlier();
      for (const value of [fresh, earlier]) {
        if (condition === 'dirty')
          value.formKey = JSON.stringify({ note: 'New tail' });
        if (condition === 'failed') value.binding.failed = true;
        if (condition === 'submitting') value.binding.submitting = true;
        if (condition === 'in-flight') value.binding.pendingWrites = 1;
      }
      expect(canStartFreshOperation(fresh)).toBe(false);
      expect(canReviewCurrentOperation(earlier)).toBe(false);
    },
  );

  it('requires the visible raw values to match an acknowledged or restored copy', () => {
    const fresh = context();
    const earlier = mountedEarlier();
    expect(
      canStartFreshOperation({
        ...fresh,
        binding: { ...fresh.binding, acknowledged: null },
      }),
    ).toBe(false);
    expect(
      canReviewCurrentOperation({
        ...earlier,
        binding: { ...earlier.binding, acknowledged: null },
      }),
    ).toBe(false);
    fresh.binding.session.view.values = null;
    expect(canStartFreshOperation(fresh)).toBe(false);
  });

  it.each(['local', 'editable'] as const)(
    'requires current %s eligibility without renewing the token',
    (field) => {
      const fresh = context();
      const earlier = mountedEarlier();
      fresh[field] = false;
      earlier[field] = false;
      expect(canStartFreshOperation(fresh)).toBe(false);
      expect(canReviewCurrentOperation(earlier)).toBe(false);
    },
  );

  it.each([7, 9])(
    'rejects a native current version %i different from the mounted seed',
    (version) => {
      const value = context();
      value.binding.session.view.currentVersion = version;
      expect(canStartFreshOperation(value)).toBe(false);
    },
  );

  it.each([8, 9])(
    'rejects a stored version %i that is not strictly older',
    (version) => {
      const value = context();
      value.binding.session.view.version = version;
      expect(canStartFreshOperation(value)).toBe(false);
    },
  );

  it('does not rebase a binding under a newer descriptor or malformed scope', () => {
    const value = context();
    expect(canStartFreshOperation({ ...value, version: 9 })).toBe(false);
    expect(canStartFreshOperation({ ...value, scope: null })).toBe(false);
    expect(
      canReviewCurrentOperation({ ...mountedEarlier(), scope: null }),
    ).toBe(false);
    expect(canStartFreshOperation({ ...value, binding: null })).toBe(false);
    expect(
      canReviewCurrentOperation({ ...mountedEarlier(), binding: null }),
    ).toBe(false);
  });

  it('requires a retained original binding and never reopens toward an older version', () => {
    const value = mountedEarlier();
    expect(canReviewCurrentOperation({ ...value, version: 6 })).toBe(false);
    value.binding.scope = 'another-binding';
    expect(canReviewCurrentOperation(value)).toBe(false);
  });
});
