import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isProjectProcurement,
  openProjectProcurementChannel,
  removeReviewed,
  saveWork,
  submitDraft,
  syncEditors,
  type PhoneRow,
} from '../app/dashboard/phone-editor';

afterEach(() => vi.unstubAllGlobals());

function device(initialRows: PhoneRow[] = []) {
  let account = 'first-account';
  let capability: number | undefined = 1;
  let generation: string | undefined = 'first-generation';
  let held = false;
  const requests: Record<string, unknown>[] = [];
  const pending: Record<string, unknown>[] = [];
  const change = vi.fn();
  const bridge = {
    onmessage: (_event: { data: string }) => {
      void _event;
    },
    postMessage(raw: string) {
      const request = JSON.parse(raw);
      requests.push(request);
      if (held) pending.push(request);
      else queueMicrotask(() => reply(request));
    },
  };
  function reply(request: Record<string, unknown>) {
    if (request.projectProcurementDraft) change();
    bridge.onmessage({
      data: JSON.stringify({
        id: request.id,
        ok: request.owner === account,
        rows: structuredClone(initialRows),
        version: 1,
        generation,
        projectProcurementDrafts: capability,
        projectProcurementDraft: request.projectProcurementDraft
          ? {
              supported: true,
              retained: request.projectProcurementDraft,
            }
          : undefined,
      }),
    });
  }
  const page = {
    BusinessEditorStore: bridge,
    setTimeout,
    clearTimeout,
    businessPhoneOffline: () => false,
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
    change,
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      for (const request of pending.splice(0)) reply(request);
    },
    unsupported: () => {
      capability = undefined;
    },
    legacy: () => {
      generation = undefined;
    },
    switchAccount: () => {
      account = 'second-account';
    },
    replaceBridge: () => {
      page.BusinessEditorStore = { ...bridge };
    },
  };
}

describe('procurement command native channel ownership', () => {
  it('uses the existing generation handshake and returns only the dedicated draft reply', async () => {
    const d = device();
    const channel = openProjectProcurementChannel();
    const request = {
      action: 'read',
      projectId: 'project',
    };
    await expect(channel.exchange(request)).resolves.toEqual({
      supported: true,
      retained: request,
    });
    expect(d.requests).toHaveLength(2);
    expect(d.requests[0]).not.toHaveProperty('projectProcurementDraft');
    expect(d.requests[1]).toMatchObject({
      owner: 'first-account',
      generation: 'first-generation',
      projectProcurementDraft: request,
    });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it.each(['unsupported', 'legacy'] as const)(
    'refuses %s storage before sending any procurement command',
    async (mode) => {
      const d = device();
      d[mode]();
      const channel = openProjectProcurementChannel();
      await expect(channel.exchange({ action: 'save' })).rejects.toThrow(
        /Update the Android app/,
      );
      expect(d.requests).toHaveLength(1);
      expect(d.requests[0]).not.toHaveProperty('projectProcurementDraft');
      expect(d.change).not.toHaveBeenCalled();
    },
  );

  it('serializes sibling forms and pins the payload before waiting', async () => {
    const d = device();
    d.hold();
    const first = openProjectProcurementChannel();
    const second = openProjectProcurementChannel();
    const reading = first.exchange({ action: 'read', projectId: 'first' });
    const request = {
      action: 'save',
      values: {
        supplier: 'Original supplier',
        amount: '  +005 ',
      },
    };
    const writing = second.exchange(request);
    request.values.amount = '12';
    await Promise.resolve();
    await Promise.resolve();
    expect(d.requests).toHaveLength(1);
    d.release();
    await reading;
    await expect(writing).resolves.toMatchObject({
      retained: {
        action: 'save',
        values: {
          supplier: 'Original supplier',
          amount: '  +005 ',
        },
      },
    });
    expect(d.requests).toHaveLength(4);
    expect(d.requests[2]).not.toHaveProperty('projectProcurementDraft');
    expect(d.requests[3]).toMatchObject({ generation: 'first-generation' });
  });

  it.each(['switchAccount', 'replaceBridge'] as const)(
    'does not adopt a new session after %s',
    async (mode) => {
      const d = device();
      const channel = openProjectProcurementChannel();
      d[mode]();
      await expect(channel.exchange({ action: 'save' })).rejects.toThrow(
        /account changed/,
      );
      expect(d.requests).toHaveLength(0);
    },
  );

  it('rejects an owner change while waiting without sending the queued write', async () => {
    const d = device();
    d.hold();
    const channel = openProjectProcurementChannel();
    const first = channel.exchange({ action: 'read' });
    const second = channel.exchange({ action: 'submit' });
    const outcomes = Promise.allSettled([first, second]);
    await Promise.resolve();
    await Promise.resolve();
    d.switchAccount();
    d.release();
    expect((await outcomes).map((value) => value.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(d.requests).toHaveLength(1);
    expect(d.change).not.toHaveBeenCalled();
  });

  it('rejects an identity change during the native write without reporting an accepted result', async () => {
    const d = device();
    const channel = openProjectProcurementChannel();
    d.change.mockImplementation(d.switchAccount);
    await expect(channel.exchange({ action: 'submit' })).rejects.toThrow();
    expect(d.requests).toHaveLength(2);
    expect(d.fetch).not.toHaveBeenCalled();
  });
});

describe('procurement commands cannot enter generic phone queue paths', () => {
  function row(marked: boolean, state: PhoneRow['state']): PhoneRow {
    return {
      key: '11111111-1111-4111-8111-111111111111',
      kind: 'site',
      state,
      label: 'Material decision',
      input: { operation: 'material_order_permission', projectId: 'project' },
      ...(marked
        ? {
            projectProcurement: {
              format: 1 as const,
              sourceId: 'material_order_permission:project',
              epoch: 'one',
            },
          }
        : {}),
    };
  }

  it.each([true, false])(
    'rejects generic creation for marked=%s commands before any storage call',
    async (marked) => {
      const d = device();
      await expect(saveWork(row(marked, 'draft'))).rejects.toThrow(
        /retained procurement/,
      );
      expect(d.requests).toEqual([]);
      expect(d.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'rejects generic draft promotion for marked=%s commands',
    async (marked) => {
      const retained = row(marked, 'draft');
      const d = device([retained]);
      await expect(submitDraft(retained.key)).rejects.toThrow(
        /retained procurement/,
      );
      expect(d.requests.every((request) => !('rows' in request))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
      expect(retained.state).toBe('draft');
    },
  );

  it.each(['draft', 'pending', 'sending', 'review', 'done'] as const)(
    'never removes a %s procurement command through generic review',
    async (state) => {
      for (const marked of [false, true]) {
        const retained = row(marked, state);
        const d = device([retained]);
        await expect(removeReviewed(retained.key)).rejects.toThrow(
          /remains retained/,
        );
        expect(d.requests.every((request) => !('rows' in request))).toBe(true);
        expect(d.fetch).not.toHaveBeenCalled();
      }
    },
  );

  it.each([true, false])(
    'leaves native dispatch ownership intact for marked=%s pending commands',
    async (marked) => {
      const retained = row(marked, 'pending');
      const d = device([retained]);
      await syncEditors();
      expect(d.requests.length).toBeGreaterThan(0);
      expect(d.requests.every((request) => !('rows' in request))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
      expect(retained.state).toBe('pending');
    },
  );

  it.each(['material_permission', 'cash'])(
    'holds an unmarked legacy %s instead of replaying or discarding it',
    async (operation) => {
      const retained = row(false, 'pending');
      retained.input.operation = operation;
      const d = device([retained]);
      expect(isProjectProcurement(retained)).toBe(true);
      await expect(saveWork(retained)).rejects.toThrow(/retained procurement/);
      await expect(submitDraft(retained.key)).rejects.toThrow(
        /retained procurement/,
      );
      await expect(removeReviewed(retained.key)).rejects.toThrow(
        /remains retained/,
      );
      await syncEditors();
      expect(d.requests.every((request) => !('rows' in request))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
    },
  );

  it('treats a malformed marked row as protected without classifying unrelated site work', () => {
    const retained = row(true, 'review');
    retained.input = { operation: 'report' };
    expect(isProjectProcurement(retained)).toBe(true);
    delete retained.projectProcurement;
    expect(isProjectProcurement(retained)).toBe(false);
  });
});
