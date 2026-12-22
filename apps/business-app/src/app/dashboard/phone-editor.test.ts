import { afterEach, describe, expect, it, vi } from 'vitest';
import { phoneSite } from './phone-site';
import {
  stageRecord,
  saveWork,
  submitDraft,
  readAttachment,
  storeCutlist,
  phoneRows,
  storeBoq,
  storeBill,
  storeQuote,
  storeEstimate,
  syncEditors,
  saveContactDraft,
  restoreRecovery,
  continueRecovered,
  type PhoneRow,
} from './phone-editor';

afterEach(() => vi.unstubAllGlobals());
function device() {
  let rows: PhoneRow[] = [];
  const blocks = new Map<string, string>();
  let version = 0;
  let disconnected = true;
  let generation: string | undefined = 'generation-one';
  let changeOnWrite = false;
  const requests: Record<string, unknown>[] = [];
  const recovery = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const bridge = {
    onmessage: vi.fn<(event: { data: string }) => void>(),
    postMessage(raw: string) {
      const input = JSON.parse(raw);
      requests.push(input);
      const reply = (result: Record<string, unknown>) =>
        bridge.onmessage({
          data: JSON.stringify({
            ok: true,
            id: input.id,
            generation,
            rows,
            version,
            ...result,
          }),
        });
      const writes =
        input.rows ||
        input.contactDraft ||
        input.part ||
        ['restore', 'release'].includes(input.recovery?.action);
      if (writes && changeOnWrite) {
        generation = 'generation-two';
        changeOnWrite = false;
      }
      if (writes && generation && input.generation !== generation) {
        reply({
          ok: false,
          message: 'Workspace changed. Reopen before saving.',
        });
        return;
      }
      if (input.part) {
        const key = input.part + ':' + input.index;
        if (input.data) blocks.set(key, input.data);
        reply({
          data: blocks.get(key),
          written: !!input.data,
        });
        return;
      }
      if (input.recovery) {
        reply({ recovery: recovery(input.recovery) });
        return;
      }
      if (input.rows) {
        expect(input.version).toBe(version++);
        rows = input.rows;
      }
      reply({});
    },
  };
  vi.stubGlobal('window', {
    BusinessEditorStore: bridge,
    businessPhoneOffline: () => disconnected,
    setTimeout,
    clearTimeout,
    dispatchEvent: vi.fn(),
  });
  vi.stubGlobal('document', {
    querySelector: () => ({ dataset: { editorOwner: 'account' } }),
  });
  const post = vi.fn(async (_path: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body));
    return Response.json({
      ok: true,
      revisionId: 'revision',
      id: body.input.id ?? 'boq-server',
      version: 2,
    });
  });
  vi.stubGlobal('fetch', post);
  return {
    post,
    requests,
    recovery,
    seed: (saved: PhoneRow[]) => {
      rows = structuredClone(saved);
    },
    changeBeforeWrite: () => {
      changeOnWrite = true;
    },
    legacy: () => {
      generation = undefined;
    },
    online: () => {
      disconnected = false;
    },
  };
}
describe('encrypted Android editor queue', () => {
  it('binds direct draft writes to the generation read from native storage', async () => {
    const d = device();
    await saveContactDraft({
      key: 'contact',
      leadId: null,
      industryKey: 'construction',
      data: { name: 'Draft' },
    });
    expect(d.requests).toHaveLength(2);
    expect(d.requests[0]?.generation).toBeUndefined();
    expect(d.requests[1]).toMatchObject({
      generation: 'generation-one',
      contactDraft: { key: 'contact' },
    });
    expect(d.post).not.toHaveBeenCalled();
  });

  it('rejects a stale generation without reporting a save or overwriting the new workspace', async () => {
    const d = device();
    d.changeBeforeWrite();
    const row: PhoneRow = {
      key: 'new',
      kind: 'quote',
      state: 'draft',
      label: 'Draft',
      input: {},
    };
    await expect(storeQuote(row)).rejects.toThrow('Workspace changed');
    expect(await phoneRows()).toEqual([]);
    await storeQuote(row);
    expect(await phoneRows()).toEqual([row]);
    expect(d.post).not.toHaveBeenCalled();
  });

  it('keeps recovery holds out of automatic sync even if a saved state says pending', async () => {
    const d = device();
    const row: PhoneRow = {
      key: 'restored',
      kind: 'boq',
      state: 'pending',
      label: 'Saved work',
      input: {},
      recovery: {
        handle: 'saved-operation',
        state: 'pending',
        ambiguous: false,
      },
    };
    d.seed([row]);
    d.online();
    await syncEditors();
    await syncEditors();
    expect(await phoneRows()).toEqual([row]);
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });

  it('requires a confirmed recovery acknowledgement and never sends a restored review copy', async () => {
    const d = device();
    const item = {
      source: 'old-menu',
      key: 'restored',
      fingerprint: 'payload',
      kind: 'boq',
      label: 'Saved',
      state: 'pending',
    };
    d.online();
    await expect(restoreRecovery(item)).rejects.toThrow('not confirmed');
    d.recovery.mockImplementationOnce(() => {
      d.seed([
        {
          key: item.key,
          kind: 'boq',
          state: 'review',
          label: item.label,
          input: {},
          recovery: {
            handle: 'saved-operation',
            state: 'pending',
            ambiguous: false,
          },
        },
      ]);
      return { restored: true };
    });
    await restoreRecovery(item);
    await syncEditors();
    expect((await phoneRows())[0]?.state).toBe('review');
    expect(d.post).not.toHaveBeenCalled();
    await expect(
      continueRecovered(item.key, 'saved-operation'),
    ).rejects.toThrow('not confirmed');
    expect(d.recovery).toHaveBeenLastCalledWith({
      action: 'release',
      key: item.key,
      handle: 'saved-operation',
    });
    expect((await phoneRows())[0]?.recovery).toBeDefined();
    expect(
      d.requests
        .filter((request) => request.recovery)
        .every((request) => request.generation === 'generation-one'),
    ).toBe(true);
  });

  it('retains compatibility when an older native bridge omits generation metadata', async () => {
    const d = device();
    d.legacy();
    await storeQuote({
      key: 'legacy',
      kind: 'quote',
      state: 'draft',
      label: 'Draft',
      input: {},
    });
    expect((await phoneRows())[0]?.key).toBe('legacy');
    expect(d.post).not.toHaveBeenCalled();
  });

  it('keeps edited invoice drafts local when Sync turns on', async () => {
    const d = device();
    await storeBill(
      'a',
      'sales_invoice',
      { partyName: 'Example' },
      { lines: [1] },
    );
    await storeBill(
      'a',
      'sales_invoice',
      { partyName: 'Example' },
      { lines: [2] },
    );
    await storeBill(
      'b',
      'purchase_bill',
      { partyName: 'Supplier' },
      { lines: [3] },
    );
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    const rows = await phoneRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.input.state).toEqual({ lines: [2] });
  });
  it('coalesces a new BOQ and later autosaves before a single create', async () => {
    const d = device();
    const base = { title: 'Home', projectId: 'p' };
    const { id } = await storeBoq(base);
    await storeBoq({ ...base, id, version: 3, items: [{ name: 'Slab' }] });
    await expect(storeBoq(base)).rejects.toThrow('pending BOQ');
    expect(d.post).not.toHaveBeenCalled();
    d.online();
    await Promise.all([syncEditors(), syncEditors()]);
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(d.post.mock.calls[0]?.[1].body)).input).toEqual({
      ...base,
      items: [{ name: 'Slab' }],
    });
    expect((await phoneRows())[0]?.remote).toBe('boq-server');
  });
  it('uses the original cloud version for subsequent disconnected BOQ edits', async () => {
    device();
    await storeBoq({ id: 'saved', version: 7, title: 'A' });
    await storeBoq({ id: 'saved', version: 8, title: 'B' });
    expect((await phoneRows())[0]?.input).toMatchObject({
      version: 7,
      title: 'B',
    });
  });
  it('creates a quote before attaching the saved floor measurements', async () => {
    const d = device();
    await storeQuote({
      kind: 'quote',
      key: 'temp',
      input: { clientName: 'Demo' },
      label: 'Demo',
      state: 'draft',
    });
    await storeEstimate('temp', 'Demo', 1, { rows: [{ lengthFeet: '40' }] });
    expect(d.post).not.toHaveBeenCalled();
    d.online();
    await syncEditors();
    await syncEditors();
    const posts = d.post.mock.calls.map((call) =>
      JSON.parse(String(call[1].body)),
    );
    expect(posts.map((p) => p.kind)).toEqual(['quote', 'sft']);
    expect(posts[1].input).toMatchObject({
      id: 'revision',
      input: { rows: [{ lengthFeet: '40' }] },
    });
  });
  it('keeps an unconfirmed create for review without submitting a duplicate', async () => {
    const d = device();
    await storeQuote({
      key: 'draft',
      kind: 'quote',
      state: 'pending',
      input: {},
      label: 'Demo',
    });
    d.post.mockRejectedValueOnce(Error('lost reply'));
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]?.state).toBe('review');
  });

  it('restores multi-part evidence locally and removes the attachment after confirmation', async () => {
    const d = device();
    const form = new FormData();
    const bytes = Uint8Array.from({ length: 400000 }, (_, i) => i % 251);
    form.set('file', new File([bytes], 'site.jpg', { type: 'image/jpeg' }));
    form.set('caption', 'Footing');
    expect(await phoneSite('upload', 'siteA', form)).toMatchObject({
      onPhone: true,
    });
    const row = (await phoneRows())[0]!;
    expect(
      Buffer.compare(
        Buffer.from(await (await readAttachment(row)).arrayBuffer()),
        bytes,
      ),
    ).toBe(0);
    expect(d.post).not.toHaveBeenCalled();
    d.post.mockResolvedValueOnce(Response.json({ ok: true }));
    d.online();
    await syncEditors();
    const body = d.post.mock.calls[0]![1].body as FormData;
    expect(JSON.parse(String(body.get('envelope')))).toMatchObject({
      owner: 'account',
      kind: 'site',
      input: {
        operation: 'upload',
        projectId: 'siteA',
        values: { caption: 'Footing' },
      },
    });
    expect((body.get('file') as File).size).toBe(bytes.length);
    expect((await phoneRows())[0]?.state).toBe('done');
    expect((await phoneRows())[0]?.file).toBeUndefined();
  });
  it('holds finance and sign-off drafts for confirmation and never repeats an uncertain submission', async () => {
    const d = device();
    await saveWork({
      kind: 'finance',
      state: 'draft',
      key: 'f',
      input: { action: 'contract_status' },
      label: 'Contract',
    });
    await phoneSite('client_approve', 'siteA', new FormData());
    await expect(submitDraft('f')).rejects.toThrow();
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    d.post.mockRejectedValueOnce(Error('connection lost'));
    await submitDraft('f');
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows()).map((r) => r.state)).toEqual([
      'review',
      'draft',
    ]);
  });
  it('blocks dependent changes on one site after an interrupted response while syncing another site', async () => {
    const d = device();
    for (const [id, note] of [
      ['first', 'a'],
      ['first', 'b'],
      ['second', 'c'],
    ] as const) {
      const form = new FormData();
      form.set('notes', note);
      await phoneSite('gate_add', id, form);
    }
    d.post.mockRejectedValueOnce(Error('lost reply'));
    d.online();
    await syncEditors();
    expect((await phoneRows()).map((r) => r.state)).toEqual([
      'review',
      'pending',
      'done',
    ]);
  });
  it('queues an attachment for one conversation and checks both scoped requests', async () => {
    const d = device();
    const message = { connectionId: 'line', to: 'person', caption: 'Estimate' };
    await saveWork(
      {
        kind: 'media',
        state: 'pending',
        key: crypto.randomUUID(),
        label: 'Attachment',
        input: message,
      },
      new File(['document'], 'estimate.pdf', { type: 'application/pdf' }),
    );
    expect(d.post).not.toHaveBeenCalled();
    d.post
      .mockResolvedValueOnce(
        Response.json({
          mediaId: 'file',
          mediaType: 'document',
          fileName: 'estimate.pdf',
        }),
      )
      .mockResolvedValueOnce(Response.json({ sent: true }));
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post.mock.calls.map((c) => c[0])).toEqual([
      '/api/whatsapp/media',
      '/api/whatsapp/messages',
    ]);
    for (const [, req] of d.post.mock.calls)
      expect(new Headers(req.headers).get('X-Workspace-Scope')).toBe('account');
    expect(JSON.parse(String(d.post.mock.calls[1]![1].body))).toMatchObject({
      ...message,
      mediaId: 'file',
      filename: 'estimate.pdf',
    });
    expect((await phoneRows())[0]?.state).toBe('done');
  });
  it('does not send a file to another workspace if the active user changes after upload', async () => {
    const d = device();
    await saveWork(
      {
        kind: 'media',
        state: 'pending',
        key: crypto.randomUUID(),
        label: 'Photo',
        input: { connectionId: 'line', to: 'person' },
      },
      new File(['photo'], 'photo.jpg'),
    );
    d.post.mockImplementationOnce(async () => {
      vi.stubGlobal('document', {
        querySelector: () => ({ dataset: { editorOwner: 'different' } }),
      });
      return Response.json({ mediaId: 'file', mediaType: 'image' });
    });
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
  });
  it('retains the last supplier bill attachment without issuing it', async () => {
    const d = device();
    for (const name of ['one.pdf', 'two.pdf'])
      await storeBill('bill', 'purchase_bill', {}, {}, new File([name], name));
    expect(await (await readAttachment((await phoneRows())[0]!)).text()).toBe(
      'two.pdf',
    );
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
  });
  it('coalesces cutlist edits while retaining the original cloud version', async () => {
    const d = device();
    await storeCutlist('c', { projectName: 'Kitchen' }, 4);
    await storeCutlist('c', { projectName: 'Kitchen updated' }, 5);
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(String(d.post.mock.calls[0]![1].body)).input,
    ).toMatchObject({
      id: 'c',
      version: 4,
      document: { projectName: 'Kitchen updated' },
    });
  });

  it('keeps stock, catalog, branding, lead details and proof decisions local until individually submitted', async () => {
    const d = device();
    for (const section of [
      'operations',
      'catalog',
      'branding',
      'lead',
      'proof',
    ] as const)
      await stageRecord(section, section, { action: 'saved' });
    d.online();
    await syncEditors();
    const rows = await phoneRows();
    expect(rows).toHaveLength(5);
    expect(d.post).not.toHaveBeenCalled();
    await submitDraft(rows[0]!.key);
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(d.post.mock.calls[0]![1].body))).toMatchObject({
      kind: 'record',
      input: { section: 'operations', values: { action: 'saved' } },
    });
    expect((await phoneRows()).map((r) => r.state)).toEqual([
      'done',
      'draft',
      'draft',
      'draft',
      'draft',
    ]);
  });
});
