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
it('limits history to the selected company, line and contact, and returns a stable older cursor', async () => {
  mocks.maybeSingle.mockResolvedValue({
    data: { id, wa_id: '15555550100', display_name: 'A' },
  });
  mocks.limit.mockResolvedValue({
    data: Array.from({ length: 101 }, (_, i) => ({
      id: String(i),
      body,
      message_type: 'document',
    })),
  });
  const response = await history(new Request(uri + '&waId=15555550100'));
  const json = await response.json();
  expect(json.rows).toHaveLength(100);
  expect(json.older).toBe('99');
  expect(json.rows[0].attachment).toBe('Estimate.pdf');
  for (const pair of [
    ['organization_id', 'org'],
    ['connection_id', line],
    ['contact_id', id],
  ])
    expect(mocks.eq).toHaveBeenCalledWith(...pair);
  expect(
    (await history(new Request(uri + '&waId=15555550100&before=invalid')))
      .status,
  ).toBe(400);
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
