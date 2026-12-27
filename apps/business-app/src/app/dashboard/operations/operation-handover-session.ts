import type { OperationHandoverRawForm } from './operation-handover-model';
import { openOperationHandoverChannel } from '../phone-editor';
import { newOperationHandoverForm } from './operation-handover-schema';
import {
  operationHandoverCommand,
  parseOperationHandoverForm,
  sameOperationHandoverTemplates,
  sameOperationHandoverForm,
  sameOperationHandoverSource,
  sameOperationHandoverTarget,
} from './operation-handover-model';
import {
  decodeOperationHandoverHistory,
  decodeOperationHandoverView,
  operationHandoverCursorSchema,
  operationHandoverIdentitySchema,
  operationHandoverKey,
  operationHandoverSavedSchema,
  operationHandoverUnavailable,
  type OperationHandoverHistory,
  type OperationHandoverIdentity,
  type OperationHandoverSaved,
  type OperationHandoverView,
} from './operation-handover-native';
import type { OperationHandoverTarget } from './operation-handover-types';

type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
export type OperationHandoverSession = {
  readonly view: OperationHandoverView;
  save(values: OperationHandoverRawForm): Promise<void>;
  submit(): Promise<void>;
  startCurrent(): Promise<void>;
  startFresh(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationHandoverHistory>;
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
        !operationHandoverCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationHandoverUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationHandoverUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}
export function openOperationHandoverSaved(
  channel: Channel = openOperationHandoverChannel(),
) {
  const pages =
    paged<OperationHandoverSaved['items'][number]>(operationHandoverKey);
  let closed = false;
  let busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationHandoverSaved> {
      if (closed || busy) throw Error(operationHandoverUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const reply = operationHandoverSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        if (closed) throw Error(operationHandoverUnavailable);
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
export function openOperationHandoverHistory(
  identity: OperationHandoverIdentity,
  channel: Channel = openOperationHandoverChannel(),
) {
  const pinned = operationHandoverIdentitySchema.parse(
    structuredClone(identity),
  );
  const pages = paged<OperationHandoverHistory['items'][number]>(
    (item) => item.id,
  );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationHandoverHistory> {
      if (closed || busy) throw Error(operationHandoverUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const page = decodeOperationHandoverHistory(
          await channel.exchange({
            action: 'history',
            ...pinned,
            ...(cursor === undefined ? {} : { cursor }),
          }),
          pinned,
        );
        if (closed) throw Error(operationHandoverUnavailable);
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
export async function openOperationHandoverSession(
  identity: OperationHandoverIdentity,
  channel: Channel = openOperationHandoverChannel(),
): Promise<OperationHandoverSession> {
  const pinned = operationHandoverIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationHandoverView(
    await channel.exchange({ action: 'read', ...pinned }),
    pinned,
  );
  const source = structuredClone(current.currentSource),
    templates = structuredClone(current.currentTemplates),
    seed = structuredClone(current.currentValues);
  const history = openOperationHandoverHistory(pinned, channel);
  let closed = false;
  let serial: Promise<unknown> = Promise.resolve();
  const guard = () => {
    if (closed)
      throw Error(
        'This saved handover must be reopened before another action. Its original values remain retained.',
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
    sameOperationHandoverSource(current.currentSource, source) &&
    sameOperationHandoverTemplates(current.currentTemplates, templates) &&
    sameOperationHandoverForm(current.currentValues, seed);
  const writable = () => {
    guard();
    if (
      !source ||
      !currentMatches() ||
      current.status !== 'draft' ||
      current.conflict ||
      !current.canSave ||
      !sameOperationHandoverSource(current.source, source) ||
      !sameOperationHandoverTemplates(current.templates, templates)
    )
      throw Error(
        'Review this handover against its complete current source before editing. The original preparation remains saved.',
      );
    return source;
  };
  const mutate = async (
    target: OperationHandoverTarget,
    request: Record<string, unknown>,
    valid: (next: OperationHandoverView) => boolean,
  ) => {
    try {
      const next = decodeOperationHandoverView(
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
          'The exact handover change was not confirmed. Reopen its retained original before another change.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationHandoverView) =>
    sameOperationHandoverTarget(next.target, current.target) &&
    sameOperationHandoverForm(next.values, current.values) &&
    sameOperationHandoverSource(next.source, current.source) &&
    sameOperationHandoverTemplates(next.templates, current.templates) &&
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
        'Open an attempted original handover before checking its receipt.',
      );
    try {
      const reply = await channel.exchange({
        action: receipt ? 'checkReceipt' : 'read',
        ...pinned,
        ...(receipt ? { token: current.token } : {}),
      });
      guard();
      const next = decodeOperationHandoverView(reply, pinned);
      if (
        !sameOriginal(next) ||
        (receipt &&
          (reply as Record<string, unknown>).receiptRequested !== true)
      )
        throw Error(operationHandoverUnavailable);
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
          pinned.operation === 'handover_create')
    )
      throw Error(
        'Review the current handover source before starting a new preparation.',
      );
    const values = newOperationHandoverForm(pinned.operation, source);
    await mutate(
      source.target,
      {
        action: fresh ? 'startFresh' : 'start',
        request: crypto.randomUUID(),
        values,
      },
      (next) =>
        next.status === 'draft' &&
        sameOperationHandoverForm(next.values, values) &&
        sameOperationHandoverSource(next.source, source) &&
        sameOperationHandoverTemplates(next.templates, templates) &&
        sameOperationHandoverTarget(next.target, source.target),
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
      const raw = parseOperationHandoverForm(
        pinned.operation,
        pinned.projectId,
        current.target,
        structuredClone(values),
      );
      return run(async () => {
        const selected = writable();
        if (sameOperationHandoverForm(current.values, raw)) return;
        await mutate(
          selected.target,
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationHandoverForm(next.values, raw) &&
            sameOperationHandoverTarget(next.target, selected.target) &&
            sameOperationHandoverSource(next.source, selected) &&
            sameOperationHandoverTemplates(next.templates, templates),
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
          !operationHandoverCommand(
            pinned.operation,
            pinned.projectId,
            current.target,
            values,
            selected,
            templates,
          )
        )
          throw Error(
            'Save every required handover field and review the frozen checklist and date rules before queueing.',
          );
        const submission = crypto.randomUUID();
        await mutate(
          selected.target,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationHandoverForm(next.values, values) &&
            sameOperationHandoverTarget(next.target, selected.target) &&
            sameOperationHandoverSource(next.source, selected) &&
            sameOperationHandoverTemplates(next.templates, templates),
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
