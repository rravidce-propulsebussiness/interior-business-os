import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  form,
  target,
  projectId,
  submissionId,
  other,
  upload,
} from './project-stage-field.test-fixtures';
import {
  openProjectStageFieldCancellation,
  openProjectStageFieldCancellationHistory,
  projectStageFieldCancellationIdentity,
  type ProjectStageFieldCancellationReview,
} from './project-stage-field-cancellation';
vi.mock('../phone-editor', () => ({
  openProjectStageFieldCancellationChannel: () => {
    throw Error('Native cancellation unavailable');
  },
}));
afterEach(() => vi.unstubAllGlobals());
const identity = {
  projectId,
  stageId: target.stageId,
  kind: target.kind,
  index: target.index,
  key: submissionId,
};
const original = (): ProjectStageFieldCancellationReview => ({
  supported: true,
  ...identity,
  target,
  values: form(),
  attachment: null,
  status: 'review',
  token: 'b'.repeat(64),
  canCancel: true,
  reason: 'Native proves the original command was never dispatched.',
});
function channel() {
  let view = original();
  const exchange = vi.fn(async (request: Record<string, unknown>) => {
    if (request.action === 'cancel')
      view = {
        ...view,
        status: 'cancelled',
        canCancel: false,
        archive: 'a'.repeat(64),
        cancellation: String(request.cancellation),
      };
    return structuredClone(view);
  });
  return {
    exchange,
    get view() {
      return view;
    },
    set view(next) {
      view = next;
    },
  };
}
describe('field command cancellation keeps exact writer, raw form and evidence', () => {
  it('uses row text only to locate a native proof, with no permission inferred from errors', async () => {
    const row = {
      key: submissionId,
      kind: 'site' as const,
      label: 'never sent?',
      state: 'review' as const,
      input: { operation: 'stage_field', projectId, target, values: form() },
    };
    expect(projectStageFieldCancellationIdentity(row)).toEqual(identity);
    expect(
      projectStageFieldCancellationIdentity({
        ...row,
        input: { operation: 'work', projectId, target },
      }),
    ).toBeNull();
    const n = channel();
    n.view = { ...original(), canCancel: false };
    const s = await openProjectStageFieldCancellation(identity, n);
    await expect(s.cancel()).rejects.toThrow();
    expect(n.exchange.mock.calls).toEqual([
      [{ action: 'inspect', ...identity }],
    ]);
  });
  it('archives original raw values once after explicit cancellation despite repeated clicks', async () => {
    const n = channel();
    const s = await openProjectStageFieldCancellation(identity, n);
    s.view.values.note = 'external mutation';
    await Promise.all([s.cancel(), s.cancel(), s.cancel()]);
    expect(n.exchange).toHaveBeenCalledTimes(2);
    expect(n.exchange.mock.calls[1]?.[0]).toMatchObject({
      action: 'cancel',
      ...identity,
      token: original().token,
      confirm: 'cancel_without_dispatch',
    });
    expect(s.view.values).toEqual(form());
    expect(s.view.status).toBe('cancelled');
  });
  it('retries a lost reply with the same native token and cancellation UUID', async () => {
    const n = channel();
    const base = n.exchange.getMockImplementation()!;
    let lost = true;
    n.exchange.mockImplementation(async (r) => {
      const response = await base(r);
      if (r.action === 'cancel' && lost) {
        lost = false;
        throw Error('Archive reply lost');
      }
      return response;
    });
    const s = await openProjectStageFieldCancellation(identity, n);
    await expect(s.cancel()).rejects.toThrow(/lost/);
    expect(s.unconfirmed).toBe(true);
    expect(s.view.status).toBe('review');
    await s.cancel();
    expect(n.exchange.mock.calls[1]).toEqual(n.exchange.mock.calls[2]);
    expect(s.view.status).toBe('cancelled');
    expect(s.unconfirmed).toBe(false);
  });
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'cannot cancel %s without native never-attempted proof',
    async (status) => {
      const n = channel();
      n.view = { ...original(), status, canCancel: false };
      const s = await openProjectStageFieldCancellation(identity, n);
      await expect(s.cancel()).rejects.toThrow();
      expect(n.exchange).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    { kind: 'activity' },
    { index: 2 },
    { token: 'B'.repeat(64) },
    { status: 'sending', canCancel: true },
    { status: 'done', canCancel: true },
    { values: { ...form(), action: '' } },
    { target: { ...target, kind: 'activity' } },
  ])(
    'rejects malformed or other-writer cancellation proof %#',
    async (patch) => {
      const exchange = vi.fn().mockResolvedValue({ ...original(), ...patch });
      await expect(
        openProjectStageFieldCancellation(identity, { exchange }),
      ).rejects.toThrow();
      expect(exchange).toHaveBeenCalledTimes(1);
    },
  );
  it('retains partial unused photo bytes when cancelling pause', async () => {
    const n = channel();
    n.view = {
      ...original(),
      values: { ...form(), photo: upload },
      attachment: {
        key: other,
        name: upload.filename,
        photo: upload,
        bytes: 0,
        complete: false,
      },
    };
    const s = await openProjectStageFieldCancellation(identity, n);
    await s.cancel();
    expect(s.view.attachment?.bytes).toBe(0);
    expect(s.view.values.photo).toEqual(upload);
  });
  it('holds an acknowledgment that changes one irrelevant original field', async () => {
    const n = channel();
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (r) => {
      const response = await base(r);
      return r.action === 'cancel'
        ? { ...response, values: { ...response.values, crew: 'changed' } }
        : response;
    });
    const s = await openProjectStageFieldCancellation(identity, n);
    await expect(s.cancel()).rejects.toThrow(/not confirmed/);
    expect(s.unconfirmed).toBe(true);
    expect(s.view.values).toEqual(form());
  });
  it('explicitly inspects the original again without queueing or reseeding a replacement', async () => {
    const n = channel();
    const s = await openProjectStageFieldCancellation(identity, n);
    n.view = {
      ...original(),
      token: 'c'.repeat(64),
      canCancel: false,
      reason: 'An attempt is now recorded',
    };
    await s.reinspect();
    expect(s.view.canCancel).toBe(false);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'inspect',
      'inspect',
    ]);
  });
  it('reads terminal archive after source deletion without obtaining any write token', async () => {
    const cancelled = {
      ...original(),
      status: 'cancelled',
      canCancel: false,
      archive: 'd'.repeat(64),
      cancellation: other,
    };
    const exchange = vi.fn().mockResolvedValue({
      supported: true,
      history: { items: [cancelled], next: null },
    });
    const history = await openProjectStageFieldCancellationHistory({
      exchange,
    }).read();
    expect(history.items[0]?.values).toEqual(form());
    expect(exchange).toHaveBeenCalledExactlyOnceWith({ action: 'list' });
  });
});
