import type { z } from 'zod';
import { openProjectProcurementChannel } from '../phone-editor';
import {
  decodeProjectProcurementView,
  projectProcurementIdentitySchema,
  projectProcurementCursorSchema,
  projectProcurementHistorySchema,
  projectProcurementSavedSchema,
  projectProcurementTargetBelongs,
} from './project-procurement-native';
import {
  parseProjectProcurementForm,
  projectProcurementCommand,
  projectProcurementOriginal,
  projectProcurementKey,
  projectProcurementReceiptMatches,
  sameProjectProcurementForm,
  sameProjectProcurementTarget,
  sameProjectProcurementMembers,
  type ProjectProcurementIdentity,
  type ProjectProcurementForm,
  type ProjectProcurementTarget,
  type ProjectProcurementView,
} from './project-procurement-model';
type Channel = ReturnType<typeof openProjectProcurementChannel>;
export type ProjectProcurementHistory = z.infer<
  typeof projectProcurementHistorySchema
>['history'];
export type ProjectProcurementSaved = z.infer<
  typeof projectProcurementSavedSchema
>['saved'];
export type ProjectProcurementSession = {
  readonly view: ProjectProcurementView;
  save: (values: ProjectProcurementForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<ProjectProcurementHistory>;
};
export async function readProjectProcurementHistory(
  identity: ProjectProcurementIdentity,
  cursor = '',
  channel: Channel = openProjectProcurementChannel(),
): Promise<ProjectProcurementHistory> {
  projectProcurementIdentitySchema.parse(identity);
  const p = projectProcurementHistorySchema.safeParse(
    await channel.exchange({
      action: 'history',
      ...identity,
      ...(cursor
        ? { cursor: projectProcurementCursorSchema.parse(cursor) }
        : {}),
    }),
  );
  if (
    !p.success ||
    projectProcurementKey(p.data) !== projectProcurementKey(identity) ||
    new Set(p.data.history.items.map((i) => i.id)).size !==
      p.data.history.items.length ||
    p.data.history.items.some((item) => {
      if (!projectProcurementTargetBelongs(identity, item.target)) return true;
      try {
        parseProjectProcurementForm(identity.operation, item.values);
      } catch {
        return true;
      }
      if (item.status === 'draft')
        return item.submissionId !== null || item.receipt !== null;
      if (
        !item.submissionId ||
        !projectProcurementOriginal(identity, item.target, item.values)
      )
        return true;
      return item.status === 'done'
        ? !projectProcurementReceiptMatches(
            item.receipt,
            identity,
            item.target,
            item.values,
            item.submissionId,
          )
        : item.receipt !== null;
    })
  )
    throw Error(
      'Earlier procurement commands could not be confirmed. Their exact original copies remain retained.',
    );
  return p.data.history;
}
export function openProjectProcurementSaved(
  channel: Channel = openProjectProcurementChannel(),
) {
  return {
    read: async (cursor?: string): Promise<ProjectProcurementSaved> => {
      const p = projectProcurementSavedSchema.safeParse(
        await channel.exchange({
          action: 'list',
          ...(cursor === undefined
            ? {}
            : { cursor: projectProcurementCursorSchema.parse(cursor) }),
        }),
      );
      if (
        !p.success ||
        p.data.saved.items.some(
          (item) =>
            !projectProcurementIdentitySchema.safeParse({
              operation: item.operation,
              projectId: item.projectId,
              recordId: item.recordId,
            }).success,
        ) ||
        new Set(p.data.saved.items.map(projectProcurementKey)).size !==
          p.data.saved.items.length
      )
        throw Error(
          'Saved procurement commands could not be confirmed. Their originals remain on this phone.',
        );
      return p.data.saved;
    },
  };
}
export async function openProjectProcurementSession(
  identity: ProjectProcurementIdentity,
  channel: Channel = openProjectProcurementChannel(),
): Promise<ProjectProcurementSession> {
  const pinnedIdentity = projectProcurementIdentitySchema.parse(
    structuredClone(identity),
  );
  identity = pinnedIdentity;
  let current = decodeProjectProcurementView(
    await channel.exchange({ action: 'read', ...pinnedIdentity }),
    pinnedIdentity,
  );
  // An explicit reopen also refreshes queue discovery after a lost submit reply.
  if (typeof window !== 'undefined')
    window.dispatchEvent(new Event('phone-editor-updated'));
  const target =
      current.currentTarget && structuredClone(current.currentTarget),
    seed = structuredClone(current.currentValues),
    members = structuredClone(current.members);
  let failed = false,
    serial: Promise<void> = Promise.resolve();
  let submission: string | undefined,
    restart: string | undefined,
    fresh: string | undefined;
  const notify = () => {
    if (typeof window !== 'undefined')
      window.dispatchEvent(new Event('phone-editor-updated'));
  };
  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const result = serial.then(task);
    serial = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const writable = () => {
    if (
      failed ||
      current.status !== 'draft' ||
      current.conflict ||
      !current.canSave ||
      !target ||
      !current.currentTarget ||
      !sameProjectProcurementTarget(
        identity.operation,
        current.target,
        target,
      ) ||
      !sameProjectProcurementTarget(
        identity.operation,
        current.currentTarget,
        target,
      ) ||
      !sameProjectProcurementForm(
        identity.operation,
        current.currentValues,
        seed,
      ) ||
      !sameProjectProcurementMembers(current.members, members)
    )
      throw Error(
        'This procurement command is retained for review or awaits confirmation. Reopen its exact saved source before editing.',
      );
    return target;
  };
  const mutate = async (
    selected: ProjectProcurementTarget,
    request: Record<string, unknown>,
    valid: (view: ProjectProcurementView) => boolean,
  ) => {
    try {
      const next = decodeProjectProcurementView(
        await channel.exchange({
          ...pinnedIdentity,
          target: structuredClone(selected),
          token: current.token,
          ...request,
        }),
        pinnedIdentity,
      );
      if (!valid(next))
        throw Error(
          'The procurement save was not confirmed. Reopen its retained copy before another change.',
        );
      current = next;
      notify();
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const start = async (isFresh: boolean) => {
    if (
      failed ||
      !target ||
      !current.currentTarget ||
      !sameProjectProcurementTarget(
        identity.operation,
        target,
        current.currentTarget,
      ) ||
      !sameProjectProcurementForm(
        identity.operation,
        seed,
        current.currentValues,
      ) ||
      !sameProjectProcurementMembers(members, current.members) ||
      (isFresh
        ? !current.canStartFresh || current.status !== 'draft'
        : !current.canStartCurrent || current.status !== 'done')
    )
      throw Error(
        'Review the current procurement source before starting another command.',
      );
    if (isFresh) fresh ??= crypto.randomUUID();
    else restart ??= crypto.randomUUID();
    await mutate(
      target,
      {
        action: isFresh ? 'startFresh' : 'start',
        request: isFresh ? fresh : restart,
        values: seed,
      },
      (next) =>
        next.status === 'draft' &&
        next.values !== null &&
        sameProjectProcurementForm(identity.operation, next.values, seed) &&
        sameProjectProcurementTarget(identity.operation, next.target, target) &&
        next.submissionId === null &&
        next.receipt === null,
    );
  };
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const pinned = parseProjectProcurementForm(
        identity.operation,
        structuredClone(values),
      );
      return run(async () => {
        const selected = writable();
        if (
          current.values &&
          sameProjectProcurementForm(identity.operation, current.values, pinned)
        )
          return;
        await mutate(
          selected,
          { action: 'save', values: pinned },
          (next) =>
            next.status === 'draft' &&
            next.values !== null &&
            sameProjectProcurementForm(
              identity.operation,
              next.values,
              pinned,
            ) &&
            sameProjectProcurementTarget(
              identity.operation,
              next.target,
              selected,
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
          !projectProcurementCommand(pinnedIdentity, selected, values, current)
        )
          throw Error(
            'Save complete procurement details against the current team and date policy before queueing.',
          );
        submission ??= crypto.randomUUID();
        await mutate(
          selected,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            next.values !== null &&
            sameProjectProcurementForm(
              identity.operation,
              next.values,
              values,
            ) &&
            sameProjectProcurementTarget(
              identity.operation,
              next.target,
              selected,
            ),
        );
      }),
    startCurrent: () => run(() => start(false)),
    startFresh: () => run(() => start(true)),
    history: (cursor) =>
      run(() => readProjectProcurementHistory(pinnedIdentity, cursor, channel)),
    checkReceipt: () =>
      run(async () => {
        if (
          !current.submissionId ||
          !current.values ||
          !['sending', 'review'].includes(current.status)
        )
          throw Error(
            'Open the original unconfirmed procurement command before checking its receipt.',
          );
        const old = current;
        const reply = await channel.exchange({
          action: 'checkReceipt',
          ...pinnedIdentity,
          token: current.token,
        });
        const next = decodeProjectProcurementView(reply, pinnedIdentity);
        if (
          (reply as Record<string, unknown>).receiptRequested !== true ||
          next.submissionId !== old.submissionId ||
          !sameProjectProcurementTarget(
            identity.operation,
            next.target,
            old.target,
          ) ||
          !next.values ||
          !sameProjectProcurementForm(
            identity.operation,
            next.values,
            old.values!,
          )
        )
          throw Error(
            'The original procurement receipt could not be confirmed. Its saved copy remains held.',
          );
        current = next;
        notify();
      }),
  };
}
