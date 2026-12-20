import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  phoneRows,
  storeBoq,
  storeBill,
  storeQuote,
  storeEstimate,
  syncEditors,
  type PhoneRow,
} from './phone-editor';

afterEach(() => vi.unstubAllGlobals());
function device() {
  let rows: PhoneRow[] = [];
  let version = 0;
  let disconnected = true;
  const bridge = {
    onmessage: vi.fn<(event: { data: string }) => void>(),
    postMessage(raw: string) {
      const input = JSON.parse(raw);
      if (input.rows) {
        expect(input.version).toBe(version++);
        rows = input.rows;
      }
      bridge.onmessage({
        data: JSON.stringify({ ok: true, id: input.id, rows, version }),
      });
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
    online: () => {
      disconnected = false;
    },
  };
}
describe('encrypted Android editor queue', () => {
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
});
