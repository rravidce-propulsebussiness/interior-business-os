import { openOperationSnagChannel } from '../phone-editor';
import {
  operationSnagIdentitySchema,
  operationSnagKey,
  operationSnagSubmission,
  parseOperationSnagRaw,
  sameOperationSnagForm,
  sameOperationSnagReview,
  sameOperationSnagSource,
  sameOperationSnagTarget,
} from './operation-snag-model';
import {
  decodeOperationSnagHistory,
  decodeOperationSnagView,
  operationSnagCursorSchema,
  operationSnagIdentityFrom,
  operationSnagSavedSchema,
  operationSnagUnavailable,
  type OperationSnagHistory,
  type OperationSnagSaved,
  type OperationSnagView,
} from './operation-snag-native';
import type {
  OperationSnagForm,
  OperationSnagIdentity,
} from './operation-snag-types';

export type OperationSnagChannel = {
  exchange(request: Record<string, unknown>): Promise<unknown>;
  assertCurrent?(): void;
  confirmCurrent?(): Promise<void>;
};
export type OperationSnagSession = {
  readonly view: OperationSnagView;
  save(values: OperationSnagForm): Promise<void>;
  review(): Promise<void>;
  submit(): Promise<void>;
  startCurrent(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationSnagHistory>;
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
        !operationSnagCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationSnagUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationSnagUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}

export function openOperationSnagSaved(
  channel: OperationSnagChannel = openOperationSnagChannel(),
) {
  const paged = pages<OperationSnagSaved['items'][number]>((item) =>
    operationSnagKey(operationSnagIdentityFrom(item)),
  );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationSnagSaved> {
      if (closed || busy) throw Error(operationSnagUnavailable);
      paged.before(cursor);
      busy = true;
      try {
        channel.assertCurrent?.();
        const reply = operationSnagSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        channel.assertCurrent?.();
        if (closed) throw Error(operationSnagUnavailable);
        const saved: OperationSnagSaved = {
          items: reply.saved.items.map((item) => ({
            ...operationSnagIdentityFrom(item),
            title: item.title,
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

export function openOperationSnagHistory(
  identity: OperationSnagIdentity,
  channel: OperationSnagChannel = openOperationSnagChannel(),
) {
  const pinned = operationSnagIdentitySchema.parse(structuredClone(identity)),
    paged = pages<OperationSnagHistory['items'][number]>((item) => item.id);
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationSnagHistory> {
      if (closed || busy) throw Error(operationSnagUnavailable);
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
        if (closed) throw Error(operationSnagUnavailable);
        const history = await decodeOperationSnagHistory(reply, pinned);
        await channel.confirmCurrent?.();
        channel.assertCurrent?.();
        if (closed) throw Error(operationSnagUnavailable);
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

export async function openOperationSnagSession(
  identity: OperationSnagIdentity,
  channel: OperationSnagChannel = openOperationSnagChannel(),
): Promise<OperationSnagSession> {
  const pinned = operationSnagIdentitySchema.parse(structuredClone(identity));
  let closed = false;
  const guard = () => {
    channel.assertCurrent?.();
    if (closed)
      throw Error(
        'Reopen this retained snag before another action. Its original fields and source review remain saved.',
      );
  };
  const decode = async (reply: unknown) => {
    guard();
    const next = await decodeOperationSnagView(reply, pinned);
    await channel.confirmCurrent?.();
    guard();
    return next;
  };
  guard();
  let current = await decode(
    await channel.exchange({ action: 'read', ...pinned }),
  );
  const history = openOperationSnagHistory(pinned, channel);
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
        'Reopen the current snag source before saving more fields. The earlier raw preparation remains retained.',
      );
  };
  const mutate = async (
    request: Record<string, unknown>,
    valid: (next: OperationSnagView) => boolean,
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
          'The exact snag change was not confirmed. Reopen its retained original before continuing.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationSnagView) =>
    sameOperationSnagForm(next.values, current.values) &&
    sameOperationSnagReview(next.review, current.review) &&
    sameOperationSnagSource(next.source, current.source) &&
    sameOperationSnagTarget(next.target, current.target) &&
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
        'Open an attempted original snag before checking its exact receipt.',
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
        throw Error(operationSnagUnavailable);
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
      const raw = parseOperationSnagRaw(
        pinned.operation,
        structuredClone(values),
      );
      if (!raw)
        throw Error(
          'These raw snag fields exceed their retained preparation limits.',
        );
      // Capture every value before the serial queue: A → B → A retains final A.
      return run(async () => {
        writable();
        if (sameOperationSnagForm(current.values, raw)) return;
        const review = structuredClone(current.review);
        await mutate(
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationSnagForm(next.values, raw) &&
            sameOperationSnagReview(next.review, review),
        );
      });
    },
    review: () =>
      run(async () => {
        writable();
        if (!current.canReview || !current.values || !current.currentReview)
          throw Error(
            'Save the raw snag fields and inspect the current selected references before capturing their review.',
          );
        const values = structuredClone(current.values),
          expectedReview = structuredClone(current.currentReview);
        await mutate(
          { action: 'review', expectedReview },
          (next) =>
            next.status === 'draft' &&
            sameOperationSnagForm(next.values, values) &&
            sameOperationSnagReview(next.review, expectedReview) &&
            sameOperationSnagReview(next.currentReview, expectedReview),
        );
      }),
    submit: () =>
      run(async () => {
        writable();
        if (
          !current.canSubmit ||
          !current.values ||
          !sameOperationSnagReview(current.review, current.currentReview)
        )
          throw Error(
            'Save and explicitly review the complete snag before queueing.',
          );
        const values = structuredClone(current.values),
          review = structuredClone(current.review),
          original = operationSnagSubmission(pinned, values, review),
          submission = crypto.randomUUID();
        await mutate(
          { action: 'submit', target: original.command.target, submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationSnagForm(next.values, values) &&
            sameOperationSnagReview(next.review, review) &&
            sameOperationSnagSource(next.source, original.source) &&
            sameOperationSnagTarget(next.target, original.command.target),
        );
      }),
    startCurrent: () =>
      run(async () => {
        if (
          pinned.mode !== 'record' ||
          !['done', 'draft'].includes(current.status) ||
          !current.canStartCurrent ||
          !current.currentValues
        )
          throw Error(
            'Review the retained snag and its current record before starting another preparation.',
          );
        const values = structuredClone(current.currentValues),
          review = structuredClone(current.currentReview);
        await mutate(
          {
            action: 'start',
            request: crypto.randomUUID(),
            values,
            expectedReview: review,
          },
          (next) =>
            next.status === 'draft' &&
            sameOperationSnagForm(next.values, values) &&
            sameOperationSnagReview(next.review, review),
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
