import type { OperationPlanRawForm } from './operation-plan-model';
import { openOperationPlanChannel } from '../phone-editor';
import { newOperationPlanForm } from './operation-plan-schema';
import {
  operationPlanCommand,
  parseOperationPlanForm,
  sameOperationPlanManagers,
  sameOperationPlanForm,
  sameOperationPlanSource,
  sameOperationPlanTarget,
} from './operation-plan-model';
import {
  decodeOperationPlanHistory,
  decodeOperationPlanView,
  operationPlanCursorSchema,
  operationPlanIdentitySchema,
  operationPlanKey,
  operationPlanSavedSchema,
  operationPlanUnavailable,
  type OperationPlanHistory,
  type OperationPlanIdentity,
  type OperationPlanSaved,
  type OperationPlanView,
} from './operation-plan-native';
import type { OperationPlanTarget } from './operation-plan-types';

type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
export type OperationPlanSession = {
  readonly view: OperationPlanView;
  save(values: OperationPlanRawForm): Promise<void>;
  submit(): Promise<void>;
  startCurrent(): Promise<void>;
  startFresh(): Promise<void>;
  read(): Promise<void>;
  checkReceipt(): Promise<void>;
  history(cursor?: string): Promise<OperationPlanHistory>;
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
        !operationPlanCursorSchema.safeParse(cursor).success ||
        cursor !== next ||
        cursors.has(cursor)
      )
        throw Error(operationPlanUnavailable);
    },
    after(page: { items: T[]; nextCursor: string | null }, cursor?: string) {
      const keys = page.items.map(key);
      if (
        new Set(keys).size !== keys.length ||
        keys.some((id) => seen.has(id)) ||
        (page.nextCursor !== null &&
          (page.nextCursor === cursor || cursors.has(page.nextCursor)))
      )
        throw Error(operationPlanUnavailable);
      keys.forEach((id) => seen.add(id));
      if (cursor !== undefined) cursors.add(cursor);
      next = page.nextCursor;
    },
  };
}
export function openOperationPlanSaved(
  channel: Channel = openOperationPlanChannel(),
) {
  const pages = paged<OperationPlanSaved['items'][number]>(operationPlanKey);
  let closed = false;
  let busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationPlanSaved> {
      if (closed || busy) throw Error(operationPlanUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const reply = operationPlanSavedSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        if (closed) throw Error(operationPlanUnavailable);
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
export function openOperationPlanHistory(
  identity: OperationPlanIdentity,
  channel: Channel = openOperationPlanChannel(),
) {
  const pinned = operationPlanIdentitySchema.parse(structuredClone(identity));
  const pages = paged<OperationPlanHistory['items'][number]>((item) => item.id);
  let closed = false,
    busy = false;
  return {
    close() {
      closed = true;
    },
    async read(cursor?: string): Promise<OperationPlanHistory> {
      if (closed || busy) throw Error(operationPlanUnavailable);
      pages.before(cursor);
      busy = true;
      try {
        const page = decodeOperationPlanHistory(
          await channel.exchange({
            action: 'history',
            ...pinned,
            ...(cursor === undefined ? {} : { cursor }),
          }),
          pinned,
        );
        if (closed) throw Error(operationPlanUnavailable);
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
export async function openOperationPlanSession(
  identity: OperationPlanIdentity,
  channel: Channel = openOperationPlanChannel(),
): Promise<OperationPlanSession> {
  const pinned = operationPlanIdentitySchema.parse(structuredClone(identity));
  let current = decodeOperationPlanView(
    await channel.exchange({ action: 'read', ...pinned }),
    pinned,
  );
  const source = structuredClone(current.currentSource),
    managers = structuredClone(current.currentManagers),
    seed = structuredClone(current.currentValues);
  const history = openOperationPlanHistory(pinned, channel);
  let closed = false;
  let serial: Promise<unknown> = Promise.resolve();
  const guard = () => {
    if (closed)
      throw Error(
        'This saved execution plan must be reopened before another action. Its original values remain retained.',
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
    sameOperationPlanSource(current.currentSource, source) &&
    sameOperationPlanManagers(current.currentManagers, managers) &&
    sameOperationPlanForm(current.currentValues, seed);
  const writable = () => {
    guard();
    if (
      !source ||
      !currentMatches() ||
      current.status !== 'draft' ||
      current.conflict ||
      !current.canSave ||
      !sameOperationPlanSource(current.source, source) ||
      !sameOperationPlanManagers(current.managers, managers)
    )
      throw Error(
        'Review this execution plan against its complete current source before editing. The original preparation remains saved.',
      );
    return source;
  };
  const mutate = async (
    target: OperationPlanTarget,
    request: Record<string, unknown>,
    valid: (next: OperationPlanView) => boolean,
  ) => {
    try {
      const next = decodeOperationPlanView(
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
          'The exact execution plan change was not confirmed. Reopen its retained original before another change.',
        );
      current = next;
      notify();
    } catch (error) {
      closed = true;
      history.close();
      throw error;
    }
  };
  const sameOriginal = (next: OperationPlanView) =>
    sameOperationPlanTarget(next.target, current.target) &&
    sameOperationPlanForm(next.values, current.values) &&
    sameOperationPlanSource(next.source, current.source) &&
    sameOperationPlanManagers(next.managers, current.managers) &&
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
        'Open an attempted original execution plan before checking its receipt.',
      );
    try {
      const reply = await channel.exchange({
        action: receipt ? 'checkReceipt' : 'read',
        ...pinned,
        ...(receipt ? { token: current.token } : {}),
      });
      guard();
      const next = decodeOperationPlanView(reply, pinned);
      if (
        !sameOriginal(next) ||
        (receipt &&
          (reply as Record<string, unknown>).receiptRequested !== true)
      )
        throw Error(operationPlanUnavailable);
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
          pinned.operation === 'plan_create')
    )
      throw Error(
        'Review the current execution plan source before starting a new preparation.',
      );
    const values = newOperationPlanForm(pinned.operation, source);
    await mutate(
      source.target,
      {
        action: fresh ? 'startFresh' : 'start',
        request: crypto.randomUUID(),
        values,
      },
      (next) =>
        next.status === 'draft' &&
        sameOperationPlanForm(next.values, values) &&
        sameOperationPlanSource(next.source, source) &&
        sameOperationPlanManagers(next.managers, managers) &&
        sameOperationPlanTarget(next.target, source.target),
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
      const raw = parseOperationPlanForm(
        pinned.operation,
        pinned.projectId,
        current.target,
        structuredClone(values),
      );
      return run(async () => {
        const selected = writable();
        if (sameOperationPlanForm(current.values, raw)) return;
        await mutate(
          selected.target,
          { action: 'save', values: raw },
          (next) =>
            next.status === 'draft' &&
            sameOperationPlanForm(next.values, raw) &&
            sameOperationPlanTarget(next.target, selected.target) &&
            sameOperationPlanSource(next.source, selected) &&
            sameOperationPlanManagers(next.managers, managers),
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
          !operationPlanCommand(
            pinned.operation,
            pinned.projectId,
            current.target,
            values,
            selected,
            managers,
          )
        )
          throw Error(
            'Save every required execution plan field and review the original estimate, plan review and transition rules before queueing.',
          );
        const submission = crypto.randomUUID();
        await mutate(
          selected.target,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameOperationPlanForm(next.values, values) &&
            sameOperationPlanTarget(next.target, selected.target) &&
            sameOperationPlanSource(next.source, selected) &&
            sameOperationPlanManagers(next.managers, managers),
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
