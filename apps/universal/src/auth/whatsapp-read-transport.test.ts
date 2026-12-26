import { describe, expect, it, vi } from 'vitest';
import type { AuthConfiguration } from './config';
import type { UniversalFetch } from './scoped-api';
import { SessionEpoch } from './session-epoch';
import { WhatsAppReadTransport } from './whatsapp-read-transport';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const connectionId = '33333333-3333-4333-8333-333333333333';
const requestId = '44444444-4444-4444-8444-444444444444';
const contactId = '55555555-5555-4555-8555-555555555555';
const waId = '919800000000';
const configuration: AuthConfiguration = {
  enabled: true,
  config: {
    environment: 'staging',
    apiOrigin: 'https://staging.example.invalid',
    supabaseUrl: 'https://testproject.supabase.co',
    projectRef: 'testproject',
    publishableKey: 'sb_publishable_fixture',
    googleWebClientId: null,
    googleIosClientId: null,
  },
};
const base = {
  version: 1,
  requestId,
  scope: { userId, organizationId },
  connectionId,
  complete: false,
  deletionsAuthoritative: false,
};
const contact = {
  id: contactId,
  wa_id: waId,
  name: 'Synthetic contact',
  opted_out: false,
  last_message_at: '2026-12-25T11:59:00Z',
};
const preview = {
  ...contact,
  unread: true,
  last_message: 'Fixture preview',
  last_direction: 'inbound',
  last_status: 'received',
  last_type: 'text',
};
const inbox = {
  ...base,
  action: 'inbox',
  page: 1,
  rows: [preview],
  hasMore: true,
};
const thread = {
  ...base,
  action: 'thread',
  contact,
  rows: [],
};
const readInbox = { action: 'inbox', requestId, page: 1 } as const;
const readThread = { action: 'thread', requestId, contactId, waId } as const;

function fixture() {
  const scope = new SessionEpoch();
  scope.set(userId, organizationId);
  const getAccessToken = vi.fn(async () => 'unsigned.fixture.signature');
  const fetcher = vi.fn<UniversalFetch>(async () => Response.json(inbox));
  const listeners = new Set<() => void>();
  let foreground = true;
  const transport = new WhatsAppReadTransport(
    configuration,
    { scope, getAccessToken },
    connectionId,
    {
      isForeground: () => foreground,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    fetcher,
  );
  const retire = () => {
    foreground = false;
    for (const listener of listeners) listener();
    foreground = true;
  };
  return { scope, getAccessToken, fetcher, transport, retire, listeners };
}

describe('transient reviewed WhatsApp conversations', () => {
  it('reads only an explicit page using the bearer boundary', async () => {
    const f = fixture();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(await f.transport.read(readInbox)).toEqual({
      kind: 'observed',
      response: inbox,
    });
    const [url, init] = f.fetcher.mock.calls[0]!;
    expect(new URL(url).pathname).toBe('/api/universal/whatsapp/read');
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      organizationId,
      connectionId,
      requestId,
      action: 'inbox',
      page: '1',
    });
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    expect(f.listeners.size).toBe(0);
  });

  it('binds an exact thread to both contact identifiers', async () => {
    const f = fixture();
    f.fetcher.mockResolvedValueOnce(Response.json(thread));
    expect(await f.transport.read(readThread)).toEqual({
      kind: 'observed',
      response: thread,
    });
    f.fetcher.mockResolvedValueOnce(
      Response.json({ ...thread, contact: { ...contact, wa_id: '123456' } }),
    );
    expect(await f.transport.read(readThread)).toEqual({ kind: 'unknown' });
  });

  it.each([
    { ...inbox, page: 2 },
    { ...inbox, connectionId: contactId },
    { ...inbox, scope: { userId: contactId, organizationId } },
    { ...inbox, complete: true },
    { ...inbox, rows: [preview, preview] },
    { ...inbox, rows: [{ ...preview, providerToken: 'not a field' }] },
    thread,
  ])('rejects an invalid or mismatched response %#', async (body) => {
    const f = fixture();
    f.fetcher.mockResolvedValueOnce(Response.json(body));
    expect(await f.transport.read(readInbox)).toEqual({ kind: 'unknown' });
  });

  it.each(['account', 'lifecycle', 'screen'] as const)(
    'retires a pending conversation after a %s change',
    async (reason) => {
      const f = fixture();
      let resolve!: (response: Response) => void;
      f.fetcher.mockReturnValueOnce(
        new Promise<Response>((done) => {
          resolve = done;
        }),
      );
      const screen = new AbortController();
      const pending = f.transport.read(readInbox, screen.signal);
      await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalledTimes(1));
      if (reason === 'account') f.scope.set(contactId, organizationId);
      if (reason === 'lifecycle') f.retire();
      if (reason === 'screen') screen.abort();
      resolve(Response.json(inbox));
      expect(await pending).toEqual({ kind: 'unknown' });
      expect(f.listeners.size).toBe(0);
    },
  );

  it('never requests an invalid page or a retired screen', async () => {
    const f = fixture();
    const screen = new AbortController();
    screen.abort();
    expect(await f.transport.read(readInbox, screen.signal)).toEqual({
      kind: 'unknown',
    });
    expect(await f.transport.read({ ...readInbox, page: 0 })).toEqual({
      kind: 'unknown',
    });
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
});
