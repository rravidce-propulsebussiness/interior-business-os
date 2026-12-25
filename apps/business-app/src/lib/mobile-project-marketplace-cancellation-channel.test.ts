import { afterEach, describe, expect, it, vi } from 'vitest';
import { openProjectMarketplaceRequestCancellationChannel } from '../app/dashboard/phone-editor';

afterEach(() => vi.unstubAllGlobals());

function device() {
  let account = 'original-account';
  let capability: number | undefined = 1;
  let generation: string | undefined = 'original-generation';
  let hold = false;
  const requests: Record<string, unknown>[] = [];
  const waiting: Record<string, unknown>[] = [];
  const received = vi.fn();
  const bridge = {
    onmessage: (_event: { data: string }) => {
      void _event;
    },
    postMessage(raw: string) {
      const request = JSON.parse(raw);
      requests.push(request);
      if (hold) waiting.push(request);
      else queueMicrotask(() => answer(request));
    },
  };
  function answer(request: Record<string, unknown>) {
    if (request.projectMarketplaceRequestCancellation) received();
    bridge.onmessage({
      data: JSON.stringify({
        id: request.id,
        ok: request.owner === account,
        rows: [],
        version: 1,
        generation,
        // The earlier supplier request capability alone must not permit cancellation.
        projectMarketplaceRequestDrafts: 1,
        projectMarketplaceRequestCancellations: capability,
        projectMarketplaceRequestCancellation:
          request.projectMarketplaceRequestCancellation
            ? {
                supported: true,
                original: request.projectMarketplaceRequestCancellation,
              }
            : undefined,
      }),
    });
  }
  const page = {
    BusinessEditorStore: bridge,
    setTimeout,
    clearTimeout,
    dispatchEvent: vi.fn(),
  };
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', {
    querySelector: () => ({ dataset: { editorOwner: account } }),
  });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  return {
    requests,
    fetch,
    received,
    unsupported: () => {
      capability = undefined;
    },
    legacy: () => {
      generation = undefined;
    },
    hold: () => {
      hold = true;
    },
    release: () => {
      hold = false;
      for (const request of waiting.splice(0)) answer(request);
    },
    switchAccount: () => {
      account = 'another-account';
    },
    replaceBridge: () => {
      page.BusinessEditorStore = { ...bridge };
    },
  };
}

describe('supplier request cancellation has a separate pinned native capability', () => {
  it('uses the shared generation handshake and returns only the cancellation reply', async () => {
    const d = device();
    const channel = openProjectMarketplaceRequestCancellationChannel();
    const request = {
      action: 'inspect',
      projectId: 'project',
      materialId: 'stage',
      key: 'original-command',
    };
    expect(await channel.exchange(request)).toEqual({
      supported: true,
      original: request,
    });
    expect(d.requests).toHaveLength(2);
    expect(d.requests[0]).not.toHaveProperty(
      'projectMarketplaceRequestCancellation',
    );
    expect(d.requests[1]).toMatchObject({
      owner: 'original-account',
      generation: 'original-generation',
      projectMarketplaceRequestCancellation: request,
    });
    expect(d.requests[1]).not.toHaveProperty('projectMarketplaceRequestDraft');
    expect(d.requests[1]).not.toHaveProperty('rows');
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it.each(['unsupported', 'legacy'] as const)(
    'holds %s native storage without falling back to the draft or generic queue protocol',
    async (mode) => {
      const d = device();
      d[mode]();
      await expect(
        openProjectMarketplaceRequestCancellationChannel().exchange({
          action: 'cancel',
        }),
      ).rejects.toThrow(/Update the Android app/);
      expect(d.requests).toHaveLength(1);
      expect(d.received).not.toHaveBeenCalled();
      expect(d.fetch).not.toHaveBeenCalled();
    },
  );

  it('pins a cancellation proof before another storage transaction finishes', async () => {
    const d = device();
    d.hold();
    const first = openProjectMarketplaceRequestCancellationChannel();
    const second = openProjectMarketplaceRequestCancellationChannel();
    const pending = first.exchange({ action: 'list' });
    const request = {
      action: 'cancel',
      token: 'original-token',
      cancellation: 'original-id',
    };
    const cancel = second.exchange(request);
    request.token = 'replaced-later';
    request.cancellation = 'replaced-id';
    await Promise.resolve();
    await Promise.resolve();
    expect(d.requests).toHaveLength(1);
    d.release();
    await pending;
    expect(await cancel).toMatchObject({
      original: {
        action: 'cancel',
        token: 'original-token',
        cancellation: 'original-id',
      },
    });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it.each(['switchAccount', 'replaceBridge'] as const)(
    'does not adopt another session after %s',
    async (mode) => {
      const d = device();
      const channel = openProjectMarketplaceRequestCancellationChannel();
      d[mode]();
      await expect(channel.exchange({ action: 'cancel' })).rejects.toThrow(
        /account changed/,
      );
      expect(d.requests).toHaveLength(0);
    },
  );

  it('rejects an account switch during the native callback without acknowledging cancellation', async () => {
    const d = device();
    const channel = openProjectMarketplaceRequestCancellationChannel();
    d.received.mockImplementation(d.switchAccount);
    await expect(channel.exchange({ action: 'cancel' })).rejects.toThrow();
    expect(d.requests).toHaveLength(2);
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('does not send a queued cancellation after the account changes during the handshake', async () => {
    const d = device();
    d.hold();
    const channel = openProjectMarketplaceRequestCancellationChannel();
    const read = channel.exchange({ action: 'list' });
    const cancel = channel.exchange({
      action: 'cancel',
      token: 'original-proof',
    });
    const outcomes = Promise.allSettled([read, cancel]);
    await Promise.resolve();
    await Promise.resolve();
    d.switchAccount();
    d.release();
    expect((await outcomes).map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(d.requests).toHaveLength(1);
    expect(d.received).not.toHaveBeenCalled();
  });
});
