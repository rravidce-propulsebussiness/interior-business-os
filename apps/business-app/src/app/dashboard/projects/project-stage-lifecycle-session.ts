import { z } from 'zod';
import { openProjectStageLifecycleChannel } from '../phone-editor';
import {
  projectStageLifecycleActionsSchema,
  projectStageLifecycleFormSchema,
  projectStageLifecycleTargetSchema,
  sameProjectStageLifecycleTarget,
  type ProjectStageLifecycleView,
} from './project-stage-lifecycle-model';
import {
  PROJECT_STAGE_LIFECYCLE_MAX_VERSION,
  type ProjectStageLifecycleForm,
  type ProjectStageLifecycleTarget,
} from './project-stage-lifecycle-types';

const viewSchema = z.object({
  supported: z.literal(true),
  projectId: z.uuid(),
  token: z.string().min(1).max(256),
  target: projectStageLifecycleTargetSchema,
  currentTarget: projectStageLifecycleTargetSchema,
  values: projectStageLifecycleFormSchema.nullable(),
  currentValues: z.object({ action: z.literal('') }).strict(),
  status: z.enum(['draft', 'pending', 'sending', 'review', 'done']),
  conflict: z.boolean(),
  message: z.string(),
  actions: projectStageLifecycleActionsSchema,
  canStartCurrent: z.boolean(),
  canStartFresh: z.boolean(),
});
const historySchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.string().min(1),
            target: projectStageLifecycleTargetSchema,
            values: projectStageLifecycleFormSchema,
            status: z.enum(['draft', 'done', 'cancelled']),
          })
          .strict()
          .refine(
            (copy) => copy.status === 'draft' || Boolean(copy.values.action),
          ),
      )
      .max(128),
    next: z.string().min(1).nullable(),
  })
  .strict();
export type ProjectStageLifecycleHistory = z.infer<typeof historySchema>;
export type ProjectStageLifecycleSession = {
  readonly view: ProjectStageLifecycleView;
  save: (values: ProjectStageLifecycleForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  history: (cursor?: string) => Promise<ProjectStageLifecycleHistory>;
  checkReceipt: () => Promise<void>;
};
type Channel = ReturnType<typeof openProjectStageLifecycleChannel>;
const unavailable =
  'Update the Android app and sync this project to use saved stage commands. Earlier commands remain retained.';

function decodeView(
  value: unknown,
  projectId: string,
  target: ProjectStageLifecycleTarget,
): ProjectStageLifecycleView {
  const parsed = viewSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.projectId !== projectId ||
    parsed.data.target.stageId !== target.stageId ||
    parsed.data.currentTarget.stageId !== target.stageId ||
    (parsed.data.status !== 'draft' && !parsed.data.values?.action)
  )
    throw Error(unavailable);
  return parsed.data;
}

/** One channel owns one account and one stage. Neither inspection nor a lost
 * response can change its pinned source or authorize a second submission.
 */
export async function openProjectStageLifecycleSession(
  projectId: string,
  target: ProjectStageLifecycleTarget,
  channel: Channel = openProjectStageLifecycleChannel(),
): Promise<ProjectStageLifecycleSession> {
  z.uuid().parse(projectId);
  const pinned = projectStageLifecycleTargetSchema.parse(target);
  let current = decodeView(
    await channel.exchange({ action: 'read', projectId, target: pinned }),
    projectId,
    pinned,
  );
  let failed = false;
  let serial: Promise<void> = Promise.resolve();
  let submission: string | undefined;
  let restart: string | undefined;
  let fresh: string | undefined;
  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const result = serial.then(task);
    serial = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const notify = () => {
    if (typeof window !== 'undefined')
      window.dispatchEvent(new Event('phone-editor-updated'));
  };
  const writable = () => {
    if (
      failed ||
      current.conflict ||
      current.status !== 'draft' ||
      pinned.version > PROJECT_STAGE_LIFECYCLE_MAX_VERSION ||
      !current.actions.length ||
      !sameProjectStageLifecycleTarget(current.target, pinned) ||
      !sameProjectStageLifecycleTarget(current.currentTarget, pinned)
    )
      throw Error(
        'This stage command is retained for review or awaits confirmation. Reopen its saved copy.',
      );
  };
  const mutation = async (
    request: Record<string, unknown>,
    check: (next: ProjectStageLifecycleView) => boolean,
  ) => {
    try {
      const next = decodeView(
        await channel.exchange({
          projectId,
          target: pinned,
          token: current.token,
          ...request,
        }),
        projectId,
        pinned,
      );
      if (!check(next))
        throw Error(
          'The stage command was not confirmed. Reopen the retained copy before taking another action.',
        );
      current = next;
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const restartDraft = (mode: 'start' | 'startFresh') =>
    run(async () => {
      const expected = mode === 'start' ? 'done' : 'draft';
      if (
        failed ||
        current.status !== expected ||
        !(mode === 'start' ? current.canStartCurrent : current.canStartFresh) ||
        !sameProjectStageLifecycleTarget(current.currentTarget, pinned)
      )
        throw Error(
          'Review the saved copy and current stage before starting another command.',
        );
      const key =
        mode === 'start'
          ? (restart ??= crypto.randomUUID())
          : (fresh ??= crypto.randomUUID());
      await mutation(
        { action: mode, restart: key, values: { action: '' } },
        (next) =>
          next.status === 'draft' &&
          !next.conflict &&
          next.values?.action === '' &&
          sameProjectStageLifecycleTarget(next.target, pinned) &&
          sameProjectStageLifecycleTarget(next.currentTarget, pinned),
      );
      submission = undefined;
      notify();
    });
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const input = projectStageLifecycleFormSchema.parse(values);
      return run(async () => {
        writable();
        if (input.action && !current.actions.includes(input.action))
          throw Error(
            'This action is no longer allowed for the current stage.',
          );
        await mutation(
          { action: 'save', values: input },
          (next) =>
            next.status === 'draft' &&
            !next.conflict &&
            next.values?.action === input.action &&
            sameProjectStageLifecycleTarget(next.target, pinned) &&
            sameProjectStageLifecycleTarget(next.currentTarget, pinned),
        );
      });
    },
    submit: () =>
      run(async () => {
        writable();
        const action = current.values?.action;
        if (!action || !current.actions.includes(action))
          throw Error('Save an allowed stage action before queueing it.');
        submission ??= crypto.randomUUID();
        await mutation(
          { action: 'submit', submission },
          (next) =>
            ['pending', 'sending', 'review', 'done'].includes(next.status) &&
            next.values?.action === action &&
            sameProjectStageLifecycleTarget(next.target, pinned),
        );
        notify();
      }),
    startCurrent: () => restartDraft('start'),
    startFresh: () => restartDraft('startFresh'),
    history: (cursor = '') =>
      run(async () => {
        const response = await channel.exchange({
          action: 'history',
          projectId,
          target: pinned,
          cursor,
        });
        decodeView(response, projectId, pinned);
        const parsed = historySchema.safeParse(
          (response as { history?: unknown }).history,
        );
        if (
          !parsed.success ||
          parsed.data.items.some(
            (copy) => copy.target.stageId !== pinned.stageId,
          )
        )
          throw Error(
            'Earlier stage commands could not be confirmed. Their saved copies remain retained.',
          );
        // A read must never replace this session's compare-and-swap token.
        return parsed.data;
      }),
    checkReceipt: () =>
      run(async () => {
        if (!['sending', 'review'].includes(current.status))
          throw Error(
            'Only an uncertain submitted command can check its original receipt.',
          );
        const response = await channel.exchange({
          action: 'checkReceipt',
          projectId,
          target: pinned,
          token: current.token,
        });
        const next = decodeView(response, projectId, pinned);
        if (
          (response as { receiptRequested?: unknown }).receiptRequested !==
            true ||
          !sameProjectStageLifecycleTarget(next.target, current.target) ||
          next.values?.action !== current.values?.action
        )
          throw Error(
            'The receipt check was not confirmed. The original command remains held.',
          );
        // The native reconciler owns lookup and acknowledgement. This request is
        // not evidence that the stage changed or that another command may run.
        notify();
      }),
  };
}
