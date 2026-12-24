import { openProtectedOriginalChannel } from './phone-editor';
import {
  decodeProtectedOriginalHistoryVerified,
  decodeProtectedOriginalPage,
  decodeProtectedOriginalViewVerified,
  protectedOriginalCursorSchema,
  protectedOriginalRefKey,
  protectedOriginalRefSchema,
  protectedOriginalUnavailable,
  sameProtectedOriginal,
  type ProtectedOriginalRef,
  type ProtectedOriginalView,
} from './protected-original-model';

type Channel = {
  exchange(request: Record<string, unknown>): Promise<unknown>;
  assertCurrent?: () => void;
  confirmCurrent?: () => Promise<void>;
};

function reader(channel: Channel) {
  let closed = false;
  let serial = Promise.resolve();
  return {
    close() {
      closed = true;
    },
    check() {
      if (closed) throw Error(protectedOriginalUnavailable);
      channel.assertCurrent?.();
    },
    async send<T>(
      request: Record<string, unknown>,
      decode: (reply: unknown) => T | Promise<T>,
    ): Promise<T> {
      const exact = structuredClone(request);
      const task = serial.then(async () => {
        if (closed) throw Error(protectedOriginalUnavailable);
        try {
          const reply = await channel.exchange(exact);
          if (closed) throw Error(protectedOriginalUnavailable);
          channel.assertCurrent?.();
          const decoded = await decode(reply);
          if (closed) throw Error(protectedOriginalUnavailable);
          await channel.confirmCurrent?.();
          if (closed) throw Error(protectedOriginalUnavailable);
          channel.assertCurrent?.();
          return decoded;
        } catch (error) {
          closed = true;
          throw error;
        }
      });
      serial = task.then(
        () => {},
        () => {},
      );
      return task;
    },
  };
}
function pagination() {
  let loaded = false;
  let next: string | null = null;
  const cursors = new Set<string>();
  const keys = new Set<string>();
  return {
    request(cursor?: string) {
      if (cursor !== undefined) protectedOriginalCursorSchema.parse(cursor);
      if (
        loaded ? cursor === undefined || cursor !== next : cursor !== undefined
      )
        throw Error('Reopen this saved list before continuing its pages.');
      return cursor === undefined ? {} : { cursor };
    },
    accept(
      cursor: string | undefined,
      page: { nextCursor: string | null },
      pageKeys: string[],
    ) {
      if (
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor))) ||
        pageKeys.some((key) => keys.has(key))
      )
        throw Error(protectedOriginalUnavailable);
      loaded = true;
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
      for (const key of pageKeys) keys.add(key);
    },
  };
}

/** Listing never inspects an original or requests a receipt automatically. */
export function openProtectedOriginalSaved(
  channel: Channel = openProtectedOriginalChannel(),
) {
  const transport = reader(channel),
    pages = pagination();
  return {
    close: transport.close,
    read(cursor?: string) {
      const request = { action: 'list', ...pages.request(cursor) };
      return transport.send(request, (reply) => {
        const page = decodeProtectedOriginalPage(reply);
        pages.accept(
          cursor,
          page,
          page.items.map((item) => protectedOriginalRefKey(item.ref)),
        );
        return structuredClone(page);
      });
    },
  };
}

/** A selected original has no editing, copy, cancellation or submission method. */
export async function openProtectedOriginalSession(
  reference: ProtectedOriginalRef,
  channel: Channel = openProtectedOriginalChannel(),
) {
  const ref = protectedOriginalRefSchema.parse(structuredClone(reference));
  const transport = reader(channel),
    pages = pagination();
  let current = await transport.send({ action: 'read', ref }, (reply) =>
    decodeProtectedOriginalViewVerified(reply, ref),
  );
  let receiptBusy = false;
  const accept = async (
    reply: unknown,
    receiptRequest = false,
  ): Promise<ProtectedOriginalView> => {
    const next = await decodeProtectedOriginalViewVerified(
      reply,
      ref,
      receiptRequest,
    );
    if (!sameProtectedOriginal(current, next))
      throw Error(protectedOriginalUnavailable);
    current = next;
    return structuredClone(current);
  };
  return {
    get view() {
      transport.check();
      return structuredClone(current);
    },
    close: transport.close,
    read() {
      return transport.send({ action: 'read', ref }, (reply) => accept(reply));
    },
    history(cursor?: string) {
      return transport.send(
        { action: 'history', ref, ...pages.request(cursor) },
        async (reply) => {
          const page = await decodeProtectedOriginalHistoryVerified(reply, ref);
          pages.accept(
            cursor,
            page,
            page.items.map((item) => item.id),
          );
          return structuredClone(page);
        },
      );
    },
    async checkReceipt() {
      if (receiptBusy || !current.canCheckReceipt)
        throw Error(
          'Reopen the original before requesting an available receipt check.',
        );
      const request = { action: 'checkReceipt', ref, token: current.token };
      receiptBusy = true;
      try {
        return await transport.send(request, (reply) => accept(reply, true));
      } catch {
        throw Error(
          'The receipt check response was not confirmed. Reopen this original to inspect its status. No original command was sent again.',
        );
      } finally {
        receiptBusy = false;
      }
    },
  };
}
export type ProtectedOriginalSession = Awaited<
  ReturnType<typeof openProtectedOriginalSession>
>;
