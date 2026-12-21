import { beforeEach, expect, it, vi } from 'vitest';
import {
  APK_CHUNK,
  APK_LIMIT,
  APK_TYPE,
  isAndroidPackage,
} from './whatsapp-apk';
import { POST as sendMessage } from '../app/api/whatsapp/messages/route';
import { whatsappMessagePreview } from './whatsapp-message-label';
import { GET, POST } from '../app/api/whatsapp/apk/route';

const state = vi.hoisted(() => ({
  files: new Map<string, Buffer>(),
  sender: 'sender',
  canSend: true,
  open: true,
  graph: vi.fn(),
  log: vi.fn(),
}));
vi.mock(
  '@/lib/whatsapp-rich-messages',
  () => import('./whatsapp-rich-messages'),
);
vi.mock('@/lib/whatsapp-apk', () => import('./whatsapp-apk'));
vi.mock('@/lib/whatsapp-cloud', async () => ({
  ...(await import('./whatsapp-origin')),
  privateHeaders: { 'Cache-Control': 'private, no-store' },
  whatsappContext: async (permission: string) => {
    if (!state.canSend || permission !== 'automation.manage')
      throw new Error('Forbidden');
    return {
      userId: state.sender,
      organizationId: 'org',
      client: {
        rpc: async (fn: string) => ({
          data: fn === 'whatsapp_window_open' && state.open,
        }),
      },
    };
  },
  getConnection: async (_org: string, id: string) => ({
    id,
    phone_number_id: 'number',
    accessToken: 'test',
  }),
  graphRequest: async (_path: string, _key: string, init: RequestInit) => {
    state.graph(JSON.parse(String(init.body)));
    return { messages: [{ id: 'accepted' }] };
  },
}));
vi.mock('@/lib/whatsapp-meta-error', () => ({
  whatsappFailure: () => ({ status: 403, body: { message: 'Forbidden' } }),
}));
vi.mock('@business-os/database/server', () => ({
  createOwnerProvisioningDatabase: () => ({
    rpc: async (fn: string, params: unknown) => {
      state.log(fn, params);
      return { error: null };
    },
    storage: {
      from: () => ({
        async upload(path: string, data: Buffer, options: { upsert: boolean }) {
          if (options.upsert || state.files.has(path))
            return { error: 'Already exists' };
          state.files.set(path, data);
          return { error: null };
        },
        async download(path: string) {
          const data = state.files.get(path);
          return { data: data ? new Blob([new Uint8Array(data)]) : null };
        },
        async list(prefix: string) {
          const names = new Set(
            [...state.files.keys()]
              .filter((k) => k.startsWith(prefix + '/'))
              .map((k) => k.slice(prefix.length + 1).split('/')[0]),
          );
          return {
            data: [...names].map((name) => ({
              name,
              metadata: { size: state.files.get(prefix + '/' + name)?.length },
            })),
          };
        },
        async remove(paths: string[]) {
          for (const path of paths) state.files.delete(path);
        },
      }),
    },
  }),
}));

const origin = 'https://workspace.example';
const endpoint = origin + '/api/whatsapp/apk';
function archive(length = 256, entry = 'AndroidManifest.xml') {
  const bytes = Buffer.alloc(length);
  bytes.writeUInt32LE(0x04034b50, 0);
  const central = length - 22 - 46 - entry.length;
  bytes.writeUInt32LE(0x02014b50, central);
  bytes.writeUInt16LE(entry.length, central + 28);
  bytes.write(entry, central + 46);
  bytes.writeUInt32LE(0x06054b50, length - 22);
  bytes.writeUInt16LE(1, length - 14);
  bytes.writeUInt16LE(1, length - 12);
  bytes.writeUInt32LE(46 + entry.length, length - 10);
  bytes.writeUInt32LE(central, length - 6);
  return bytes;
}
async function upload(
  data: Buffer,
  fields: Record<string, string> = {},
  from = origin,
) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    connectionId: '11111111-1111-4111-8111-111111111111',
    to: '+12125550100',
    name: 'Example.apk',
    size: String(data.length),
    index: '0',
    ...fields,
  }))
    form.set(key, value);
  form.set('part', new Blob([new Uint8Array(data)]), 'part.bin');
  const req = new Request(endpoint, {
    method: 'POST',
    body: form,
    headers: { origin: from },
  });
  req.headers.set(
    'content-length',
    String((await req.clone().arrayBuffer()).byteLength),
  );
  return POST(req);
}
const download = (token: string) =>
  GET(new Request(endpoint + '?download=' + encodeURIComponent(token)));

beforeEach(() => {
  vi.stubEnv('APP_ORIGIN', origin);
  state.files.clear();
  state.graph.mockClear();
  state.log.mockClear();
  state.open = state.canSend = true;
  state.sender = 'sender';
});
it('detects APKs with generic MIME types without changing the path for ordinary documents', () => {
  expect(
    isAndroidPackage(
      new File([], 'Installer.APK', { type: 'application/octet-stream' }),
    ),
  ).toBe(true);
  expect(
    isAndroidPackage(new File([], 'guide.pdf', { type: 'application/pdf' })),
  ).toBe(false);
});
it('checks origin, permission and conversation window before storing data', async () => {
  expect((await upload(archive(), {}, 'https://other.example')).status).toBe(
    403,
  );
  state.canSend = false;
  expect((await upload(archive())).status).toBe(403);
  state.canSend = true;
  state.open = false;
  expect((await upload(archive())).status).toBe(400);
  expect(state.files.size).toBe(0);
});
it('rejects an oversized file, disguised text, an ordinary ZIP and invalid links', async () => {
  expect(
    (await upload(archive(), { size: String(APK_LIMIT + 1) })).status,
  ).toBe(400);
  expect((await upload(Buffer.from('plain text'))).status).toBe(400);
  expect((await upload(archive(256, 'notes.txt'))).status).toBe(400);
  expect((await download('../not-a-token')).status).toBe(404);
  expect(state.files.size).toBe(0);
});
it('binds chunks to the sender and contact, refuses partial downloads and streams the original bytes', async () => {
  const bytes = archive(APK_CHUNK + 13);
  const size = String(bytes.length);
  const start = await upload(bytes.subarray(0, APK_CHUNK), { size });
  expect(start.status).toBe(200);
  const { upload: token, ready } = await start.json();
  expect(ready).toBe(false);
  expect((await download(token)).status).toBe(404);
  const fields = { size, index: '1', upload: token };
  const last = bytes.subarray(APK_CHUNK);
  state.sender = 'other';
  expect((await upload(last, fields)).status).toBe(403);
  state.sender = 'sender';
  expect((await upload(last, { ...fields, to: '+12125550101' })).status).toBe(
    403,
  );
  state.open = false;
  expect((await upload(last, fields)).status).toBe(400);
  state.open = true;
  expect(await (await upload(last, fields)).json()).toEqual({
    upload: token,
    ready: true,
  });
  const result = await download(token);
  expect(result.status).toBe(200);
  expect(result.headers.get('Content-Type')).toBe(APK_TYPE);
  expect(result.headers.get('Cache-Control')).toContain('no-store');
  expect(result.headers.get('Content-Disposition')).toBe(
    'attachment; filename="Example.apk"',
  );
  expect(Buffer.from(await result.arrayBuffer()).equals(bytes)).toBe(true);
});
it('expires a completed link even before the next upload cleans up old parts', async () => {
  const { upload: token } = await (await upload(archive())).json();
  expect((await download(token)).status).toBe(200);
  const previous = [...state.files.keys()];
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 86400001);
  expect((await download(token)).status).toBe(404);
  expect((await upload(archive())).status).toBe(200);
  expect(previous.some((path) => state.files.has(path))).toBe(false);
});

async function sendCard(upload: string, changes: Record<string, unknown> = {}) {
  return sendMessage(
    new Request(origin + '/api/whatsapp/messages', {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messageType: 'apk',
        connectionId: '11111111-1111-4111-8111-111111111111',
        to: '+12125550100',
        caption: 'Install this preview',
        upload,
        ...changes,
      }),
    }),
  );
}

it('sends a single interactive Download APK button using verified upload details and keeps the URL out of visible text', async () => {
  const bytes = archive();
  const { upload: token } = await (await upload(bytes)).json();
  expect((await sendCard(token)).status).toBe(202);
  expect(state.graph).toHaveBeenCalledTimes(1);
  expect(state.graph).toHaveBeenCalledWith({
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '12125550100',
    type: 'interactive',
    interactive: {
      type: 'cta_url',
      body: { text: 'Example.apk · 1 KB\nInstall this preview' },
      footer: { text: 'Download within 24 hours' },
      action: {
        name: 'cta_url',
        parameters: {
          display_text: 'Download APK',
          url: endpoint + '?download=' + token,
        },
      },
    },
  });
  const saved = state.log.mock.calls[0]?.[1];
  expect(saved.p_type).toBe('interactive');
  expect(whatsappMessagePreview(saved.p_body)).toBe('APK · Example.apk');
  const response = await GET(
    new Request(
      state.graph.mock.calls[0]?.[0].interactive.action.parameters.url,
    ),
  );
  expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);
});
it('refuses forged URLs, wrong senders, different chats, closed windows and expired uploads before contacting WhatsApp', async () => {
  const { upload: token } = await (await upload(archive())).json();
  expect((await sendCard(token, { url: 'https://other.example' })).status).toBe(
    400,
  );
  expect((await sendCard(token, { caption: 'x'.repeat(881) })).status).toBe(
    400,
  );
  expect((await sendCard(token, { to: '+12125550101' })).status).toBe(409);
  expect(
    (
      await sendCard(token, {
        connectionId: '22222222-2222-4222-8222-222222222222',
      })
    ).status,
  ).toBe(409);
  state.sender = 'different';
  expect((await sendCard(token)).status).toBe(409);
  state.sender = 'sender';
  state.open = false;
  expect((await sendCard(token)).status).toBe(400);
  state.open = true;
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 86400001);
  expect((await sendCard(token)).status).toBe(409);
  expect(state.graph).not.toHaveBeenCalled();
  expect(state.log).not.toHaveBeenCalled();
});
it('keeps text messages and normal PDF attachments on their own paths', async () => {
  const send = (data: Record<string, unknown>) =>
    sendMessage(
      new Request(origin + '/api/whatsapp/messages', {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connectionId: '11111111-1111-4111-8111-111111111111',
          to: '+12125550100',
          ...data,
        }),
      }),
    );
  expect((await send({ messageType: 'text', body: 'Invoice' })).status).toBe(
    202,
  );
  expect(state.graph).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'text',
      text: { preview_url: false, body: 'Invoice' },
    }),
  );
  expect(
    (
      await send({
        messageType: 'media',
        mediaId: 'receipt',
        mediaType: 'document',
        filename: 'receipt.pdf',
      })
    ).status,
  ).toBe(202);
  expect(state.graph).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'document',
      document: expect.objectContaining({
        id: 'receipt',
        filename: 'receipt.pdf',
      }),
    }),
  );
});
