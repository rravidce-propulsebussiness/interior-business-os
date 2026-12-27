import { afterEach, describe, expect, it, vi } from 'vitest';
import { openProtectedOriginalChannel } from '../app/dashboard/phone-editor';

afterEach(() => vi.unstubAllGlobals());

function device() {
  let account = 'current-owner';
  let generation: string | undefined = 'active-generation';
  let capability: number | undefined = 1;
  let held = false;
  const requests: Record<string, unknown>[] = [];
  const waiting: Record<string, unknown>[] = [];
  const deliver = vi.fn();
  const bridge = {
    onmessage: (_event: { data: string }) => {
      void _event;
    },
    postMessage(raw: string) {
      const request = JSON.parse(raw);
      requests.push(request);
      if (held) waiting.push(request);
      else queueMicrotask(() => reply(request));
    },
  };
  function reply(request: Record<string, unknown>) {
    if (request.protectedOriginal) deliver();
    bridge.onmessage({
      data: JSON.stringify({
        id: request.id,
        ok: request.owner === account,
        version: 1,
        rows: [],
        generation,
        protectedOriginals: capability,
        protectedOriginal: request.protectedOriginal
          ? { supported: true, original: request.protectedOriginal }
          : undefined,
        projectProcurementDraft: { mustNotReturn: true },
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
    deliver,
    setGeneration: (next: string | undefined) => {
      generation = next;
    },
    setCapability: (next: number | undefined) => {
      capability = next;
    },
    switchAccount: () => {
      account = 'another-owner';
    },
    replaceBridge: () => {
      page.BusinessEditorStore = { ...bridge };
    },
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      for (const request of waiting.splice(0)) reply(request);
    },
  };
}

const ref = {
  family: 'project_procurement',
  sourceMenu: 'original-menu',
  operation: 'material_homeowner_cash',
  projectId: 'project',
  recordId: 'material',
};

describe('older protected originals use current pinned native authorization', () => {
  it.each(['list', 'read', 'history', 'checkReceipt'])(
    'sends %s only through the original reader, without a generic queue or HTTP request',
    async (action) => {
      const d = device();
      const request = { action, ref, token: 'original-proof' };
      await expect(
        openProtectedOriginalChannel().exchange(request),
      ).resolves.toEqual({ supported: true, original: request });
      expect(d.requests).toHaveLength(2);
      expect(d.requests[0]).not.toHaveProperty('protectedOriginal');
      expect(d.requests[1]).toMatchObject({
        owner: 'current-owner',
        generation: 'active-generation',
        protectedOriginal: request,
      });
      expect(d.requests.every((row) => !('rows' in row))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 0, 2])(
    'rejects unsupported reader capability %s before sending an original locator',
    async (capability) => {
      const d = device();
      d.setCapability(capability);
      await expect(
        openProtectedOriginalChannel().exchange({ action: 'read', ref }),
      ).rejects.toThrow(/Update the Android app/);
      expect(d.requests).toHaveLength(1);
      expect(d.deliver).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, ''])(
    'refuses missing active generation %s instead of using the original menu as authority',
    async (generation) => {
      const d = device();
      d.setGeneration(generation);
      await expect(
        openProtectedOriginalChannel().exchange({ action: 'read', ref }),
      ).rejects.toThrow(/Update the Android app/);
      expect(d.requests).toHaveLength(1);
      expect(d.deliver).not.toHaveBeenCalled();
    },
  );

  it('holds a previously opened reader after a menu change; reopening creates a separately authorized reader', async () => {
    const d = device();
    const channel = openProtectedOriginalChannel();
    await channel.exchange({ action: 'list' });
    d.setGeneration('new-generation');
    await expect(
      channel.exchange({ action: 'checkReceipt', ref, token: 'old-proof' }),
    ).rejects.toThrow(/workspace changed/);
    expect(d.requests).toHaveLength(3);
    expect(d.requests[2]).not.toHaveProperty('protectedOriginal');
    await openProtectedOriginalChannel().exchange({ action: 'list' });
    expect(d.requests[4]).toMatchObject({ generation: 'new-generation' });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it.each(['changed', 'missing-generation', 'missing-capability'])(
    'rejects a %s reply without reporting original receipt success',
    async (mode) => {
      const d = device();
      d.deliver.mockImplementation(() => {
        if (mode === 'missing-capability') d.setCapability(undefined);
        else d.setGeneration(mode === 'changed' ? 'different' : undefined);
      });
      await expect(
        openProtectedOriginalChannel().exchange({
          action: 'checkReceipt',
          ref,
          token: 'original-proof',
        }),
      ).rejects.toThrow(/workspace changed/);
      expect(d.requests).toHaveLength(2);
      expect(d.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['switchAccount', 'replaceBridge'] as const)(
    'refuses to transfer an existing reader after %s',
    async (mode) => {
      const d = device();
      const channel = openProtectedOriginalChannel();
      d[mode]();
      await expect(channel.exchange({ action: 'read', ref })).rejects.toThrow(
        /account changed/,
      );
      expect(d.requests).toEqual([]);
    },
  );

  it('pins the original locator and token before waiting for another storage request', async () => {
    const d = device();
    d.hold();
    const channel = openProtectedOriginalChannel();
    const first = channel.exchange({ action: 'list' });
    const request = {
      action: 'checkReceipt',
      ref: { ...ref },
      token: 'original-proof',
    };
    const second = channel.exchange(request);
    request.ref.sourceMenu = 'forged-menu';
    request.token = 'changed-proof';
    await Promise.resolve();
    await Promise.resolve();
    expect(d.requests).toHaveLength(1);
    d.release();
    await first;
    await expect(second).resolves.toMatchObject({
      original: { ref, token: 'original-proof' },
    });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('rejects queued original reads when the account changes during the authorization handshake', async () => {
    const d = device();
    d.hold();
    const channel = openProtectedOriginalChannel();
    const pending = Promise.allSettled([
      channel.exchange({ action: 'list' }),
      channel.exchange({ action: 'read', ref }),
    ]);
    await Promise.resolve();
    await Promise.resolve();
    d.switchAccount();
    d.release();
    expect((await pending).map((item) => item.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(d.requests).toHaveLength(1);
    expect(d.deliver).not.toHaveBeenCalled();
  });

  it('discards the visible result if the account changes during explicit receipt inspection', async () => {
    const d = device();
    d.deliver.mockImplementation(d.switchAccount);
    await expect(
      openProtectedOriginalChannel().exchange({
        action: 'checkReceipt',
        ref,
        token: 'original-proof',
      }),
    ).rejects.toThrow();
    expect(d.requests).toHaveLength(2);
    expect(d.fetch).not.toHaveBeenCalled();
  });
});
