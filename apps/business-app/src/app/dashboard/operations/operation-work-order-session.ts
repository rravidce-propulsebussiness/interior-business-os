import { openOperationWorkOrderChannel } from '../phone-editor';
import { newOperationWorkOrderForm } from './operation-work-order-schema';
import {
  operationWorkOrderCommand,
  parseOperationWorkOrderForm,
  sameOperationWorkOrderChoices,
  sameOperationWorkOrderForm,
  sameOperationWorkOrderSource,
  sameOperationWorkOrderTarget,
} from './operation-work-order-model';
import {
  decodeOperationWorkOrderHistory,
  decodeOperationWorkOrderView,
  operationWorkOrderCursorSchema,
  operationWorkOrderIdentitySchema,
  operationWorkOrderKey,
  operationWorkOrderSavedSchema,
  operationWorkOrderUnavailable,
  type OperationWorkOrderHistory,
  type OperationWorkOrderIdentity,
  type OperationWorkOrderSaved,
  type OperationWorkOrderView,
} from './operation-work-order-native';
import type {
  OperationWorkOrderForm,
  OperationWorkOrderTarget,
} from './operation-work-order-types';

type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
export type OperationWorkOrderSession = {
  readonly view: OperationWorkOrderView;
  save(values: OperationWorkOrderForm): Promise<void>;
  submit(): Promise<void>;
  startCurrent(): Promise<void>;
  startFresh(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationWorkOrderHistory>;
  close(): void;
};
const notify = () => {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new Event('phone-editor-updated'));
};
function paged<T>(key: (item: T) => string) {
  let next: string | null | undefined;
  const seen = new Set<string>();
  const cursors = new Set<string>();
  return {
    before(cursor?: string) {
      if (cursor === undefined) {
        next = undefined;
        seen.clear();
        cursors.clear();
      } else if (
        !operationWorkOrderCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationWorkOrderUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationWorkOrderUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}
export function openOperationWorkOrderSaved(
  channel: Channel = openOperationWorkOrderChannel(),
) {
  const pages = paged<OperationWorkOrderSaved['items'][number]>(
    operationWorkOrderKey,
  );
  let closed = false;
  let busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationWorkOrderSaved> {
      if (closed || busy) throw Error(operationWorkOrderUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const reply = operationWorkOrderSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        if (closed) throw Error(operationWorkOrderUnavailable);
        pages.after(reply.saved, cursor);
        return structuredClone(reply.saved);
      } catch (error) {
        closed = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
export function openOperationWorkOrderHistory(
  identity: OperationWorkOrderIdentity,
  channel: Channel = openOperationWorkOrderChannel(),
) {
  const pinned = operationWorkOrderIdentitySchema.parse(
    structuredClone(identity),
  );
  const pages = paged<OperationWorkOrderHistory['items'][number]>(
    (item) => item.id,
  );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationWorkOrderHistory> {
      if (closed || busy) throw Error(operationWorkOrderUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const page = decodeOperationWorkOrderHistory(
          await channel.exchange({
            action: 'history',
            ...pinned,
            ...(cursor === undefined ? {} : { cursor }),
          }),
          pinned,
        );
        if (closed) throw Error(operationWorkOrderUnavailable);
        pages.after(page, cursor);
        return structuredClone(page);
      } catch (error) {
        closed = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
export async function openOperationWorkOrderSession(
  identity: OperationWorkOrderIdentity,
  channel: Channel = openOperationWorkOrderChannel(),
): Promise<OperationWorkOrderSession> {
  const pinned = operationWorkOrderIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationWorkOrderView(
    await channel.exchange({ action: 'read', ...pinned }),
    pinned,
  );
  const source = structuredClone(current.currentSource),
    choices = structuredClone(current.currentChoices),
    seed = structuredClone(current.currentValues);
  const history = openOperationWorkOrderHistory(pinned, channel);
  let closed = false;
  let serial: Promise<unknown> = Promise.resolve();
  const guard = () => {
    if (closed)
      throw Error(
        'This saved work order must be reopened before another action. Its original values remain retained.',
      );
  };
  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const result = serial.then(async () => {
      guard();
      return task();
    });
    serial = result.catch(() => undefined);
    return result;
  };
  const currentMatches = () =>
    source !== null &&
    sameOperationWorkOrderSource(current.currentSource, source) &&
    sameOperationWorkOrderChoices(current.currentChoices, choices) &&
    sameOperationWorkOrderForm(current.currentValues, seed);
  const writable = () => {
    guard();
    if (
      !source ||
      !currentMatches() ||
      current.status !== 'draft' ||
      current.conflict ||
      !current.canSave ||
      !sameOperationWorkOrderSource(current.source, source) ||
      !sameOperationWorkOrderChoices(current.choices, choices)
    )
      throw Error(
        'Review this work order against its complete current source before editing. The original preparation remains saved.',
      );
    return source;
  };
  const mutate = async (
    target: OperationWorkOrderTarget,
    request: Record<string, unknown>,
    valid: (next: OperationWorkOrderView) => boolean,
  ) => {
    try {
      const next = decodeOperationWorkOrderView(
        await channel.exchange({
          ...pinned,
          target: structuredClone(target),
          token: current.token,
          ...request,
        }),
        pinned,
      );
      guard();
      if (!valid(next))
        throw Error(
          'The exact work order change was not confirmed. Reopen its retained original before another change.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationWorkOrderView) =>
    sameOperationWorkOrderTarget(next.target, current.target) &&
    sameOperationWorkOrderForm(next.values, current.values) &&
    sameOperationWorkOrderSource(next.source, current.source) &&
    sameOperationWorkOrderChoices(next.choices, current.choices) &&
    next.submissionId === current.submissionId &&
    (current.status !== 'done' || next.status === 'done');
  const refresh = async (receipt: boolean) => {
    if (
      receipt &&
      (!current.submissionId ||
        !current.values ||
        !['sending', 'review'].includes(current.status))
    )
      throw Error(
        'Open an attempted original work order before checking its receipt.',
      );
    try {
      const reply = await channel.exchange({
        action: receipt ? 'checkReceipt' : 'read',
        ...pinned,
        ...(receipt ? { token: current.token } : {}),
      });
      guard();
      const next = decodeOperationWorkOrderView(reply, pinned);
      if (
        !sameOriginal(next) ||
        (receipt &&
          (reply as Record<string, unknown>).receiptRequested !== true)
      )
        throw Error(operationWorkOrderUnavailable);
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const start = async (fresh: boolean) => {
    if (
      !source ||
      !currentMatches() ||
      (fresh
        ? current.status !== 'draft' || !current.canStartFresh
        : current.status !== 'done' ||
          !current.canStartCurrent ||
          pinned.operation === 'work_order_create')
    )
      throw Error(
        'Review the current work order source before starting a new preparation.',
      );
    const values = newOperationWorkOrderForm(pinned.operation, source);
    await mutate(
      source.target,
      {
        action: fresh ? 'startFresh' : 'start',
        request: crypto.randomUUID(),
        values,
      },
      (next) =>
        next.status === 'draft' &&
        sameOperationWorkOrderForm(next.values, values) &&
        sameOperationWorkOrderSource(next.source, source) &&
        sameOperationWorkOrderChoices(next.choices, choices) &&
        sameOperationWorkOrderTarget(next.target, source.target),
    );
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
      // Clone before an earlier save resolves. A→B→A keeps the final raw A.
      const raw = parseOperationWorkOrderForm(
        pinned.operation,
        pinned.projectId,
        current.target,
        structuredClone(values),
      );
      return run(async () => {
        const selected = writable();
        if (sameOperationWorkOrderForm(current.values, raw)) return;
        await mutate(
          selected.target,
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationWorkOrderForm(next.values, raw) &&
            sameOperationWorkOrderTarget(next.target, selected.target) &&
            sameOperationWorkOrderSource(next.source, selected) &&
            sameOperationWorkOrderChoices(next.choices, choices),
        );
      });
    },
    submit: () =>
      run(async () => {
        const selected = writable(),
          values = current.values && structuredClone(current.values);
        if (
          !current.canSubmit ||
          !values ||
          !operationWorkOrderCommand(
            pinned.operation,
            pinned.projectId,
            current.target,
            values,
            selected,
            choices,
          )
        )
          throw Error(
            'Save every required work order field and review its complete current source before queueing.',
          );
        const submission = crypto.randomUUID();
        await mutate(
          selected.target,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationWorkOrderForm(next.values, values) &&
            sameOperationWorkOrderTarget(next.target, selected.target) &&
            sameOperationWorkOrderSource(next.source, selected) &&
            sameOperationWorkOrderChoices(next.choices, choices),
        );
      }),
    startCurrent: () => run(() => start(false)),
    startFresh: () => run(() => start(true)),
    read: () => run(() => refresh(false)),
    checkReceipt: () => run(() => refresh(true)),
    history: (cursor) =>
      run(async () => {
        try {
          return await history.read(cursor);
        } catch (error) {
          closed = true;
          throw error;
        }
      }),
  };
}
