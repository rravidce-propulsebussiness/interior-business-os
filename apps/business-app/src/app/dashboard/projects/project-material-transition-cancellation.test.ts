import { describe, it, expect, vi } from 'vitest';
import {
  openProjectMaterialTransitionCancellation,
  openProjectMaterialTransitionCancellationHistory,
  projectMaterialTransitionCancellationIdentity,
  type ProjectMaterialTransitionCancellationReview,
} from './project-material-transition-cancellation';
import {
  projectId,
  materialId,
  submissionId,
  target,
  form,
  other,
} from './project-material-transition.test-fixtures';
vi.mock('../phone-editor', () => ({
  openProjectMaterialTransitionCancellationChannel: () => {
    throw Error('Material cancellation capability unavailable');
  },
}));
const identity = { projectId, materialId, key: submissionId };
const view = (): ProjectMaterialTransitionCancellationReview => ({
  supported: true,
  ...identity,
  target,
  values: form(),
  status: 'review',
  token: 'a'.repeat(64),
  canCancel: true,
  reason: 'Original was never dispatched',
});
function native(initial = view()) {
  let current = structuredClone(initial);
  const exchange = vi.fn(
    async (r: Record<string, unknown>): Promise<unknown> => {
      if (r.action === 'cancel')
        current = {
          ...current,
          status: 'cancelled',
          canCancel: false,
          archive: 'b'.repeat(64),
          cancellation: String(r.cancellation),
        };
      return structuredClone(current);
    },
  );
  return {
    exchange,
    get current() {
      return current;
    },
    set current(v: ProjectMaterialTransitionCancellationReview) {
      current = v;
    },
  };
}
describe('explicit native-proven material cancellation', () => {
  it('uses a row only for identity and never derives permission from its display state', async () => {
    const row = {
      key: submissionId,
      kind: 'site' as const,
      state: 'review' as const,
      label: 'Never sent according to display',
      input: {
        operation: 'material_transition',
        projectId,
        target,
        values: form(),
      },
    };
    expect(projectMaterialTransitionCancellationIdentity(row)).toEqual(
      identity,
    );
    const n = native({ ...view(), canCancel: false }),
      s = await openProjectMaterialTransitionCancellation(identity, n);
    await expect(s.cancel()).rejects.toThrow('never dispatched');
    expect(n.exchange).toHaveBeenCalledExactlyOnceWith({
      action: 'inspect',
      ...identity,
    });
  });
  it('preserves complete original raw values and collapses repeat explicit clicks', async () => {
    const n = native(),
      s = await openProjectMaterialTransitionCancellation(identity, n);
    s.view.values.reference = 'caller mutation';
    await Promise.all([s.cancel(), s.cancel()]);
    expect(
      n.exchange.mock.calls.filter(([r]) => r.action === 'cancel'),
    ).toHaveLength(1);
    expect(s.view.values).toEqual(form());
    expect(s.view.status).toBe('cancelled');
  });
  it('lost acknowledgement retries exactly the original token and cancellation UUID', async () => {
    const n = native(),
      original = n.exchange.getMockImplementation()!;
    let lost = true;
    n.exchange.mockImplementation(async (r) => {
      const value = await original(r);
      if (r.action === 'cancel' && lost) {
        lost = false;
        throw Error('lost archive reply');
      }
      return value;
    });
    const s = await openProjectMaterialTransitionCancellation(identity, n);
    await expect(s.cancel()).rejects.toThrow('lost');
    expect(s.unconfirmed).toBe(true);
    await s.cancel();
    const calls = n.exchange.mock.calls
      .filter(([r]) => r.action === 'cancel')
      .map(([r]) => r);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(s.unconfirmed).toBe(false);
  });
  it('explicit reinspection can confirm a lost archive without rearming submission', async () => {
    const n = native(),
      s = await openProjectMaterialTransitionCancellation(identity, n);
    n.current = {
      ...view(),
      status: 'cancelled',
      canCancel: false,
      archive: 'c'.repeat(64),
      cancellation: other,
    };
    await s.reinspect();
    expect(s.view.status).toBe('cancelled');
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'inspect',
      'inspect',
    ]);
  });
  it.each(['target', 'raw', 'key', 'token'])(
    'refuses a mismatched %s cancellation acknowledgement',
    async (kind) => {
      const n = native(),
        original = n.exchange.getMockImplementation()!;
      n.exchange.mockImplementation(async (r) => {
        const next = (await original(
          r,
        )) as ProjectMaterialTransitionCancellationReview;
        if (r.action === 'cancel') {
          if (kind === 'target') next.target = { ...next.target, version: 9 };
          if (kind === 'raw') next.values.reference = 'Changed supplier';
          if (kind === 'key') next.key = other;
          if (kind === 'token') next.token = 'd'.repeat(64);
        }
        return next;
      });
      const s = await openProjectMaterialTransitionCancellation(identity, n);
      await expect(s.cancel()).rejects.toThrow();
      expect(s.view.status).toBe('review');
      expect(s.unconfirmed).toBe(true);
    },
  );
  it('retains removed-source cancellation history with no write authority', async () => {
    const terminal = {
      ...view(),
      status: 'cancelled' as const,
      canCancel: false,
      archive: 'c'.repeat(64),
      cancellation: other,
    };
    const exchange = vi.fn(async () => ({
      supported: true,
      history: { items: [terminal], next: null },
    }));
    expect(
      (
        await openProjectMaterialTransitionCancellationHistory({
          exchange,
        }).read()
      ).items,
    ).toEqual([terminal]);
    expect(exchange).toHaveBeenCalledExactlyOnceWith({ action: 'list' });
  });
});
