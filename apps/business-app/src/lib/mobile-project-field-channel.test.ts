import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isProjectStageField,
  openProjectStageFieldChannel,
  openProjectStageFieldAttachmentChannel,
  openProjectStageFieldCancellationChannel,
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
    if (request.projectStageFieldDraft) change();
    bridge.onmessage({
      data: JSON.stringify({
        id: request.id,
        ok: request.owner === account,
        rows: structuredClone(initialRows),
        version: 1,
        generation,
        projectStageFieldDrafts: capability,
        projectStageFieldAttachments: capability,
        projectStageFieldCancellations: capability,
        projectStageFieldAttachment: request.projectStageFieldAttachment
          ? { supported: true, retained: request.projectStageFieldAttachment }
          : undefined,
        projectStageFieldCancellation: request.projectStageFieldCancellation
          ? { supported: true, retained: request.projectStageFieldCancellation }
          : undefined,
        projectStageFieldDraft: request.projectStageFieldDraft
          ? {
              supported: true,
              retained: request.projectStageFieldDraft,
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

describe('field command native channel ownership', () => {
  it('uses the existing generation handshake and returns only the dedicated draft reply', async () => {
    const d = device();
    const channel = openProjectStageFieldChannel();
    const request = {
      action: 'read',
      projectId: 'project',
      stageId: 'stage',
    };
    await expect(channel.exchange(request)).resolves.toEqual({
      supported: true,
      retained: request,
    });
    expect(d.requests).toHaveLength(2);
    expect(d.requests[0]).not.toHaveProperty('projectStageFieldDraft');
    expect(d.requests[1]).toMatchObject({
      owner: 'first-account',
      generation: 'first-generation',
      projectStageFieldDraft: request,
    });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it.each(['unsupported', 'legacy'] as const)(
    'refuses %s storage before sending any field command',
    async (mode) => {
      const d = device();
      d[mode]();
      const channel = openProjectStageFieldChannel();
      await expect(channel.exchange({ action: 'save' })).rejects.toThrow(
        /Update the Android app/,
      );
      expect(d.requests).toHaveLength(1);
      expect(d.requests[0]).not.toHaveProperty('projectStageFieldDraft');
      expect(d.change).not.toHaveBeenCalled();
    },
  );

  it('serializes sibling forms and pins the payload before waiting', async () => {
    const d = device();
    d.hold();
    const first = openProjectStageFieldChannel();
    const second = openProjectStageFieldChannel();
    const reading = first.exchange({ action: 'read', stageId: 'first' });
    const request = {
      action: 'save',
      values: { note: 'Original onsite remark' },
    };
    const writing = second.exchange(request);
    request.values.note = 'Changed later';
    await Promise.resolve();
    await Promise.resolve();
    expect(d.requests).toHaveLength(1);
    d.release();
    await reading;
    await expect(writing).resolves.toMatchObject({
      retained: {
        action: 'save',
        values: { note: 'Original onsite remark' },
      },
    });
    expect(d.requests).toHaveLength(4);
    expect(d.requests[2]).not.toHaveProperty('projectStageFieldDraft');
    expect(d.requests[3]).toMatchObject({ generation: 'first-generation' });
  });

  it.each(['switchAccount', 'replaceBridge'] as const)(
    'does not adopt a new session after %s',
    async (mode) => {
      const d = device();
      const channel = openProjectStageFieldChannel();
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
    const channel = openProjectStageFieldChannel();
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
    const channel = openProjectStageFieldChannel();
    d.change.mockImplementation(d.switchAccount);
    await expect(channel.exchange({ action: 'submit' })).rejects.toThrow();
    expect(d.requests).toHaveLength(2);
    expect(d.fetch).not.toHaveBeenCalled();
  });
});

describe('field commands cannot enter generic phone queue paths', () => {
  function row(marked: boolean, state: PhoneRow['state']): PhoneRow {
    return {
      key: '11111111-1111-4111-8111-111111111111',
      kind: 'site',
      state,
      label: 'Foundation stage action',
      input: { operation: 'stage_field', projectId: 'project' },
      ...(marked
        ? {
            projectStageField: {
              format: 1 as const,
              sourceId: 'material',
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
        /retained field/,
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
      await expect(submitDraft(retained.key)).rejects.toThrow(/retained field/);
      expect(d.requests.every((request) => !('rows' in request))).toBe(true);
      expect(d.fetch).not.toHaveBeenCalled();
      expect(retained.state).toBe('draft');
    },
  );

  it.each(['draft', 'pending', 'sending', 'review', 'done'] as const)(
    'never removes a %s field command through generic review',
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
    expect(isProjectStageField(retained)).toBe(true);
    delete retained.projectStageField;
    expect(isProjectStageField(retained)).toBe(false);
  });
});

describe('earlier unverified field rows remain visible but never rearmed', () => {
  it.each(['work', 'checklist'])(
    'holds original legacy %s raw values during every generic admission/recovery path',
    async (operation) => {
      const original: PhoneRow = {
        key: '11111111-1111-4111-8111-111111111111',
        kind: 'site',
        state: 'pending',
        label: 'Earlier field save',
        input: {
          operation,
          projectId: 'project',
          stageId: 'stage',
          kind: 'work',
          index: 0,
          note: '  Original unconfirmed text  ',
          measurements: 'unfinished',
        },
        recovery: { handle: 'earlier-field', state: 'review', ambiguous: true },
      };
      const before = structuredClone(original);
      const d = device([original]);
      expect(isProjectStageField(original)).toBe(true);
      await expect(saveWork(original)).rejects.toThrow(/retained field/);
      await expect(submitDraft(original.key)).rejects.toThrow();
      await expect(removeReviewed(original.key)).rejects.toThrow(
        /remains retained/,
      );
      await syncEditors();
      expect(original).toEqual(before);
      expect(d.fetch).not.toHaveBeenCalled();
      expect(d.requests.every((r) => !('rows' in r))).toBe(true);
    },
  );
  it('does not classify unrelated site report, gate or material actions as old field work', () => {
    for (const operation of ['report', 'gate', 'material_request'])
      expect(
        isProjectStageField({
          key: 'x',
          kind: 'site',
          label: 'Other work',
          state: 'draft',
          input: { operation },
        }),
      ).toBe(false);
  });
});

describe.each([
  ['projectStageFieldAttachment', openProjectStageFieldAttachmentChannel],
  ['projectStageFieldCancellation', openProjectStageFieldCancellationChannel],
] as const)('isolated %s channel', (field, open) => {
  it('returns only its own dedicated reply through the existing serialized owner handshake', async () => {
    const d = device();
    const request = {
      action: field === 'projectStageFieldAttachment' ? 'begin' : 'inspect',
      projectId: 'project',
      stageId: 'stage',
      kind: 'work',
      index: 0,
    };
    expect(await open().exchange(request)).toEqual({
      supported: true,
      retained: request,
    });
    expect(d.requests[1]).toMatchObject({
      [field]: request,
      owner: 'first-account',
      generation: 'first-generation',
    });
    expect(d.requests[1]).not.toHaveProperty('rows');
    expect(d.requests[1]).not.toHaveProperty('projectStageFieldDraft');
    expect(d.fetch).not.toHaveBeenCalled();
  });
  it.each(['unsupported', 'legacy'] as const)(
    'refuses %s storage before admission',
    async (mode) => {
      const d = device();
      d[mode]();
      await expect(open().exchange({ action: 'cancel' })).rejects.toThrow(
        /Update the Android app/,
      );
      expect(d.requests).toHaveLength(1);
      expect(d.requests[0]).not.toHaveProperty(field);
    },
  );
});
