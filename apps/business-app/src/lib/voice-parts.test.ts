import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/whatsapp/voice/route';
const f = vi.hoisted(() => ({
  upload: vi.fn(),
  download: vi.fn(),
  rpc: vi.fn(),
  assigned: vi.fn(),
}));
function query(maybeSingle: () => unknown) {
  const q = { select: () => q, eq: () => q, maybeSingle };
  return q;
}
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({
    from: () => query(f.assigned),
    storage: { getBucket: () => ({ data: { public: false } }), from: () => f },
  }),
}));
vi.mock('@/lib/whatsapp-cloud', () => ({
  privateHeaders: {},
  validSameOrigin: () => true,
  whatsappContext: () => ({
    organizationId: 'org',
    userId: 'user',
    access: { manager: false },
    client: { from: () => query(() => ({ data: { id: 'line' } })), rpc: f.rpc },
  }),
}));
vi.mock('@/lib/whatsapp-voice', () => ({
  maxVoiceBytes: 16000000,
  voiceFeatures: () => ({}),
  voiceType: () => 'audio/wav',
}));
vi.mock('@/lib/whatsapp-meta-error', () => ({
  whatsappFailure: (e: unknown) => {
    throw e;
  },
}));
const id = 'e9fa0271-6ddb-4d47-98f3-89ed1c456dd8';
const send = (headers: Record<string, string> = {}) =>
  POST(
    new Request('https://example.test/api/whatsapp/voice?line=' + id, {
      method: 'POST',
      headers: {
        'content-type': 'audio/wav',
        'content-length': '4',
        'X-Voice-Call': 'first',
        'X-Voice-Source': 'whatsapp',
        'X-Recording-Notice': 'quality-v1',
        'X-Workspace-Scope': 'user:org',
        'X-Voice-Part': id,
        ...headers,
      },
      body: 'data',
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  f.rpc.mockResolvedValue({ data: { record: true, autoStart: true } });
  f.assigned.mockResolvedValue({ data: { customer_wa_id: '919000000000' } });
  f.upload.mockResolvedValue({ error: { message: 'duplicate' } });
  f.download.mockResolvedValue({ data: new Blob(['data']) });
});
it('acknowledges only the exact same saved audio after a retry', async () => {
  f.upload.mockResolvedValueOnce({ error: null });
  expect((await send()).status).toBe(201);
  expect((await send()).status).toBe(201);
  const key = f.upload.mock.calls[0]![0];
  expect(f.download).toHaveBeenCalledWith(key);
  expect(f.upload.mock.calls[1]![0]).toBe(key);
  expect(f.upload.mock.calls[1]![2].upsert).toBe(false);
  f.download.mockResolvedValue({ data: new Blob(['else']) });
  expect((await send()).status).toBe(503);
  expect((await send({ 'X-Voice-Call': 'other' })).status).toBe(503);
  expect(f.upload.mock.calls[3]![0]).not.toBe(key);
});
it('checks assignment, workspace, notice, and policy again before writing', async () => {
  expect((await send({ 'X-Workspace-Scope': 'other:org' })).status).toBe(403);
  expect((await send({ 'X-Recording-Notice': '' })).status).toBe(403);
  expect((await send({ 'X-Voice-Part': '../x' })).status).toBe(400);
  f.assigned.mockResolvedValue({ data: null });
  expect((await send()).status).toBe(403);
  f.assigned.mockResolvedValue({ data: { customer_wa_id: '919000000000' } });
  f.rpc.mockResolvedValue({ data: { record: false, autoStart: false } });
  expect((await send()).status).toBe(403);
  expect(f.upload).not.toHaveBeenCalled();
  expect(f.download).not.toHaveBeenCalled();
});
