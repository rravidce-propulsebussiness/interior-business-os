import { openOperationInspectionChannel } from '../phone-editor';
import {
  operationInspectionIdentitySchema,
  operationInspectionKey,
  operationInspectionSubmission,
  parseOperationInspectionRaw,
  sameOperationInspectionForm,
  sameOperationInspectionReview,
  sameOperationInspectionSource,
  sameOperationInspectionTarget,
} from './operation-inspection-model';
import {
  decodeOperationInspectionHistory,
  decodeOperationInspectionView,
  operationInspectionCursorSchema,
  operationInspectionIdentityFrom,
  operationInspectionSavedSchema,
  operationInspectionUnavailable,
  type OperationInspectionHistory,
  type OperationInspectionSaved,
  type OperationInspectionView,
} from './operation-inspection-native';
import type {
  OperationInspectionForm,
  OperationInspectionIdentity,
} from './operation-inspection-types';

export type OperationInspectionChannel = {
  exchange(request: Record<string, unknown>): Promise<unknown>;
  assertCurrent?(): void;
  confirmCurrent?(): Promise<void>;
};
export type OperationInspectionSession = {
  readonly view: OperationInspectionView;
  save(values: OperationInspectionForm): Promise<void>;
  review(): Promise<void>;
  submit(): Promise<void>;
  startCurrent(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationInspectionHistory>;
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
        !operationInspectionCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationInspectionUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationInspectionUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}

export function openOperationInspectionSaved(
  channel: OperationInspectionChannel = openOperationInspectionChannel(),
) {
  const paged = pages<OperationInspectionSaved['items'][number]>((item) =>
    operationInspectionKey(operationInspectionIdentityFrom(item)),
  );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationInspectionSaved> {
      if (closed || busy) throw Error(operationInspectionUnavailable);
      paged.before(cursor);
      busy = true;
      try {
        channel.assertCurrent?.();
        const reply = operationInspectionSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        channel.assertCurrent?.();
        if (closed) throw Error(operationInspectionUnavailable);
        const saved: OperationInspectionSaved = {
          items: reply.saved.items.map((item) => ({
            ...operationInspectionIdentityFrom(item),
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

export function openOperationInspectionHistory(
  identity: OperationInspectionIdentity,
  channel: OperationInspectionChannel = openOperationInspectionChannel(),
) {
  const pinned = operationInspectionIdentitySchema.parse(
      structuredClone(identity),
    ),
    paged = pages<OperationInspectionHistory['items'][number]>(
      (item) => item.id,
    );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationInspectionHistory> {
      if (closed || busy) throw Error(operationInspectionUnavailable);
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
        if (closed) throw Error(operationInspectionUnavailable);
        const history = await decodeOperationInspectionHistory(reply, pinned);
        await channel.confirmCurrent?.();
        channel.assertCurrent?.();
        if (closed) throw Error(operationInspectionUnavailable);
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

export async function openOperationInspectionSession(
  identity: OperationInspectionIdentity,
  channel: OperationInspectionChannel = openOperationInspectionChannel(),
): Promise<OperationInspectionSession> {
  const pinned = operationInspectionIdentitySchema.parse(
    structuredClone(identity),
  );
  let closed = false;
  const guard = () => {
    channel.assertCurrent?.();
    if (closed)
      throw Error(
        'Reopen this retained inspection before another action. Its original fields and source review remain saved.',
      );
  };
  const decode = async (reply: unknown) => {
    guard();
    const next = await decodeOperationInspectionView(reply, pinned);
    await channel.confirmCurrent?.();
    guard();
    return next;
  };
  guard();
  let current = await decode(
    await channel.exchange({ action: 'read', ...pinned }),
  );
  const history = openOperationInspectionHistory(pinned, channel);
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
        'Reopen the current inspection source before saving more fields. The earlier raw preparation remains retained.',
      );
  };
  const mutate = async (
    request: Record<string, unknown>,
    valid: (next: OperationInspectionView) => boolean,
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
          'The exact inspection change was not confirmed. Reopen its retained original before continuing.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationInspectionView) =>
    sameOperationInspectionForm(next.values, current.values) &&
    sameOperationInspectionReview(next.review, current.review) &&
    sameOperationInspectionSource(next.source, current.source) &&
    sameOperationInspectionTarget(next.target, current.target) &&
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
        'Open an attempted original inspection before checking its exact receipt.',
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
        throw Error(operationInspectionUnavailable);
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
      const raw = parseOperationInspectionRaw(
        pinned.operation,
        structuredClone(values),
      );
      if (!raw)
        throw Error(
          'These raw inspection fields exceed their retained preparation limits.',
        );
      // Capture every value before the serial queue: A → B → A retains final A.
      return run(async () => {
        writable();
        if (sameOperationInspectionForm(current.values, raw)) return;
        const review = structuredClone(current.review);
        await mutate(
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationInspectionForm(next.values, raw) &&
            sameOperationInspectionReview(next.review, review),
        );
      });
    },
    review: () =>
      run(async () => {
        writable();
        if (!current.canReview || !current.values || !current.currentReview)
          throw Error(
            'Save the raw inspection fields and inspect the current selected references before capturing their review.',
          );
        const values = structuredClone(current.values),
          expectedReview = structuredClone(current.currentReview);
        await mutate(
          { action: 'review', expectedReview },
          (next) =>
            next.status === 'draft' &&
            sameOperationInspectionForm(next.values, values) &&
            sameOperationInspectionReview(next.review, expectedReview) &&
            sameOperationInspectionReview(next.currentReview, expectedReview),
        );
      }),
    submit: () =>
      run(async () => {
        writable();
        if (
          !current.canSubmit ||
          !current.values ||
          !sameOperationInspectionReview(current.review, current.currentReview)
        )
          throw Error(
            'Save and explicitly review the complete inspection before queueing.',
          );
        const values = structuredClone(current.values),
          review = structuredClone(current.review),
          original = operationInspectionSubmission(pinned, values, review),
          submission = crypto.randomUUID();
        await mutate(
          { action: 'submit', target: original.command.target, submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationInspectionForm(next.values, values) &&
            sameOperationInspectionReview(next.review, review) &&
            sameOperationInspectionSource(next.source, original.source) &&
            sameOperationInspectionTarget(next.target, original.command.target),
        );
      }),
    startCurrent: () =>
      run(async () => {
        if (
          pinned.mode !== 'record' ||
          current.status !== 'done' ||
          !current.canStartCurrent ||
          !current.currentValues ||
          !current.currentReview
        )
          throw Error(
            'Review the acknowledged inspection and its current editable source before starting another preparation.',
          );
        const values = structuredClone(current.currentValues),
          review = structuredClone(current.currentReview),
          original = operationInspectionSubmission(pinned, values, review);
        await mutate(
          {
            action: 'start',
            target: original.command.target,
            request: crypto.randomUUID(),
            values,
          },
          (next) =>
            next.status === 'draft' &&
            sameOperationInspectionForm(next.values, values) &&
            sameOperationInspectionReview(next.review, review),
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
