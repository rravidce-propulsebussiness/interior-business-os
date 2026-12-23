import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  access,
  isOperationHandover,
  openOperationHandoverChannel,
  openOperationHandoverCancellationChannel,
  removeReviewed,
  saveWork,
  submitDraft,
  syncEditors,
  type PhoneRow,
} from '../app/dashboard/phone-editor';

afterEach(() => vi.unstubAllGlobals());
const channels = [
  {
    name: 'draft',
    field: 'operationHandoverDraft',
    cap: 'operationHandoverDrafts',
    open: openOperationHandoverChannel,
  },
  {
    name: 'cancellation',
    field: 'operationHandoverCancellation',
    cap: 'operationHandoverCancellations',
    open: openOperationHandoverCancellationChannel,
  },
] as const;
function device(field: string, cap: string, rows: PhoneRow[] = []) {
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
    if (request[field]) deliver();
    bridge.onmessage({
      data: JSON.stringify({
        id: request.id,
        ok: request.owner === account,
        version: 1,
        rows: structuredClone(rows),
        generation,
        syncConnected: true,
        [cap]: capability,
        [field]: request[field]
          ? { supported: true, original: request[field] }
          : undefined,
        projectProcurementDraft: { mustNotReturn: true },
      }),
    });
  }
  const page = {
    BusinessEditorStore: bridge,
    setTimeout,
    clearTimeout,
    businessPhoneOffline: () => false,
    businessBundledWorkspace: true,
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
    setGeneration: (value: string | undefined) => {
      generation = value;
    },
    setCapability: (value: number | undefined) => {
      capability = value;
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
const identity = {
  operation: 'handover_create',
  projectId: 'project',
  recordId: 'independent-local-draft',
};

describe.each(channels)(
  'request $name native authorization',
  ({ field, cap, open }) => {
    it('returns only its dedicated reply after a current owner/generation handshake', async () => {
      const d = device(field, cap);
      const request = { action: 'read', ...identity };
      await expect(open().exchange(request)).resolves.toEqual({
        supported: true,
        original: request,
      });
      expect(d.requests).toHaveLength(2);
      expect(d.requests[0]).not.toHaveProperty(field);
      expect(d.requests[1]).toMatchObject({
        owner: 'current-owner',
        generation: 'active-generation',
        [field]: request,
      });
      expect(d.requests.every((row) => !('rows' in row))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
    });
    it.each([undefined, 0, 2])(
      'refuses unsupported capability %s before storing or cancelling',
      async (capability) => {
        const d = device(field, cap);
        d.setCapability(capability);
        await expect(
          open().exchange({ action: 'read', ...identity }),
        ).rejects.toThrow(/Update the Android app/);
        expect(d.requests).toHaveLength(1);
        expect(d.deliver).not.toHaveBeenCalled();
      },
    );
    it.each([undefined, ''])(
      'refuses missing generation %s',
      async (generation) => {
        const d = device(field, cap);
        d.setGeneration(generation);
        await expect(
          open().exchange({ action: 'read', ...identity }),
        ).rejects.toThrow(/Update the Android app/);
        expect(d.requests).toHaveLength(1);
      },
    );
    it('holds an existing channel after workspace change; only reopening selects the new generation', async () => {
      const d = device(field, cap);
      const channel = open();
      await channel.exchange({ action: 'list' });
      d.setGeneration('new-generation');
      await expect(
        channel.exchange({ action: 'checkReceipt', ...identity }),
      ).rejects.toThrow(/workspace changed/);
      expect(d.requests).toHaveLength(3);
      expect(d.requests[2]).not.toHaveProperty(field);
      await open().exchange({ action: 'list' });
      expect(d.requests[4]).toMatchObject({ generation: 'new-generation' });
    });
    it.each(['changed', 'missing-generation', 'missing-capability'])(
      'rejects a %s acknowledgement without claiming local success',
      async (mode) => {
        const d = device(field, cap);
        d.deliver.mockImplementation(() => {
          if (mode === 'missing-capability') d.setCapability(undefined);
          else d.setGeneration(mode === 'changed' ? 'different' : undefined);
        });
        await expect(
          open().exchange({
            action: 'save',
            ...identity,
            values: { reason: 'original' },
          }),
        ).rejects.toThrow(/workspace changed/);
        expect(d.requests).toHaveLength(2);
        expect(d.fetch).not.toHaveBeenCalled();
      },
    );
    it.each(['switchAccount', 'replaceBridge'] as const)(
      'refuses transfer after %s',
      async (change) => {
        const d = device(field, cap);
        const channel = open();
        d[change]();
        await expect(
          channel.exchange({ action: 'read', ...identity }),
        ).rejects.toThrow(/account changed/);
        expect(d.requests).toEqual([]);
      },
    );
    it('pins the independent draft identity and unfinished values before waiting for sibling storage', async () => {
      const d = device(field, cap);
      d.hold();
      const channel = open();
      const first = channel.exchange({ action: 'list' });
      const request = {
        action: 'save',
        ...identity,
        values: {
          customer_notes: '  original  ',
          results: [{ key: 'finish', result: ' unfinished ' }],
        },
      };
      const second = channel.exchange(request);
      request.recordId = 'another-draft';
      request.values.results[0]!.result = 'pass';
      await Promise.resolve();
      await Promise.resolve();
      expect(d.requests).toHaveLength(1);
      d.release();
      await first;
      await expect(second).resolves.toMatchObject({
        original: {
          recordId: identity.recordId,
          values: { results: [{ key: 'finish', result: ' unfinished ' }] },
        },
      });
      expect(d.fetch).not.toHaveBeenCalled();
    });
    it('clears queued operations after an account change during authorization', async () => {
      const d = device(field, cap);
      d.hold();
      const channel = open();
      const pending = Promise.allSettled([
        channel.exchange({ action: 'list' }),
        channel.exchange({ action: 'read', ...identity }),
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
  },
);

const actions = ['handover_create', 'handover_save', 'handover_approve'];
function row(
  action: string,
  kind: 'operation' | 'record' | 'site' = 'operation',
): PhoneRow {
  return {
    key: 'retained',
    kind,
    state: 'draft',
    label: 'Original handover',
    input:
      kind === 'operation' || kind === 'site'
        ? { operation: action }
        : {
            section:
              action === 'handover_create' ? 'operation_create' : 'operations',
            values: { action, input: {} },
          },
  };
}
describe('dedicated handovers cannot enter generic queue or cleanup paths', () => {
  it.each(actions)('protects typed and old %s entries', async (action) => {
    for (const kind of ['operation', 'record', 'site'] as const) {
      const original = row(action, kind);
      const d = device('operationHandoverDraft', 'operationHandoverDrafts', [
        original,
      ]);
      expect(isOperationHandover(original)).toBe(true);
      await expect(saveWork(original)).rejects.toThrow(/saved handover/);
      await expect(removeReviewed(original.key)).rejects.toThrow(
        /remains retained/,
      );
      await expect(submitDraft(original.key)).rejects.toThrow(
        /original receipt/,
      );
      await expect(
        access((rows) => {
          rows[0]!.input = {};
        }),
      ).rejects.toThrow(/dedicated review/);
      await expect(
        access((rows) => {
          rows.splice(0);
        }),
      ).rejects.toThrow(/dedicated review/);
      expect(d.requests.every((request) => !('rows' in request))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
    }
  });
  it('does not dispatch a pending legacy or typed handover through the generic foreground worker', async () => {
    const rows = actions.map((action) => ({
      ...row(action),
      state: 'pending' as const,
      key: action,
    }));
    rows.push({
      ...row('handover_create', 'record'),
      state: 'pending',
      key: 'legacy',
    });
    const d = device('operationHandoverDraft', 'operationHandoverDrafts', rows);
    await syncEditors();
    expect(d.fetch).not.toHaveBeenCalled();
    expect(d.requests.every((request) => !('rows' in request))).toBe(true);
  });
  it('protects native-marked history even when a generic envelope has been malformed', () => {
    expect(
      isOperationHandover({
        ...row('unknown'),
        operationHandover: {
          format: 1,
          sourceId: 'handover_create:local',
          recordId: 'local',
          epoch: 'epoch',
        },
      }),
    ).toBe(true);
    expect(isOperationHandover(row('site_note'))).toBe(false);
  });
});
