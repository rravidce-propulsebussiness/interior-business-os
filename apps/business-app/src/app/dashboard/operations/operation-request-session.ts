import { openOperationRequestChannel } from '../phone-editor';
import { newOperationRequestForm } from './operation-request-schema';
import {
  operationRequestCommand,
  parseOperationRequestForm,
  sameOperationRequestChoices,
  sameOperationRequestForm,
  sameOperationRequestSource,
  sameOperationRequestTarget,
} from './operation-request-model';
import {
  decodeOperationRequestHistory,
  decodeOperationRequestView,
  operationRequestCursorSchema,
  operationRequestIdentitySchema,
  operationRequestKey,
  operationRequestSavedSchema,
  operationRequestUnavailable,
  type OperationRequestHistory,
  type OperationRequestIdentity,
  type OperationRequestSaved,
  type OperationRequestView,
} from './operation-request-native';
import type {
  OperationRequestForm,
  OperationRequestTarget,
} from './operation-request-types';

type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
export type OperationRequestSession = {
  readonly view: OperationRequestView;
  save(values: OperationRequestForm): Promise<void>;
  submit(): Promise<void>;
  startCurrent(): Promise<void>;
  startFresh(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationRequestHistory>;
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
        !operationRequestCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationRequestUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationRequestUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}
export function openOperationRequestSaved(
  channel: Channel = openOperationRequestChannel(),
) {
  const pages =
    paged<OperationRequestSaved['items'][number]>(operationRequestKey);
  let closed = false;
  let busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationRequestSaved> {
      if (closed || busy) throw Error(operationRequestUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const reply = operationRequestSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        if (closed) throw Error(operationRequestUnavailable);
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
export function openOperationRequestHistory(
  identity: OperationRequestIdentity,
  channel: Channel = openOperationRequestChannel(),
) {
  const pinned = operationRequestIdentitySchema.parse(
    structuredClone(identity),
  );
  const pages = paged<OperationRequestHistory['items'][number]>(
    (item) => item.id,
  );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationRequestHistory> {
      if (closed || busy) throw Error(operationRequestUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const page = decodeOperationRequestHistory(
          await channel.exchange({
            action: 'history',
            ...pinned,
            ...(cursor === undefined ? {} : { cursor }),
          }),
          pinned,
        );
        if (closed) throw Error(operationRequestUnavailable);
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
export async function openOperationRequestSession(
  identity: OperationRequestIdentity,
  channel: Channel = openOperationRequestChannel(),
): Promise<OperationRequestSession> {
  const pinned = operationRequestIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationRequestView(
    await channel.exchange({ action: 'read', ...pinned }),
    pinned,
  );
  const source = structuredClone(current.currentSource),
    choices = structuredClone(current.currentChoices),
    seed = structuredClone(current.currentValues);
  const history = openOperationRequestHistory(pinned, channel);
  let closed = false;
  let serial: Promise<unknown> = Promise.resolve();
  const guard = () => {
    if (closed)
      throw Error(
        'This saved request must be reopened before another action. Its original values remain retained.',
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
    sameOperationRequestSource(current.currentSource, source) &&
    sameOperationRequestChoices(current.currentChoices, choices) &&
    sameOperationRequestForm(current.currentValues, seed);
  const writable = () => {
    guard();
    if (
      !source ||
      !currentMatches() ||
      current.status !== 'draft' ||
      current.conflict ||
      !current.canSave ||
      !sameOperationRequestSource(current.source, source) ||
      !sameOperationRequestChoices(current.choices, choices)
    )
      throw Error(
        'Review this request against its complete current source before editing. The original preparation remains saved.',
      );
    return source;
  };
  const mutate = async (
    target: OperationRequestTarget,
    request: Record<string, unknown>,
    valid: (next: OperationRequestView) => boolean,
  ) => {
    try {
      const next = decodeOperationRequestView(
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
          'The exact request change was not confirmed. Reopen its retained original before another change.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationRequestView) =>
    sameOperationRequestTarget(next.target, current.target) &&
    sameOperationRequestForm(next.values, current.values) &&
    sameOperationRequestSource(next.source, current.source) &&
    sameOperationRequestChoices(next.choices, current.choices) &&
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
        'Open an attempted original request before checking its receipt.',
      );
    try {
      const reply = await channel.exchange({
        action: receipt ? 'checkReceipt' : 'read',
        ...pinned,
        ...(receipt ? { token: current.token } : {}),
      });
      guard();
      const next = decodeOperationRequestView(reply, pinned);
      if (
        !sameOriginal(next) ||
        (receipt &&
          (reply as Record<string, unknown>).receiptRequested !== true)
      )
        throw Error(operationRequestUnavailable);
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
          pinned.operation === 'request_create')
    )
      throw Error(
        'Review the current request source before starting a new preparation.',
      );
    const values = newOperationRequestForm(pinned.operation, source);
    await mutate(
      source.target,
      {
        action: fresh ? 'startFresh' : 'start',
        request: crypto.randomUUID(),
        values,
      },
      (next) =>
        next.status === 'draft' &&
        sameOperationRequestForm(next.values, values) &&
        sameOperationRequestSource(next.source, source) &&
        sameOperationRequestChoices(next.choices, choices) &&
        sameOperationRequestTarget(next.target, source.target),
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
      const raw = parseOperationRequestForm(
        pinned.operation,
        pinned.projectId,
        current.target,
        structuredClone(values),
      );
      return run(async () => {
        const selected = writable();
        if (sameOperationRequestForm(current.values, raw)) return;
        await mutate(
          selected.target,
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationRequestForm(next.values, raw) &&
            sameOperationRequestTarget(next.target, selected.target) &&
            sameOperationRequestSource(next.source, selected) &&
            sameOperationRequestChoices(next.choices, choices),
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
          !operationRequestCommand(
            pinned.operation,
            pinned.projectId,
            current.target,
            values,
            selected,
            choices,
          )
        )
          throw Error(
            'Save every required request field and review the complete current item totals before queueing.',
          );
        const submission = crypto.randomUUID();
        await mutate(
          selected.target,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationRequestForm(next.values, values) &&
            sameOperationRequestTarget(next.target, selected.target) &&
            sameOperationRequestSource(next.source, selected) &&
            sameOperationRequestChoices(next.choices, choices),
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
