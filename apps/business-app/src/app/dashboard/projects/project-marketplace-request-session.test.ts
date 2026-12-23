import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  openProjectMarketplaceRequestSaved,
  openProjectMarketplaceRequestSession,
  readProjectMarketplaceRequestHistory,
} from './project-marketplace-request-session';
import type { ProjectMarketplaceRequestView } from './project-marketplace-request-model';
import type { ProjectMarketplaceRequestForm } from './project-marketplace-request-types';
import {
  doneView,
  nativeView,
  offer,
  offerB,
  other,
  projectId,
  submissionId,
  target,
} from './project-marketplace-request.test-fixtures';

vi.mock('../phone-editor', () => ({
  openProjectMarketplaceRequestChannel: () => {
    throw Error('Native supplier capability missing');
  },
}));
afterEach(() => vi.unstubAllGlobals());

function native(initial = nativeView()) {
  let current = structuredClone(initial);
  let counter = 1;
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      if (
        ['save', 'submit', 'start', 'startFresh'].includes(
          String(request.action),
        )
      ) {
        if (request.token !== current.token)
          throw Error('Original quote changed before storage');
        current.token = (++counter).toString(16).padStart(64, '0');
      }
      if (request.action === 'save') {
        current.values = structuredClone(
          request.values,
        ) as ProjectMarketplaceRequestForm;
        current.canSubmit = !!current.values.offer;
      }
      if (request.action === 'submit')
        Object.assign(current, {
          status: 'pending',
          canSave: false,
          canSubmit: false,
          submissionId: request.submission,
        });
      if (['start', 'startFresh'].includes(String(request.action)))
        Object.assign(current, {
          target: structuredClone(current.currentTarget),
          values: { offer: null },
          status: 'draft',
          canSave: true,
          canSubmit: false,
          canStartCurrent: false,
          canStartFresh: false,
          conflict: false,
          submissionId: null,
          receipt: null,
        });
      if (request.action === 'history')
        return {
          supported: true,
          projectId,
          materialId: target.materialId,
          history: {
            items: [
              {
                id: 'b'.repeat(64),
                status: 'draft',
                target,
                values: { offer },
              },
            ],
            next: null,
          },
        };
      return {
        ...structuredClone(current),
        ...(request.action === 'checkReceipt'
          ? { receiptRequested: true }
          : {}),
      };
    },
  );
  return {
    exchange,
    get current() {
      return current;
    },
    set current(value: ProjectMarketplaceRequestView) {
      current = value;
    },
  };
}
const open = (channel: ReturnType<typeof native>) =>
  openProjectMarketplaceRequestSession(projectId, target.materialId, channel);

describe('retained supplier request native session', () => {
  it('opens only the exact identity and retains a detached complete original quote without saving or queueing', async () => {
    const n = native();
    const session = await open(n);
    expect(n.exchange.mock.calls).toEqual([
      [{ action: 'read', projectId, materialId: target.materialId }],
    ]);
    session.view.values!.offer!.price = '999.00';
    expect(session.view.values?.offer).toEqual(offer);
    expect(session.view.receipt).toBeNull();
  });

  it('stores the exact full raw supplier quote before explicit queueing', async () => {
    const n = native();
    const session = await open(n);
    const form = { offer: { ...offerB } };
    const saved = session.save(form);
    form.offer.price = '900.00';
    await saved;
    expect(session.view.values).toEqual({ offer: offerB });
    expect(session.view.status).toBe('draft');
    expect(n.exchange.mock.calls[1]![0]).toMatchObject({
      action: 'save',
      projectId,
      materialId: target.materialId,
      target,
      values: { offer: offerB },
    });
    await session.submit();
    expect(session.view.status).toBe('pending');
    expect(n.exchange.mock.calls[2]![0]).toMatchObject({
      action: 'submit',
      target,
      token: '2'.padStart(64, '0'),
      submission: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
    expect(n.exchange.mock.calls[2]![0]).not.toHaveProperty('values');
    expect(session.view.receipt).toBeNull();
  });

  it('serializes A to B to A without treating the earlier acknowledgment of A as the final saved value', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    n.exchange.mockImplementation(async (request) => {
      if (
        request.action === 'save' &&
        (request.values as ProjectMarketplaceRequestForm).offer?.productId ===
          offerB.productId
      )
        await blocked;
      return base(request);
    });
    const session = await open(n);
    const b = session.save({ offer: offerB });
    const a = session.save({ offer });
    await Promise.resolve();
    expect(n.exchange.mock.calls).toHaveLength(2);
    expect(session.view.values).toEqual({ offer });
    release();
    await Promise.all([a, b]);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'save',
      'save',
    ]);
    expect(n.exchange.mock.calls[2]![0].token).toBe('2'.padStart(64, '0'));
    expect(n.current.values).toEqual({ offer });
    expect(session.view.values).toEqual({ offer });
  });

  it('restores the exact raw quote after navigation without issuing a command', async () => {
    const n = native();
    const first = await open(n);
    await first.save({ offer: offerB });
    const reopened = await open(n);
    expect(reopened.view.values).toEqual({ offer: offerB });
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'save',
      'read',
    ]);
  });

  it('does not submit a duplicate when repeated clicks arrive before the first queue acknowledgment', async () => {
    const n = native();
    const session = await open(n);
    const results = await Promise.allSettled([
      session.submit(),
      session.submit(),
      session.submit(),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'rejected',
    ]);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'submit',
    ]);
    expect(session.view.values).toEqual({ offer });
  });

  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'keeps a %s original immutable even after source or price changes',
    async (status) => {
      const initial =
        status === 'done'
          ? doneView()
          : {
              ...nativeView(),
              status,
              canSave: false,
              canSubmit: false,
              submissionId,
            };
      const n = native(initial);
      const session = await open(n);
      await expect(session.save({ offer: offerB })).rejects.toThrow(/retained/);
      await expect(session.submit()).rejects.toThrow(/retained/);
      await expect(session.startFresh()).rejects.toThrow(/Review/);
      expect(n.exchange.mock.calls).toHaveLength(1);
      expect(session.view.values).toEqual({ offer });
    },
  );

  it('retains uncertain writes and requires explicit reread instead of silently replaying with a new identity', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (request) => {
      const reply = await base(request);
      if (request.action === 'submit')
        throw Error('Committed locally but reply lost');
      return reply;
    });
    const session = await open(n);
    await expect(session.submit()).rejects.toThrow(/reply lost/);
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect(n.exchange.mock.calls).toHaveLength(2);
    expect(session.view.status).toBe('draft');
    expect((await open(n)).view.status).toBe('pending');
  });

  it('does not queue old raw values after a storage failure on the newly chosen supplier', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (request) => {
      if (request.action === 'save') throw Error('Storage full');
      return base(request);
    });
    const session = await open(n);
    await expect(session.save({ offer: offerB })).rejects.toThrow(
      /Storage full/,
    );
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect(session.view.values).toEqual({ offer });
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'save',
    ]);
  });

  it.each([
    { price: '300.00' },
    { sellerId: other },
    { sellerName: 'Other supplier' },
    { context: other + ':' + 'c'.repeat(32) },
    { version: offer.version + 1 },
  ])('does not silently adopt changed supplier terms %#', async (patch) => {
    const n = native();
    const session = await open(n);
    await expect(
      session.save({ offer: { ...offer, ...patch } }),
    ).rejects.toThrow(/no longer current/);
    expect(n.exchange).toHaveBeenCalledTimes(1);
    expect(session.view.values).toEqual({ offer });
  });

  it('allows read and original receipt review with no current material source', async () => {
    const n = native({
      ...nativeView(),
      status: 'review',
      currentTarget: null,
      offers: [],
      canSave: false,
      canSubmit: false,
      submissionId,
      conflict: true,
    });
    const session = await open(n);
    await session.checkReceipt();
    expect(n.exchange.mock.calls[1]![0]).toEqual({
      action: 'checkReceipt',
      projectId,
      materialId: target.materialId,
      token: nativeView().token,
    });
    expect(session.view.status).toBe('review');
    await expect(session.startCurrent()).rejects.toThrow(/Review/);
    await expect(session.submit()).rejects.toThrow(/retained/);
  });

  it('validates the exact original requested receipt while keeping later supplier decisions separate', async () => {
    const session = await open(native(doneView()));
    expect(session.view.receipt?.status).toBe('requested');
    expect(session.view.currentTarget).toBeNull();
    expect(session.view.receipt?.total).toBe('3702.88');
  });

  it.each([
    { total: '3702.87' },
    { submissionId: other },
    { projectId: other },
    { materialId: other },
    { status: 'accepted' },
    { offer: { ...offer, price: '300.00' } },
    { target: { ...target, quantity: '12.346' } },
  ])('rejects an unrelated or repriced acknowledgment %#', async (patch) => {
    const initial = doneView();
    const exchange = vi
      .fn()
      .mockResolvedValue({
        ...initial,
        receipt: { ...initial.receipt, ...patch },
      });
    await expect(
      openProjectMarketplaceRequestSession(projectId, target.materialId, {
        exchange,
      }),
    ).rejects.toThrow(/could not be confirmed/);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it.each([
    { projectId: other },
    { materialId: other },
    { token: 'BAD' },
    { target: { ...target, materialId: other } },
    { currentTarget: null },
    { values: null, canSubmit: true },
    { canSave: true, conflict: true },
    { receipt: doneView().receipt },
    { offers: [offer, offer] },
    { offers: [{ ...offer, unit: 'tonnes' }] },
    { submissionId },
  ])('holds malformed or incoherent native views %#', async (patch) => {
    const exchange = vi.fn().mockResolvedValue({ ...nativeView(), ...patch });
    await expect(
      openProjectMarketplaceRequestSession(projectId, target.materialId, {
        exchange,
      }),
    ).rejects.toThrow();
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('requires an explicit blank restart after a rejected supplier request makes a newer material eligible', async () => {
    const newer = { ...target, version: target.version + 1 };
    const initial = {
      ...doneView(),
      currentTarget: newer,
      offers: [offerB],
      canStartCurrent: true,
    };
    const n = native(initial);
    const session = await open(n);
    expect(session.view.values).toEqual({ offer });
    await session.startCurrent();
    expect(n.exchange.mock.calls[1]![0]).toMatchObject({
      action: 'start',
      target: newer,
      values: { offer: null },
      restart: expect.any(String),
    });
    expect(session.view.values).toEqual({ offer: null });
    expect(session.view.status).toBe('draft');
    await expect(session.submit()).rejects.toThrow(/Save a current/);
    expect(n.exchange).toHaveBeenCalledTimes(2);
  });

  it('archives obsolete unsent supplier terms only on explicit restart and seeds no new supplier', async () => {
    const n = native({
      ...nativeView(),
      conflict: true,
      canSave: false,
      canSubmit: false,
      canStartFresh: true,
      offers: [offerB],
    });
    const session = await open(n);
    expect(session.view.values).toEqual({ offer });
    await session.startFresh();
    expect(n.exchange.mock.calls[1]![0]).toMatchObject({
      action: 'startFresh',
      values: { offer: null },
    });
    expect(session.view.values).toEqual({ offer: null });
    expect(session.view.submissionId).toBeNull();
  });

  it('reads history without adopting a new current token or auto-seeding when the material is gone', async () => {
    const n = native(doneView());
    const session = await open(n);
    const page = await session.history();
    expect(page.items[0]?.values.offer).toEqual(offer);
    expect(session.view).toEqual(doneView());
    expect(n.exchange.mock.calls[1]![0]).toEqual({
      action: 'history',
      projectId,
      materialId: target.materialId,
    });
    const direct = await readProjectMarketplaceRequestHistory(
      projectId,
      target.materialId,
      '',
      n,
    );
    expect(direct).toEqual(page);
  });

  it('rejects an unrelated archive or malformed pagination without adopting history as a current source', async () => {
    const exchange = vi
      .fn()
      .mockResolvedValue({
        supported: true,
        projectId,
        materialId: target.materialId,
        history: {
          items: [
            {
              id: 'b'.repeat(64),
              status: 'done',
              target: { ...target, materialId: other },
              values: { offer },
            },
          ],
          next: null,
        },
      });
    await expect(
      readProjectMarketplaceRequestHistory(projectId, target.materialId, '', {
        exchange,
      }),
    ).rejects.toThrow(/Earlier supplier quotes/);
    exchange.mockResolvedValue({
      supported: true,
      projectId,
      materialId: target.materialId,
      history: { items: [], next: '01' },
    });
    await expect(
      readProjectMarketplaceRequestHistory(projectId, target.materialId, '', {
        exchange,
      }),
    ).rejects.toThrow(/Earlier supplier quotes/);
    exchange.mockClear();
    await expect(
      readProjectMarketplaceRequestHistory(projectId, target.materialId, '01', {
        exchange,
      }),
    ).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
  });

  it('fails visibly when the native capability is absent', async () => {
    await expect(
      openProjectMarketplaceRequestSession(projectId, target.materialId),
    ).rejects.toThrow(/capability missing/);
  });
});

describe('raw and archived supplier-source discovery', () => {
  it('lists native-verified readable saved identities without requiring an active queue row', async () => {
    const saved = {
      items: [{ projectId, materialId: target.materialId, item: target.item }],
      next: '4',
    };
    const exchange = vi.fn().mockResolvedValue({ supported: true, saved });
    const reader = openProjectMarketplaceRequestSaved({ exchange });
    expect(await reader.read()).toEqual(saved);
    await reader.read('4');
    expect(exchange.mock.calls).toEqual([
      [{ action: 'list' }],
      [{ action: 'list', cursor: '4' }],
    ]);
  });
  it.each(['01', '-1', 'other-scope', '10000'])(
    'rejects cursor %s before native lookup',
    async (cursor) => {
      const exchange = vi.fn();
      await expect(
        openProjectMarketplaceRequestSaved({ exchange }).read(cursor),
      ).rejects.toThrow();
      expect(exchange).not.toHaveBeenCalled();
    },
  );
  it.each([
    {
      items: [{ projectId, materialId: 'wrong', item: target.item }],
      next: null,
    },
    {
      items: [
        { projectId, materialId: target.materialId, item: target.item },
        { projectId, materialId: target.materialId, item: target.item },
      ],
      next: null,
    },
    { items: [], next: '01' },
  ])(
    'does not invent identities from malformed saved-source inventory %#',
    async (saved) => {
      const exchange = vi.fn().mockResolvedValue({ supported: true, saved });
      await expect(
        openProjectMarketplaceRequestSaved({ exchange }).read(),
      ).rejects.toThrow(/could not be confirmed/);
    },
  );
});
