import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  access,
  isOperationSnag,
  isOperationRequest,
  isOperationHandover,
  openOperationSnagChannel,
  openOperationSnagCancellationChannel,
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
    field: 'operationSnagDraft',
    cap: 'operationSnagDrafts',
    open: openOperationSnagChannel,
  },
  {
    name: 'cancellation',
    field: 'operationSnagCancellation',
    cap: 'operationSnagCancellations',
    open: openOperationSnagCancellationChannel,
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
  const events = new EventTarget();
  const page = {
    addEventListener: events.addEventListener.bind(events),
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
    revoke: () => events.dispatchEvent(new Event('business-access-revoked')),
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
  operation: 'snag_create',
  projectId: 'project',
  mode: 'creation',
  recordId: 'independent-local-draft',
};

describe.each(channels)(
  'snag $name native authorization',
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
    it.each(['switchAccount', 'replaceBridge', 'revoke'] as const)(
      'invalidates decoded data when %s occurs during asynchronous receipt verification',
      async (change) => {
        const d = device(field, cap);
        const channel = open();
        await channel.exchange({ action: 'read', ...identity });
        await Promise.resolve();
        d[change]();
        expect(() => channel.assertCurrent()).toThrow(/changed/);
        await expect(channel.confirmCurrent()).rejects.toThrow(/changed/);
        expect(d.requests).toHaveLength(2);
      },
    );
    it('checks native generation again after asynchronous receipt verification', async () => {
      const d = device(field, cap);
      const channel = open();
      await channel.exchange({ action: 'read', ...identity });
      await Promise.resolve();
      d.setGeneration('changed-during-verification');
      await expect(channel.confirmCurrent()).rejects.toThrow(
        /workspace changed/,
      );
      expect(() => channel.assertCurrent()).toThrow(/workspace changed/);
      expect(d.requests).toHaveLength(3);
      expect(d.requests[2]).not.toHaveProperty(field);
      expect(d.fetch).not.toHaveBeenCalled();
    });
    it('confirms an unchanged native generation without resubmitting a command', async () => {
      const d = device(field, cap);
      const channel = open();
      await channel.exchange({ action: 'read', ...identity });
      await expect(channel.confirmCurrent()).resolves.toBeUndefined();
      expect(() => channel.assertCurrent()).not.toThrow();
      expect(d.requests).toHaveLength(3);
      expect(d.requests[2]).not.toHaveProperty(field);
      expect(d.deliver).toHaveBeenCalledTimes(1);
    });
    it('pins the independent draft identity and unfinished values before waiting for sibling storage', async () => {
      const d = device(field, cap);
      d.hold();
      const channel = open();
      const first = channel.exchange({ action: 'list' });
      const request = {
        action: 'save',
        ...identity,
        values: {
          notes: '  original  ',
          draft: { title: '  unfinished title  ' },
        },
      };
      const second = channel.exchange(request);
      request.recordId = 'another-draft';
      request.mode = 'record';
      request.values.draft.title = 'changed title';
      await Promise.resolve();
      await Promise.resolve();
      expect(d.requests).toHaveLength(1);
      d.release();
      await first;
      await expect(second).resolves.toMatchObject({
        original: {
          recordId: identity.recordId,
          mode: identity.mode,
          values: { draft: { title: '  unfinished title  ' } },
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

const actions = [
  'snag_create',
  'snag_assign',
  'snag_in_progress',
  'snag_ready_for_review',
  'snag_verified',
  'snag_closed',
  'snag_reopened',
];
function row(
  action: string,
  kind: 'operation' | 'record' | 'site' = 'operation',
): PhoneRow {
  return {
    key: 'retained',
    kind,
    state: 'draft',
    label: 'Original snag',
    input:
      kind === 'operation' || kind === 'site'
        ? { operation: action }
        : {
            section: 'operations',
            values: { action, input: {} },
          },
  };
}
describe('dedicated snag commands cannot enter generic queue or cleanup paths', () => {
  it.each(actions)('protects typed and old %s entries', async (action) => {
    for (const kind of ['operation', 'record', 'site'] as const) {
      const original = row(action, kind);
      const d = device('operationSnagDraft', 'operationSnagDrafts', [original]);
      expect(isOperationSnag(original)).toBe(true);
      await expect(saveWork(original)).rejects.toThrow(/saved snag/);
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
  it('does not dispatch a pending legacy or typed snag command through the generic foreground worker', async () => {
    const rows = actions.map((action) => ({
      ...row(action),
      state: 'pending' as const,
      key: action,
    }));
    rows.push({
      ...row('snag_create', 'record'),
      state: 'pending',
      key: 'legacy',
    });
    const d = device('operationSnagDraft', 'operationSnagDrafts', rows);
    await syncEditors();
    expect(d.fetch).not.toHaveBeenCalled();
    expect(d.requests.every((request) => !('rows' in request))).toBe(true);
  });
  it('protects native-marked history even when a generic envelope has been malformed', () => {
    expect(
      isOperationSnag({
        ...row('unknown'),
        operationSnag: {
          format: 1,
          sourceId: 'snag_create:local',
          recordId: 'local',
          mode: 'creation',
          epoch: 'epoch',
        },
      }),
    ).toBe(true);
    expect(isOperationSnag(row('site_note'))).toBe(false);
  });
});

describe.each([
  { action: 'snag_create', recognize: isOperationSnag },
  { action: 'request_create', recognize: isOperationRequest },
  { action: 'handover_create', recognize: isOperationHandover },
])('ambiguous $action originals stay protected', ({ action, recognize }) => {
  it.each(['action', 'operation'] as const)(
    'does not let another conflicting alias hide the original %s',
    async (known) => {
      const original = row(action, 'record');
      original.state = 'pending';
      original.input.values = {
        action: 'unknown-action',
        operation: 'unknown-operation',
        [known]: action,
        input: { notes: '  Exact ambiguous original  ' },
      };
      const before = structuredClone(original);
      const d = device('operationSnagDraft', 'operationSnagDrafts', [original]);
      expect(recognize(original)).toBe(true);
      await expect(
        access((rows) => {
          rows.splice(0);
        }),
      ).rejects.toThrow(/dedicated review/);
      await expect(saveWork({ ...original, input: {} })).rejects.toThrow();
      await expect(removeReviewed(original.key)).rejects.toThrow(/retained/);
      await syncEditors();
      expect(original).toEqual(before);
      expect(d.fetch).not.toHaveBeenCalled();
      expect(d.requests.every((request) => !('rows' in request))).toBe(true);
    },
  );
});

it('holds the old inline snag envelope without manufacturing an operation or changing its input', async () => {
  const original: PhoneRow = {
    key: 'inline-snag',
    kind: 'site',
    state: 'pending',
    label: 'Original snag',
    input: {
      kind: 'snag',
      project_id: 'original-project',
      title: '  Original title  ',
      description: 'Unfinished\ud800',
      priority: 'low',
    },
  };
  const before = structuredClone(original);
  const d = device('operationSnagDraft', 'operationSnagDrafts', [original]);
  expect(isOperationSnag(original)).toBe(true);
  await expect(saveWork(original)).rejects.toThrow(/saved snag/);
  await expect(removeReviewed(original.key)).rejects.toThrow(/retained/);
  await expect(submitDraft(original.key)).rejects.toThrow(/original receipt/);
  await syncEditors();
  expect(original).toEqual(before);
  expect(d.fetch).not.toHaveBeenCalled();
});
