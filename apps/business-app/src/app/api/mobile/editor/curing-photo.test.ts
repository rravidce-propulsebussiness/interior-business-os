import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { confirmCuringPhoto } from './curing-photo';
const { rpc, read } = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn() }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: async () => ({
    client: { rpc },
    authorization: { requireAuthenticatedUser: vi.fn() },
  }),
}));
vi.mock('../../../dashboard/projects/[id]/site/media/[mediaId]/route', () => ({
  GET: read,
}));
const id = (i: number) => '11111111-1111-4111-8111-11111111111' + i;
const values = { plan_id: id(2), round_at: '2026-12-24T01:00:00+05:30' };
const input = { operation: 'curing', projectId: id(1), values };
const proof = { ok: true, operation: 'curing', projectId: id(1), id: id(3) };
const row = {
  gate_id: id(3),
  recorded_by_me: true,
  plan_id: id(2),
  has_photo: true,
  photo_id: id(4),
  round_at: '2026-12-23T19:30:00Z',
};
const digest = createHash('sha256').update('original').digest('hex');
const verify = () =>
  confirmCuringPhoto(
    new Request('https://example.org'),
    id(5),
    input,
    proof,
    digest,
  );
beforeEach(() => {
  vi.resetAllMocks();
  rpc.mockResolvedValue({ data: { rounds: [row] } });
  read.mockResolvedValue(
    new Response('original', { headers: { 'Content-Type': 'image/jpeg' } }),
  );
});
it('confirms only the exact attached image across calendar boundaries', async () => {
  expect(await verify()).toBe(true);
  expect(rpc).toHaveBeenCalledWith('project_curing_read', {
    p_org: id(5),
    p_project: id(1),
    p_from: '2026-12-22',
    p_to: '2026-12-24',
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(await read.mock.calls[0]?.[1].params).toEqual({
    id: id(1),
    mediaId: id(4),
  });
});
it.each([
  { gate_id: id(6) },
  { plan_id: id(6) },
  { recorded_by_me: false },
  { photo_id: null },
  { has_photo: false },
  { round_at: '2026-12-23T19:31:00Z' },
])('rejects a mismatched record %o', async (change) => {
  rpc.mockResolvedValue({ data: { rounds: [{ ...row, ...change }] } });
  expect(await verify()).toBe(false);
  expect(read).not.toHaveBeenCalled();
});
it('rejects ambiguous or inaccessible rounds', async () => {
  rpc
    .mockResolvedValueOnce({ data: { rounds: [row, row] } })
    .mockRejectedValueOnce(Error('denied'));
  expect(await verify()).toBe(false);
  expect(await verify()).toBe(false);
  expect(read).not.toHaveBeenCalled();
});
it('retains evidence on unavailable, changed or non-image media', async () => {
  read
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(
      new Response('other', { headers: { 'content-type': 'image/png' } }),
    )
    .mockResolvedValueOnce(
      new Response('original', {
        headers: { 'content-type': 'application/pdf' },
      }),
    );
  for (let i = 0; i < 3; i++) expect(await verify()).toBe(false);
});
