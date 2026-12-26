import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isOperationWorkOrder,
  openOperationWorkOrderChannel,
  openOperationWorkOrderCancellationChannel,
  removeReviewed,
  saveWork,
  submitDraft,
  type PhoneRow,
} from '../app/dashboard/phone-editor';
import { OPERATION_WORK_ORDER_ACTIONS } from '../app/dashboard/operations/operation-work-order-types';
import {
  woCommand,
  woSubmission,
} from '../app/dashboard/operations/operation-work-order.test-fixtures';
afterEach(() => vi.unstubAllGlobals());
const modes = [
  {
    field: 'operationWorkOrderDraft',
    cap: 'operationWorkOrderDrafts',
    open: openOperationWorkOrderChannel,
  },
  {
    field: 'operationWorkOrderCancellation',
    cap: 'operationWorkOrderCancellations',
    open: openOperationWorkOrderCancellationChannel,
  },
] as const;
function device(field: string, cap: string, rows: PhoneRow[] = []) {
  let owner = 'current-owner',
    generation: string | undefined = 'current-generation',
    capability: number | undefined = 1;
  const requests: Record<string, unknown>[] = [],
    delivered = vi.fn(),
    fetch = vi.fn();
  const bridge = {
    onmessage: (event: { data: string }) => {
      void event;
    },
    postMessage(raw: string) {
      const request = JSON.parse(raw);
      requests.push(request);
      queueMicrotask(() => {
        if (request[field]) delivered();
        bridge.onmessage({
          data: JSON.stringify({
            id: request.id,
            ok: request.owner === owner,
            version: 1,
            rows: structuredClone(rows),
            generation,
            syncConnected: true,
            [cap]: capability,
            [field]: request[field]
              ? { supported: true, original: request[field] }
              : undefined,
            operationRequestDraft: { foreign: true },
          }),
        });
      });
    },
  };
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
    querySelector: () => ({ dataset: { editorOwner: owner } }),
  });
  vi.stubGlobal('fetch', fetch);
  return {
    requests,
    delivered,
    fetch,
    generation: (value: string | undefined) => {
      generation = value;
    },
    capability: (value: number | undefined) => {
      capability = value;
    },
    switchOwner: () => {
      owner = 'other-owner';
    },
    replaceBridge: () => {
      page.BusinessEditorStore = { ...bridge };
    },
  };
}
describe.each(modes)('$field pinned native bridge', ({ field, cap, open }) => {
  it('performs a read-only owner and generation handshake before its dedicated operation', async () => {
    const d = device(field, cap),
      request = {
        action: 'read',
        operation: 'work_order_create',
        projectId: 'project',
        recordId: 'local',
      };
    expect(await open().exchange(request)).toEqual({
      supported: true,
      original: request,
    });
    expect(d.requests).toHaveLength(2);
    expect(d.requests[0]).not.toHaveProperty(field);
    expect(d.requests[1]).toMatchObject({
      owner: 'current-owner',
      generation: 'current-generation',
      [field]: request,
    });
    expect(d.requests.every((row) => !('rows' in row))).toBe(true);
    expect(d.fetch).not.toHaveBeenCalled();
  });
  it.each([undefined, 0, 2])(
    'refuses unsupported capability %s before local mutation',
    async (capability) => {
      const d = device(field, cap);
      d.capability(capability);
      await expect(open().exchange({ action: 'list' })).rejects.toThrow(
        /Update the Android app/,
      );
      expect(d.requests).toHaveLength(1);
      expect(d.delivered).not.toHaveBeenCalled();
    },
  );
  it('rejects missing or changed generation, including a response from an old workspace', async () => {
    const d = device(field, cap);
    d.generation(undefined);
    await expect(open().exchange({ action: 'list' })).rejects.toThrow();
    d.generation('current-generation');
    const channel = open();
    await channel.exchange({ action: 'list' });
    d.generation('different-generation');
    await expect(channel.exchange({ action: 'checkReceipt' })).rejects.toThrow(
      /workspace changed/,
    );
    expect(d.delivered).toHaveBeenCalledOnce();
    d.delivered.mockImplementation(() => d.generation('obsolete-generation'));
    await expect(
      open().exchange({ action: 'save', values: { note: 'exact original' } }),
    ).rejects.toThrow(/workspace changed/);
    expect(d.fetch).not.toHaveBeenCalled();
  });
  it.each(['account', 'bridge'] as const)(
    'does not use a channel after its %s is replaced',
    async (replaced) => {
      const d = device(field, cap),
        channel = open();
      await channel.exchange({ action: 'list' });
      if (replaced === 'account') d.switchOwner();
      else d.replaceBridge();
      await expect(
        channel.exchange({ action: 'checkReceipt' }),
      ).rejects.toThrow(/account changed/);
      expect(d.delivered).toHaveBeenCalledOnce();
      expect(d.fetch).not.toHaveBeenCalled();
    },
  );
});
it.each(OPERATION_WORK_ORDER_ACTIONS)(
  'protects typed and legacy %s from every generic retry and removal path',
  async (operation) => {
    const command = woCommand(operation);
    for (const row of [
      {
        key: woSubmission,
        kind: 'site',
        state: 'review',
        label: 'Original',
        input: command,
      },
      {
        key: woSubmission,
        kind: 'operation',
        state: 'draft',
        label: 'Original',
        input: { ...command, operation: 'unknown', action: operation },
      },
      {
        key: woSubmission,
        kind: 'record',
        state: 'review',
        label: 'Legacy original',
        input: {
          section: 'operations',
          projectId: command.projectId,
          values: { action: operation, input: command.values },
        },
      },
    ] as PhoneRow[]) {
      expect(isOperationWorkOrder(row)).toBe(true);
      const d = device('operationWorkOrderDraft', 'operationWorkOrderDrafts', [
        row,
      ]);
      await expect(saveWork(row)).rejects.toThrow(/saved work order/);
      await expect(removeReviewed(row.key)).rejects.toThrow(/remains retained/);
      await expect(submitDraft(row.key)).rejects.toThrow(/original receipt/);
      expect(
        d.requests.every(
          (request) =>
            !('rows' in request) && !('operationWorkOrderDraft' in request),
        ),
      ).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
    }
  },
);
