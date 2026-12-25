import type { OperationStructureRawForm } from './operation-structure-model';
import { openOperationStructureChannel } from '../phone-editor';
import { newOperationStructureForm } from './operation-structure-form';
import {
  operationStructureCommand,
  parseOperationStructureRaw,
  sameOperationStructureChoices,
  sameOperationStructureForm,
  sameOperationStructureSource,
  sameOperationStructureOriginalSource,
  operationStructureOriginalSource,
  sameOperationStructureTarget,
} from './operation-structure-model';
import {
  decodeOperationStructureHistory,
  decodeOperationStructureView,
  operationStructureCursorSchema,
  operationStructureIdentitySchema,
  operationStructureKey,
  operationStructureSavedSchema,
  operationStructureUnavailable,
  type OperationStructureHistory,
  type OperationStructureIdentity,
  type OperationStructureSaved,
  type OperationStructureView,
} from './operation-structure-native';
import type { OperationStructureTarget } from './operation-structure-types';

type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
export type OperationStructureSession = {
  readonly view: OperationStructureView;
  save(values: OperationStructureRawForm): Promise<void>;
  submit(): Promise<void>;
  startCurrent(): Promise<void>;
  startFresh(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationStructureHistory>;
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
        !operationStructureCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationStructureUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationStructureUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}
export function openOperationStructureSaved(
  channel: Channel = openOperationStructureChannel(),
) {
  const pages = paged<OperationStructureSaved['items'][number]>(
    operationStructureKey,
  );
  let closed = false;
  let busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationStructureSaved> {
      if (closed || busy) throw Error(operationStructureUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const reply = operationStructureSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        if (closed) throw Error(operationStructureUnavailable);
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
export function openOperationStructureHistory(
  identity: OperationStructureIdentity,
  channel: Channel = openOperationStructureChannel(),
) {
  const pinned = operationStructureIdentitySchema.parse(
    structuredClone(identity),
  );
  const pages = paged<OperationStructureHistory['items'][number]>(
    (item) => item.id,
  );
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationStructureHistory> {
      if (closed || busy) throw Error(operationStructureUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const page = decodeOperationStructureHistory(
          await channel.exchange({
            action: 'history',
            ...pinned,
            ...(cursor === undefined ? {} : { cursor }),
          }),
          pinned,
        );
        if (closed) throw Error(operationStructureUnavailable);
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
export async function openOperationStructureSession(
  identity: OperationStructureIdentity,
  channel: Channel = openOperationStructureChannel(),
): Promise<OperationStructureSession> {
  const pinned = operationStructureIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationStructureView(
    await channel.exchange({ action: 'read', ...pinned }),
    pinned,
  );
  const source = structuredClone(current.currentSource),
    choices = structuredClone(current.currentChoices),
    seed = structuredClone(current.currentValues);
  const history = openOperationStructureHistory(pinned, channel);
  let closed = false;
  let serial: Promise<unknown> = Promise.resolve();
  const guard = () => {
    if (closed)
      throw Error(
        'This saved structure change must be reopened before another action. Its original values remain retained.',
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
    sameOperationStructureSource(current.currentSource, source) &&
    sameOperationStructureChoices(current.currentChoices, choices) &&
    sameOperationStructureForm(current.currentValues, seed);
  const writable = () => {
    guard();
    if (
      !source ||
      !currentMatches() ||
      current.status !== 'draft' ||
      current.conflict ||
      !current.canSave ||
      !sameOperationStructureOriginalSource(
        current.source,
        operationStructureOriginalSource(source),
      ) ||
      !sameOperationStructureTarget(current.target, source.target)
    )
      throw Error(
        'Review this structure change against its complete current source before editing. The original preparation remains saved.',
      );
    return source;
  };
  const mutate = async (
    target: OperationStructureTarget,
    request: Record<string, unknown>,
    valid: (next: OperationStructureView) => boolean,
  ) => {
    try {
      const next = decodeOperationStructureView(
        await channel.exchange({
          ...pinned,
          target: structuredClone(target),
          token: current.token,
          ...request,
        }),
        pinned,
      );
      guard();
      if (
        !valid(next) ||
        !sameOperationStructureSource(next.currentSource, source) ||
        !sameOperationStructureChoices(next.currentChoices, choices) ||
        !sameOperationStructureForm(next.currentValues, seed)
      )
        throw Error(
          'The exact structure change was not confirmed. Reopen its retained original before another change.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationStructureView) =>
    sameOperationStructureTarget(next.target, current.target) &&
    sameOperationStructureForm(next.values, current.values) &&
    sameOperationStructureOriginalSource(next.source, current.source) &&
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
        'Open an attempted original structure change before checking its receipt.',
      );
    try {
      const reply = await channel.exchange({
        action: receipt ? 'checkReceipt' : 'read',
        ...pinned,
        ...(receipt ? { token: current.token } : {}),
      });
      guard();
      const next = decodeOperationStructureView(reply, pinned);
      if (
        !sameOriginal(next) ||
        (receipt &&
          (reply as Record<string, unknown>).receiptRequested !== true)
      )
        throw Error(operationStructureUnavailable);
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
          pinned.mode === 'creation')
    )
      throw Error(
        'Review the current structure change source before starting a new preparation.',
      );
    const values = newOperationStructureForm(
      pinned.operation,
      pinned.projectId,
      pinned.planId,
      source,
    );
    await mutate(
      source.target,
      {
        action: fresh ? 'startFresh' : 'start',
        request: crypto.randomUUID(),
        values,
      },
      (next) =>
        next.status === 'draft' &&
        sameOperationStructureForm(next.values, values) &&
        sameOperationStructureOriginalSource(
          next.source,
          operationStructureOriginalSource(source),
        ) &&
        sameOperationStructureTarget(next.target, source.target),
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
      const raw = parseOperationStructureRaw(
        pinned.operation,
        pinned.projectId,
        current.target,
        structuredClone(values),
      );
      return run(async () => {
        const selected = writable();
        if (sameOperationStructureForm(current.values, raw)) return;
        await mutate(
          selected.target,
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationStructureForm(next.values, raw) &&
            sameOperationStructureTarget(next.target, selected.target) &&
            sameOperationStructureOriginalSource(
              next.source,
              operationStructureOriginalSource(selected),
            ),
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
          !operationStructureCommand(
            pinned.operation,
            pinned.projectId,
            current.target,
            values,
            selected,
            choices,
          )
        )
          throw Error(
            'Save the original fields and review their effective dates, references and dependency rules before queueing.',
          );
        const submission = crypto.randomUUID();
        await mutate(
          selected.target,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationStructureForm(next.values, values) &&
            sameOperationStructureTarget(next.target, selected.target) &&
            sameOperationStructureOriginalSource(
              next.source,
              operationStructureOriginalSource(selected),
            ),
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
