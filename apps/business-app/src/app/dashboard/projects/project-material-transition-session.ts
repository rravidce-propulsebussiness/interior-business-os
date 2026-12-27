import type { z } from 'zod';
import { openProjectMaterialTransitionChannel } from '../phone-editor';
import {
  projectMaterialTransitionFormSchema,
  newProjectMaterialTransitionForm,
} from './project-material-transition-schema';
import {
  projectMaterialTransitionCommand,
  projectMaterialTransitionOriginal,
  sameProjectMaterialTransitionForm,
  sameProjectMaterialTransitionTarget,
  type ProjectMaterialTransitionView,
} from './project-material-transition-model';
import {
  decodeProjectMaterialTransitionView,
  projectMaterialTransitionIdentitySchema,
  projectMaterialTransitionCursorSchema,
  projectMaterialTransitionHistorySchema,
  projectMaterialTransitionSavedSchema,
} from './project-material-transition-native';
import type {
  ProjectMaterialTransitionForm,
  ProjectMaterialTransitionTarget,
} from './project-material-transition-types';
type Channel = ReturnType<typeof openProjectMaterialTransitionChannel>;
export type ProjectMaterialTransitionHistory = z.infer<
  typeof projectMaterialTransitionHistorySchema
>['history'];
export type ProjectMaterialTransitionSaved = z.infer<
  typeof projectMaterialTransitionSavedSchema
>['saved'];
export type ProjectMaterialTransitionSession = {
  readonly view: ProjectMaterialTransitionView;
  save: (values: ProjectMaterialTransitionForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<ProjectMaterialTransitionHistory>;
};
export { newProjectMaterialTransitionForm };
export async function readProjectMaterialTransitionHistory(
  projectId: string,
  materialId: string,
  cursor = '',
  channel: Channel = openProjectMaterialTransitionChannel(),
): Promise<ProjectMaterialTransitionHistory> {
  const identity = projectMaterialTransitionIdentitySchema.parse({
    projectId,
    materialId,
  });
  const page = cursor
    ? projectMaterialTransitionCursorSchema.parse(cursor)
    : undefined;
  const p = projectMaterialTransitionHistorySchema.safeParse(
    await channel.exchange({
      action: 'history',
      ...identity,
      ...(page === undefined ? {} : { cursor: page }),
    }),
  );
  if (
    !p.success ||
    p.data.projectId !== projectId ||
    p.data.materialId !== materialId ||
    new Set(p.data.history.items.map((x) => x.id)).size !==
      p.data.history.items.length ||
    p.data.history.items.some(
      (x) =>
        x.target.materialId !== materialId ||
        (x.status !== 'draft' &&
          !projectMaterialTransitionOriginal(projectId, x.target, x.values)),
    )
  )
    throw Error(
      'Earlier material commands could not be confirmed. Their original saved copies remain retained.',
    );
  return p.data.history;
}
export function openProjectMaterialTransitionSaved(
  channel: Channel = openProjectMaterialTransitionChannel(),
) {
  return {
    read: async (cursor?: string): Promise<ProjectMaterialTransitionSaved> => {
      const page =
        cursor === undefined
          ? undefined
          : projectMaterialTransitionCursorSchema.parse(cursor);
      const p = projectMaterialTransitionSavedSchema.safeParse(
        await channel.exchange({
          action: 'list',
          ...(page === undefined ? {} : { cursor: page }),
        }),
      );
      if (
        !p.success ||
        new Set(p.data.saved.items.map((x) => x.projectId + ':' + x.materialId))
          .size !== p.data.saved.items.length
      )
        throw Error(
          'Saved material commands could not be confirmed. Their original copies remain on this phone.',
        );
      return p.data.saved;
    },
  };
}
export async function openProjectMaterialTransitionSession(
  projectId: string,
  materialId: string,
  channel: Channel = openProjectMaterialTransitionChannel(),
): Promise<ProjectMaterialTransitionSession> {
  const identity = projectMaterialTransitionIdentitySchema.parse({
    projectId,
    materialId,
  });
  let current = decodeProjectMaterialTransitionView(
    await channel.exchange({ action: 'read', ...identity }),
    identity,
  );
  const reviewedTarget =
      current.currentTarget && structuredClone(current.currentTarget),
    seed = structuredClone(current.currentValues);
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
      !reviewedTarget ||
      !current.currentTarget ||
      !sameProjectMaterialTransitionTarget(current.target, reviewedTarget) ||
      !sameProjectMaterialTransitionTarget(
        current.currentTarget,
        reviewedTarget,
      )
    )
      throw Error(
        'This material command is retained for review or awaits confirmation. Reopen its exact saved source before editing.',
      );
    return reviewedTarget;
  };
  const mutate = async (
    target: ProjectMaterialTransitionTarget,
    request: Record<string, unknown>,
    valid: (v: ProjectMaterialTransitionView) => boolean,
  ) => {
    try {
      const next = decodeProjectMaterialTransitionView(
        await channel.exchange({
          ...identity,
          target,
          token: current.token,
          ...request,
        }),
        identity,
      );
      if (!valid(next))
        throw Error(
          'The material save was not confirmed. Review its retained copy before another change.',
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
      !reviewedTarget ||
      !current.currentTarget ||
      !sameProjectMaterialTransitionTarget(
        reviewedTarget,
        current.currentTarget,
      ) ||
      (isFresh
        ? !current.canStartFresh || current.status !== 'draft'
        : !current.canStartCurrent || current.status !== 'done')
    )
      throw Error(
        'Review the current material source before starting another command.',
      );
    if (isFresh) fresh ??= crypto.randomUUID();
    else restart ??= crypto.randomUUID();
    await mutate(
      reviewedTarget,
      {
        action: isFresh ? 'startFresh' : 'start',
        restart: isFresh ? fresh : restart,
        values: seed,
      },
      (next) =>
        next.status === 'draft' &&
        next.values !== null &&
        sameProjectMaterialTransitionForm(next.values, seed) &&
        sameProjectMaterialTransitionTarget(next.target, reviewedTarget) &&
        next.submissionId === null &&
        next.receipt === null,
    );
  };
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const pinned = projectMaterialTransitionFormSchema.parse(
        structuredClone(values),
      );
      return run(async () => {
        const target = writable();
        if (
          current.values &&
          sameProjectMaterialTransitionForm(current.values, pinned)
        )
          return;
        await mutate(
          target,
          { action: 'save', values: pinned },
          (next) =>
            next.status === 'draft' &&
            next.values !== null &&
            sameProjectMaterialTransitionForm(next.values, pinned) &&
            sameProjectMaterialTransitionTarget(next.target, target),
        );
      });
    },
    submit: () =>
      run(async () => {
        const target = writable();
        const values = current.values && structuredClone(current.values);
        if (
          !current.canSubmit ||
          !values ||
          !values.action ||
          !current.actions.includes(values.action) ||
          !projectMaterialTransitionCommand(
            projectId,
            target,
            values,
            current.policy,
          )
        )
          throw Error(
            'Save an allowed material action and its complete delivery details before queueing.',
          );
        submission ??= crypto.randomUUID();
        await mutate(
          target,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            next.values !== null &&
            sameProjectMaterialTransitionForm(next.values, values) &&
            sameProjectMaterialTransitionTarget(next.target, target),
        );
      }),
    startCurrent: () => run(() => start(false)),
    startFresh: () => run(() => start(true)),
    history: (cursor) =>
      run(() =>
        readProjectMaterialTransitionHistory(
          projectId,
          materialId,
          cursor,
          channel,
        ),
      ),
    checkReceipt: () =>
      run(async () => {
        if (
          !current.submissionId ||
          !current.values ||
          !['sending', 'review'].includes(current.status)
        )
          throw Error(
            'Open the original unconfirmed material command before checking its receipt.',
          );
        const old = current;
        const reply = await channel.exchange({
          action: 'checkReceipt',
          ...identity,
          token: current.token,
        });
        const next = decodeProjectMaterialTransitionView(reply, identity);
        if (
          (reply as Record<string, unknown>).receiptRequested !== true ||
          next.submissionId !== old.submissionId ||
          !sameProjectMaterialTransitionTarget(next.target, old.target) ||
          !next.values ||
          !sameProjectMaterialTransitionForm(next.values, old.values!)
        )
          throw Error(
            'The original material receipt could not be confirmed. Its saved copy remains held.',
          );
        current = next;
        notify();
      }),
  };
}
