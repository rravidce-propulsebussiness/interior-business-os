import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isProjectStageLifecycle,
  openProjectStageLifecycleChannel,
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
    if (request.projectStageLifecycleDraft) change();
    bridge.onmessage({
      data: JSON.stringify({
        id: request.id,
        ok: request.owner === account,
        rows: structuredClone(initialRows),
        version: 1,
        generation,
        projectStageLifecycleDrafts: capability,
        projectStageLifecycleDraft: request.projectStageLifecycleDraft
          ? { supported: true, retained: request.projectStageLifecycleDraft }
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

describe('stage lifecycle native channel ownership', () => {
  it('uses the existing generation handshake and returns only the dedicated draft reply', async () => {
    const d = device();
    const channel = openProjectStageLifecycleChannel();
    const request = { action: 'read', projectId: 'project', stageId: 'stage' };
    await expect(channel.exchange(request)).resolves.toEqual({
      supported: true,
      retained: request,
    });
    expect(d.requests).toHaveLength(2);
    expect(d.requests[0]).not.toHaveProperty('projectStageLifecycleDraft');
    expect(d.requests[1]).toMatchObject({
      owner: 'first-account',
      generation: 'first-generation',
      projectStageLifecycleDraft: request,
    });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it.each(['unsupported', 'legacy'] as const)(
    'refuses %s storage before sending any lifecycle request',
    async (mode) => {
      const d = device();
      d[mode]();
      const channel = openProjectStageLifecycleChannel();
      await expect(channel.exchange({ action: 'save' })).rejects.toThrow(
        /Update the Android app/,
      );
      expect(d.requests).toHaveLength(1);
      expect(d.requests[0]).not.toHaveProperty('projectStageLifecycleDraft');
      expect(d.change).not.toHaveBeenCalled();
    },
  );

  it('serializes sibling forms and pins the payload before waiting', async () => {
    const d = device();
    d.hold();
    const first = openProjectStageLifecycleChannel();
    const second = openProjectStageLifecycleChannel();
    const reading = first.exchange({ action: 'read', stageId: 'first' });
    const request = { action: 'save', values: { action: 'pause' } };
    const writing = second.exchange(request);
    request.values.action = 'resume';
    await Promise.resolve();
    await Promise.resolve();
    expect(d.requests).toHaveLength(1);
    d.release();
    await reading;
    await expect(writing).resolves.toMatchObject({
      retained: { action: 'save', values: { action: 'pause' } },
    });
    expect(d.requests).toHaveLength(4);
    expect(d.requests[2]).not.toHaveProperty('projectStageLifecycleDraft');
    expect(d.requests[3]).toMatchObject({ generation: 'first-generation' });
  });

  it.each(['switchAccount', 'replaceBridge'] as const)(
    'does not adopt a new session after %s',
    async (mode) => {
      const d = device();
      const channel = openProjectStageLifecycleChannel();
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
    const channel = openProjectStageLifecycleChannel();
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
    const channel = openProjectStageLifecycleChannel();
    d.change.mockImplementation(d.switchAccount);
    await expect(channel.exchange({ action: 'submit' })).rejects.toThrow();
    expect(d.requests).toHaveLength(2);
    expect(d.fetch).not.toHaveBeenCalled();
  });
});

describe('stage commands cannot enter generic phone queue paths', () => {
  function row(marked: boolean, state: PhoneRow['state']): PhoneRow {
    return {
      key: '11111111-1111-4111-8111-111111111111',
      kind: 'site',
      state,
      label: 'Foundation stage action',
      input: { operation: 'stage_execution', projectId: 'project' },
      ...(marked
        ? {
            projectStageLifecycle: {
              format: 1 as const,
              sourceId: 'stage',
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
        /retained stage command/,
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
        /retained stage command/,
      );
      expect(d.requests.every((request) => !('rows' in request))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
      expect(retained.state).toBe('draft');
    },
  );

  it.each(['draft', 'pending', 'sending', 'review', 'done'] as const)(
    'never removes a %s lifecycle command through generic review',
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

  it('treats a malformed marked row as protected without classifying unrelated site work', () => {
    const retained = row(true, 'review');
    retained.input = { operation: 'report' };
    expect(isProjectStageLifecycle(retained)).toBe(true);
    delete retained.projectStageLifecycle;
    expect(isProjectStageLifecycle(retained)).toBe(false);
  });
});
