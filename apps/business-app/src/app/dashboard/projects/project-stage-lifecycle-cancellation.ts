import { z } from 'zod';
import {
  openProjectStageLifecycleCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  projectStageLifecycleTargetSchema,
  sameProjectStageLifecycleTarget,
} from './project-stage-lifecycle-model';
import { PROJECT_STAGE_LIFECYCLE_ACTIONS } from './project-stage-lifecycle-types';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identitySchema = z
  .object({ projectId: z.uuid(), stageId: z.uuid(), key: z.uuid() })
  .strict();
const reviewSchema = identitySchema
  .extend({
    supported: z.literal(true),
    target: projectStageLifecycleTargetSchema,
    values: z
      .object({ action: z.enum(PROJECT_STAGE_LIFECYCLE_ACTIONS) })
      .strict(),
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: hash,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: hash.optional(),
    cancellation: z.uuid().optional(),
  })
  .strict()
  .refine((view) => view.stageId === view.target.stageId)
  .refine((view) => {
    if (view.status === 'cancelled')
      return !view.canCancel && Boolean(view.archive && view.cancellation);
    return (
      view.archive === undefined &&
      view.cancellation === undefined &&
      (!view.canCancel || ['pending', 'review'].includes(view.status))
    );
  });
const cursorSchema = z.string().regex(/^(?:0|[1-9][0-9]{0,3})$/);
const historySchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z
          .array(reviewSchema.refine((item) => item.status === 'cancelled'))
          .max(4),
        next: cursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();

export type ProjectStageCancellationIdentity = z.infer<typeof identitySchema>;
export type ProjectStageCancellationReview = z.infer<typeof reviewSchema>;
export type ProjectStageCancellationHistory = z.infer<
  typeof historySchema
>['history'];
export type ProjectStageCancellationSession = {
  readonly view: ProjectStageCancellationReview;
  readonly unconfirmed: boolean;
  cancel: () => Promise<void>;
  reinspect: () => Promise<void>;
};
type Channel = ReturnType<typeof openProjectStageLifecycleCancellationChannel>;
const unavailable =
  'The original stage command could not be verified. It remains retained; reopen its saved review.';

/** A row identifies what to inspect; its phase, error and markers never grant
 * cancellation. Only the dedicated native response can prove it was unsent. */
export function projectStageCancellationIdentity(
  row: PhoneRow,
): ProjectStageCancellationIdentity | null {
  if (row.kind !== 'site' || row.input.operation !== 'stage_execution')
    return null;
  const target = projectStageLifecycleTargetSchema.safeParse(row.input.target);
  if (!target.success) return null;
  const parsed = identitySchema.safeParse({
    projectId: row.input.projectId,
    stageId: target.data.stageId,
    key: row.key,
  });
  return parsed.success ? parsed.data : null;
}

function decodeReview(
  reply: unknown,
  identity: ProjectStageCancellationIdentity,
): ProjectStageCancellationReview {
  const parsed = reviewSchema.safeParse(reply);
  if (
    !parsed.success ||
    parsed.data.projectId !== identity.projectId ||
    parsed.data.stageId !== identity.stageId ||
    parsed.data.key !== identity.key
  )
    throw Error(unavailable);
  return parsed.data;
}

export async function openProjectStageCancellation(
  identity: ProjectStageCancellationIdentity,
  channel: Channel = openProjectStageLifecycleCancellationChannel(),
): Promise<ProjectStageCancellationSession> {
  const pinned = identitySchema.parse(identity);
  let current = decodeReview(
    await channel.exchange({ action: 'inspect', ...pinned }),
    pinned,
  );
  let serial: Promise<void> = Promise.resolve();
  let unconfirmed = false;
  let request:
    | (ProjectStageCancellationIdentity & {
        action: 'cancel';
        token: string;
        cancellation: string;
        confirm: 'cancel_without_dispatch';
      })
    | undefined;
  const run = (task: () => Promise<void>) => {
    const result = serial.then(task);
    serial = result.catch(() => undefined);
    return result;
  };
  const sameOriginal = (next: ProjectStageCancellationReview) =>
    sameProjectStageLifecycleTarget(next.target, current.target) &&
    next.values.action === current.values.action;
  return {
    get view() {
      return structuredClone(current);
    },
    get unconfirmed() {
      return unconfirmed;
    },
    cancel: () =>
      run(async () => {
        if (current.status === 'cancelled') return;
        if (!current.canCancel)
          throw Error(
            current.reason ||
              'Native storage has not proved this command was never sent. It remains held for receipt review.',
          );
        // Keep this original native token and UUID even if the archive was
        // committed but its response was lost. Retry only this cancellation.
        request ??= {
          action: 'cancel',
          ...pinned,
          token: current.token,
          cancellation: crypto.randomUUID(),
          confirm: 'cancel_without_dispatch',
        };
        unconfirmed = true;
        const next = decodeReview(
          await channel.exchange(structuredClone(request)),
          pinned,
        );
        if (
          next.status !== 'cancelled' ||
          next.token !== request.token ||
          next.cancellation !== request.cancellation ||
          !sameOriginal(next)
        )
          throw Error(
            'Cancellation was not confirmed. Keep the original saved review and check this same cancellation again.',
          );
        current = next;
        unconfirmed = false;
        if (typeof window !== 'undefined')
          window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    reinspect: () =>
      run(async () => {
        const next = decodeReview(
          await channel.exchange({ action: 'inspect', ...pinned }),
          pinned,
        );
        if (!sameOriginal(next)) throw Error(unavailable);
        // This is a separate user-requested read. Native proves either the
        // terminal archive, or that the exact original command is still active
        // with a fresh cancellation grant. It never submits another command.
        current = next;
        request = undefined;
        unconfirmed = false;
      }),
  };
}

/** History remains discoverable after a stage disappears. Native validates
 * each archive and current project read authority before returning its text. */
export function openProjectStageCancellationHistory(
  channel: Channel = openProjectStageLifecycleCancellationChannel(),
) {
  return {
    read: async (cursor?: string): Promise<ProjectStageCancellationHistory> => {
      const next =
        cursor === undefined ? undefined : cursorSchema.parse(cursor);
      const reply = await channel.exchange({
        action: 'list',
        ...(next === undefined ? {} : { cursor: next }),
      });
      const parsed = historySchema.safeParse(reply);
      if (
        !parsed.success ||
        new Set(parsed.data.history.items.map((item) => item.key)).size !==
          parsed.data.history.items.length
      )
        throw Error(
          'Earlier cancelled commands could not be verified. Their saved copies remain on this phone.',
        );
      return parsed.data.history;
    },
  };
}
