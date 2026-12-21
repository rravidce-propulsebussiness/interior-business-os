import { beforeEach, expect, it, vi } from 'vitest';
import { chatText, mediaRef } from './mobile-chat';
import { GET as getFile } from '../app/api/mobile/attachment/route';
import { GET as history } from '../app/api/mobile/history/route';
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  maybeSingle: vi.fn(),
  download: vi.fn(),
  upload: vi.fn(),
  remote: vi.fn(),
  bucket: vi.fn(),
  or: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  whatsappContext: async () => ({
    userId: 'user',
    organizationId: 'org',
    client: mocks,
  }),
  privateHeaders: { 'Cache-Control': 'private, no-store' },
}));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({
    storage: { from: () => mocks, getBucket: mocks.bucket },
  }),
}));
vi.mock('../app/api/whatsapp/media/route', () => ({ GET: mocks.remote }));
const line = '214dda3f-28d3-4330-beb8-286276012067';
const id = '214dda3f-28d3-4330-beb8-286276012068';
const uri = 'https://example.test/?connectionId=' + line;
const file = (scope = 'user:org') =>
  getFile(
    new Request(uri + '&messageId=' + id, {
      headers: { 'X-Workspace-Scope': scope },
    }),
  );
const body = '[[WA_MEDIA:12345:document]]\nEstimate.pdf';
beforeEach(() => {
  vi.resetAllMocks();
  for (const fn of [mocks.from, mocks.select, mocks.eq, mocks.order, mocks.or])
    fn.mockReturnThis();
  mocks.maybeSingle.mockResolvedValue({
    data: { body, message_type: 'document' },
  });
  mocks.bucket.mockResolvedValue({ data: { public: false } });
});
it('renders interactive questions, options and customer selections', () => {
  expect(
    chatText(
      '[[WA_JSON:interactive]]\n{"interactive":{"body":{"text":"Floors?"},"action":{"buttons":[{"reply":{"title":"G+1"}}]}}}',
      'interactive',
    ),
  ).toBe('Floors?\nG+1');
  expect(
    chatText(
      '[[WA_JSON:interactive]]\n{"interactive":{"list_reply":{"title":"Construction"}}}',
      'interactive',
    ),
  ).toBe('Construction');
  expect(
    chatText(
      '[[WA_JSON:interactive]]\n{"interactive":{"button_reply":{"title":"G+2"}}}',
      'interactive',
    ),
  ).toBe('G+2');
  expect(chatText('a'.repeat(4096), 'text')).toHaveLength(4096);
  expect(mediaRef('text', body)).toBeNull();
  expect(mediaRef('document', '[[WA_MEDIA:../other:document]]')).toBeNull();
});
it('requests scoped combined history and preserves its stable older cursor', async () => {
  mocks.rpc.mockResolvedValue({
    data: {
      contact: { wa_id: '15555550100', name: 'A' },
      rows: Array.from({ length: 100 }, (_, i) => ({
        id: String(i),
        body,
        type: 'document',
        direction: 'inbound',
        status: 'received',
        occurred_at: '2026-12-19T12:00:00Z',
      })),
      older: id,
    },
  });
  const response = await history(new Request(uri + '&waId=15555550100'));
  const json = await response.json();
  expect(json.rows).toHaveLength(100);
  expect(json.older).toBe(id);
  expect(json.rows[0].attachment).toBe('Estimate.pdf');
  expect(json.rows[0].webBody).toBe(body);
  expect(json.rows[0].body).not.toContain('[[WA_MEDIA:');
  expect(mocks.rpc).toHaveBeenCalledWith('whatsapp_conversation_history', {
    p_organization_id: 'org',
    p_connection_id: line,
    p_wa_id: '15555550100',
  });
  expect(
    (await history(new Request(uri + '&waId=15555550100&before=invalid')))
      .status,
  ).toBe(400);
});
it('retains rich card content for the same web UI when the phone is offline', async () => {
  const image = '[[WA_MEDIA:12345:image]]\nSite progress';
  const interactive =
    '[[WA_JSON:interactive]]\n{"interactive":{"body":{"text":"Floors?"},"action":{"buttons":[{"reply":{"title":"G+1"}}]}}}';
  mocks.rpc.mockResolvedValue({
    data: {
      contact: { wa_id: '15555550100', name: 'A' },
      rows: [
        { id: 'image', type: 'image', body: image },
        { id: 'question', type: 'interactive', body: interactive },
      ].map((row) => ({
        ...row,
        direction: 'inbound',
        status: 'received',
        occurred_at: '2026-12-20T00:00:00Z',
      })),
      older: '',
    },
  });
  const response = await history(new Request(uri + '&waId=15555550100'));
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const result = await response.json();
  expect(result.mobileScope).toBe('user:org');
  expect(result.rows.map((row: { webBody: string }) => row.webBody)).toEqual([
    image,
    interactive,
  ]);
  expect(result.rows[1].body).toBe('Floors?\nG+1');
});
it('preserves real call cards and accepts a call cursor without exposing signaling', async () => {
  const detail = {
    id,
    direction: 'USER_INITIATED',
    status: 'missed',
    duration_seconds: 0,
    started_at: '2026-12-19T12:00:00Z',
    answered_at: null,
    ended_at: '2026-12-19T12:00:30Z',
  };
  mocks.rpc.mockResolvedValue({
    data: {
      contact: { wa_id: '15555550100', name: '' },
      rows: [
        {
          id: 'call:' + id,
          direction: 'inbound',
          type: 'call',
          body: 'Missed incoming call',
          status: 'missed',
          occurred_at: detail.started_at,
          call: { ...detail, metadata: { sdp: 'private' } },
        },
      ],
      older: '',
    },
  });
  const response = await history(
    new Request(uri + '&waId=15555550100&before=call:' + id),
  );
  expect(response.status).toBe(200);
  const json = await response.json();
  expect(json.contact.name).toBe('+15555550100');
  expect(json.rows[0]).toMatchObject({
    id: 'call:' + id,
    direction: 'inbound',
    type: 'call',
    body: 'Missed incoming call',
    call: detail,
  });
  expect(json.rows[0].call).not.toHaveProperty('metadata');
  expect(json.rows[0]).not.toHaveProperty('attachment');
  expect(mocks.rpc).toHaveBeenCalledWith('whatsapp_conversation_history', {
    p_organization_id: 'org',
    p_connection_id: line,
    p_wa_id: '15555550100',
    p_before: 'call:' + id,
  });
});
it('retains message cursors and maps scoped history denials without falling back', async () => {
  mocks.rpc.mockResolvedValue({ error: { code: 'P0002' } });
  expect(
    (await history(new Request(uri + '&waId=15555550100&before=' + id))).status,
  ).toBe(404);
  expect(mocks.rpc).toHaveBeenLastCalledWith('whatsapp_conversation_history', {
    p_organization_id: 'org',
    p_connection_id: line,
    p_wa_id: '15555550100',
    p_before: id,
  });
  mocks.rpc.mockResolvedValue({ error: { code: '42501' } });
  expect((await history(new Request(uri + '&waId=15555550100'))).status).toBe(
    403,
  );
  mocks.rpc.mockResolvedValue({ data: { rows: [] } });
  expect((await history(new Request(uri + '&waId=15555550100'))).status).toBe(
    503,
  );
  expect(mocks.from).not.toHaveBeenCalled();
});
it('checks scope and message access even for archived documents', async () => {
  expect((await file('other:org')).status).toBe(403);
  mocks.maybeSingle.mockResolvedValue({ data: null });
  expect((await file()).status).toBe(404);
  expect(mocks.download).not.toHaveBeenCalled();
});
it('archives a linked PDF and serves its cloud copy independently of Meta', async () => {
  const bytes = new Blob(['test'], { type: 'application/pdf' });
  mocks.download
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: bytes });
  mocks.remote.mockResolvedValue(new Response(bytes));
  mocks.upload.mockResolvedValue({ data: { path: 'ok' } });
  expect((await file()).headers.get('X-Cloud-Copy')).toBe('yes');
  expect(mocks.upload.mock.calls[0]?.[0]).toBe('org/' + line + '/' + id);
  expect(await (await file()).text()).toBe('test');
  expect(mocks.remote).toHaveBeenCalledTimes(1);
});
it('never claims a backup if storage is public or failed', async () => {
  mocks.download.mockResolvedValue({ data: null });
  mocks.bucket.mockResolvedValue({ data: { public: true } });
  mocks.remote.mockResolvedValue(new Response('test'));
  expect((await file()).headers.get('X-Cloud-Copy')).toBe('no');
  expect(mocks.upload).not.toHaveBeenCalled();
});
