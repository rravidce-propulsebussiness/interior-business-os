import { openOperationStockChannel } from '../phone-editor';
import {
  operationStockIdentitySchema,
  operationStockKey,
  operationStockSubmission,
  parseOperationStockRaw,
  sameOperationStockForm,
  sameOperationStockReview,
  sameOperationStockSource,
  sameOperationStockTarget,
} from './operation-stock-model';
import {
  decodeOperationStockHistory,
  decodeOperationStockView,
  operationStockCursorSchema,
  operationStockIdentityFrom,
  operationStockSavedSchema,
  operationStockUnavailable,
  type OperationStockHistory,
  type OperationStockSaved,
  type OperationStockView,
} from './operation-stock-native';
import type {
  OperationStockForm,
  OperationStockIdentity,
} from './operation-stock-types';

export type OperationStockChannel = {
  exchange(request: Record<string, unknown>): Promise<unknown>;
  assertCurrent?(): void;
  confirmCurrent?(): Promise<void>;
};
export type OperationStockSession = {
  readonly view: OperationStockView;
  save(values: OperationStockForm): Promise<void>;
  review(): Promise<void>;
  submit(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationStockHistory>;
  close(): void;
};
const notify = () => {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new Event('phone-editor-updated'));
};
function pages<T>(key: (item: T) => string) {
  let next: string | null | undefined;
  const seen = new Set<string>(),
    cursors = new Set<string>();
  return {
    before(cursor?: string) {
      if (cursor === undefined) {
        next = undefined;
        seen.clear();
        cursors.clear();
      } else if (
        !operationStockCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationStockUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationStockUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}

export function openOperationStockSaved(
  channel: OperationStockChannel = openOperationStockChannel(),
) {
  const paged = pages<OperationStockSaved['items'][number]>((item) =>
    operationStockKey(operationStockIdentityFrom(item)),
  );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationStockSaved> {
      if (closed || busy) throw Error(operationStockUnavailable);
      paged.before(cursor);
      busy = true;
      try {
        channel.assertCurrent?.();
        const reply = operationStockSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        channel.assertCurrent?.();
        if (closed) throw Error(operationStockUnavailable);
        const saved: OperationStockSaved = {
          items: reply.saved.items.map((item) => ({
            ...operationStockIdentityFrom(item),
            title: item.title,
            usage: structuredClone(item.usage),
          })),
          nextCursor: reply.saved.nextCursor,
        };
        paged.after(saved, cursor);
        return structuredClone(saved);
      } catch (error) {
        closed = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}

export function openOperationStockHistory(
  identity: OperationStockIdentity,
  channel: OperationStockChannel = openOperationStockChannel(),
) {
  const pinned = operationStockIdentitySchema.parse(structuredClone(identity)),
    paged = pages<OperationStockHistory['items'][number]>((item) => item.id);
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationStockHistory> {
      if (closed || busy) throw Error(operationStockUnavailable);
      paged.before(cursor);
      busy = true;
      try {
        channel.assertCurrent?.();
        const reply = await channel.exchange({
          action: 'history',
          ...pinned,
          ...(cursor === undefined ? {} : { cursor }),
        });
        channel.assertCurrent?.();
        if (closed) throw Error(operationStockUnavailable);
        const history = await decodeOperationStockHistory(reply, pinned);
        await channel.confirmCurrent?.();
        channel.assertCurrent?.();
        if (closed) throw Error(operationStockUnavailable);
        paged.after(history, cursor);
        return structuredClone(history);
      } catch (error) {
        closed = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}

export async function openOperationStockSession(
  identity: OperationStockIdentity,
  channel: OperationStockChannel = openOperationStockChannel(),
): Promise<OperationStockSession> {
  const pinned = operationStockIdentitySchema.parse(structuredClone(identity));
  let closed = false;
  const guard = () => {
    channel.assertCurrent?.();
    if (closed)
      throw Error(
        'Reopen this retained stock before another action. Its original fields and source review remain saved.',
      );
  };
  const decode = async (reply: unknown) => {
    guard();
    const next = await decodeOperationStockView(reply, pinned);
    await channel.confirmCurrent?.();
    guard();
    return next;
  };
  guard();
  let current = await decode(
    await channel.exchange({ action: 'read', ...pinned }),
  );
  const history = openOperationStockHistory(pinned, channel);
  let serial: Promise<unknown> = Promise.resolve();
  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const result = serial.then(async () => {
      guard();
      return task();
    });
    serial = result.catch(() => undefined);
    return result;
  };
  const writable = () => {
    guard();
    if (current.status !== 'draft' || !current.canSave)
      throw Error(
        'Reopen the current stock source before saving more fields. The earlier raw preparation remains retained.',
      );
  };
  const mutate = async (
    request: Record<string, unknown>,
    valid: (next: OperationStockView) => boolean,
  ) => {
    try {
      guard();
      const next = await decode(
        await channel.exchange({
          ...pinned,
          token: current.token,
          ...request,
        }),
      );
      if (!valid(next))
        throw Error(
          'The exact stock change was not confirmed. Reopen its retained original before continuing.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationStockView) =>
    sameOperationStockForm(next.values, current.values) &&
    sameOperationStockReview(next.review, current.review) &&
    sameOperationStockSource(next.source, current.source) &&
    sameOperationStockTarget(next.target, current.target) &&
    next.submissionId === current.submissionId &&
    (current.status !== 'done' || next.status === 'done');
  const refresh = async (receipt: boolean) => {
    if (
      receipt &&
      (!current.submissionId ||
        !current.source ||
        !['sending', 'review'].includes(current.status))
    )
      throw Error(
        'Open an attempted original stock before checking its exact receipt.',
      );
    try {
      guard();
      const reply = await channel.exchange({
          action: receipt ? 'checkReceipt' : 'read',
          ...pinned,
          ...(receipt ? { token: current.token } : {}),
        }),
        next = await decode(reply);
      if (
        !sameOriginal(next) ||
        (receipt &&
          (reply as Record<string, unknown>).receiptRequested !== true)
      )
        throw Error(operationStockUnavailable);
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  notify();
  return {
    get view() {
      guard();
      return structuredClone(current);
    },
    close() {
      closed = true;
      history.close();
    },
    save(values) {
      guard();
      const raw = parseOperationStockRaw(
        pinned.operation,
        structuredClone(values),
      );
      if (!raw)
        throw Error(
          'These raw stock fields exceed their retained preparation limits.',
        );
      // Capture every value before the serial queue: A → B → A retains final A.
      return run(async () => {
        writable();
        if (sameOperationStockForm(current.values, raw)) return;
        const review = structuredClone(current.review);
        await mutate(
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationStockForm(next.values, raw) &&
            sameOperationStockReview(next.review, review),
        );
      });
    },
    review: () =>
      run(async () => {
        writable();
        if (!current.canReview || !current.values || !current.currentReview)
          throw Error(
            'Save the raw stock fields and inspect the current selected references before capturing their review.',
          );
        const values = structuredClone(current.values),
          expectedReview = structuredClone(current.currentReview);
        await mutate(
          { action: 'review', expectedReview },
          (next) =>
            next.status === 'draft' &&
            sameOperationStockForm(next.values, values) &&
            sameOperationStockReview(next.review, expectedReview) &&
            sameOperationStockReview(next.currentReview, expectedReview),
        );
      }),
    submit: () =>
      run(async () => {
        writable();
        if (
          !current.canSubmit ||
          !current.values ||
          !sameOperationStockReview(current.review, current.currentReview)
        )
          throw Error(
            'Save and explicitly review the complete stock before queueing.',
          );
        const values = structuredClone(current.values),
          review = structuredClone(current.review),
          original = operationStockSubmission(pinned, values, review),
          submission = crypto.randomUUID();
        await mutate(
          { action: 'submit', target: original.command.target, submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationStockForm(next.values, values) &&
            sameOperationStockReview(next.review, review) &&
            sameOperationStockSource(next.source, original.source) &&
            sameOperationStockTarget(next.target, original.command.target),
        );
      }),
    read: () => run(() => refresh(false)),
    checkReceipt: () => run(() => refresh(true)),
    history: (cursor) =>
      run(async () => {
        try {
          guard();
          const page = await history.read(cursor);
          guard();
          return page;
        } catch (error) {
          closed = true;
          throw error;
        }
      }),
  };
}
