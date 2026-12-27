import { z } from 'zod';
import {
  openProjectStageQcCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  projectStageQcTargetSchema,
  projectStageQcFormSchema,
} from './project-stage-qc-schema';
import {
  projectStageQcCommand,
  sameProjectStageQcTarget,
  sameProjectStageQcForm,
} from './project-stage-qc-model';
import {
  projectStageQcAttachmentSchema,
  validProjectStageQcAttachment,
} from './project-stage-qc-native';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identitySchema = z
  .object({
    projectId: z.uuid(),
    stageId: z.uuid(),
    index: z.number().int().min(0).max(999),
    key: z.uuid(),
  })
  .strict();
const reviewSchema = identitySchema
  .extend({
    supported: z.literal(true),
    target: projectStageQcTargetSchema,
    values: projectStageQcFormSchema,
    attachment: projectStageQcAttachmentSchema.nullable(),
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: hash,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: hash.optional(),
    cancellation: z.uuid().optional(),
  })
  .strict()
  .refine(
    (view) =>
      view.stageId === view.target.stageId &&
      view.index === view.target.index &&
      !!projectStageQcCommand(view.projectId, view.target, view.values) &&
      validProjectStageQcAttachment(view.values.photo, view.attachment, true),
  )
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

export type ProjectStageQcCancellationIdentity = z.infer<typeof identitySchema>;
export type ProjectStageQcCancellationReview = z.infer<typeof reviewSchema>;
export type ProjectStageQcCancellationHistory = z.infer<
  typeof historySchema
>['history'];
export type ProjectStageQcCancellationSession = {
  readonly view: ProjectStageQcCancellationReview;
  readonly unconfirmed: boolean;
  cancel: () => Promise<void>;
  reinspect: () => Promise<void>;
};
type Channel = ReturnType<typeof openProjectStageQcCancellationChannel>;
const unavailable =
  'The original QC finding could not be verified. It remains retained; reopen its saved review.';

/** A row identifies what to inspect; its phase, error and markers never grant
 * cancellation. Only the dedicated native response can prove it was unsent. */
export function projectStageQcCancellationIdentity(
  row: PhoneRow,
): ProjectStageQcCancellationIdentity | null {
  if (row.kind !== 'site' || row.input.operation !== 'stage_qc') return null;
  const target = projectStageQcTargetSchema.safeParse(row.input.target);
  if (!target.success) return null;
  const parsed = identitySchema.safeParse({
    projectId: row.input.projectId,
    stageId: target.data.stageId,
    index: target.data.index,
    key: row.key,
  });
  return parsed.success ? parsed.data : null;
}

function decodeReview(
  reply: unknown,
  identity: ProjectStageQcCancellationIdentity,
): ProjectStageQcCancellationReview {
  const parsed = reviewSchema.safeParse(reply);
  if (
    !parsed.success ||
    parsed.data.projectId !== identity.projectId ||
    parsed.data.stageId !== identity.stageId ||
    parsed.data.index !== identity.index ||
    parsed.data.key !== identity.key
  )
    throw Error(unavailable);
  return parsed.data;
}

export async function openProjectStageQcCancellation(
  identity: ProjectStageQcCancellationIdentity,
  channel: Channel = openProjectStageQcCancellationChannel(),
): Promise<ProjectStageQcCancellationSession> {
  const pinned = identitySchema.parse(identity);
  let current = decodeReview(
    await channel.exchange({ action: 'inspect', ...pinned }),
    pinned,
  );
  let serial: Promise<void> = Promise.resolve();
  let unconfirmed = false;
  let request:
    | (ProjectStageQcCancellationIdentity & {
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
  const sameOriginal = (next: ProjectStageQcCancellationReview) =>
    sameProjectStageQcTarget(next.target, current.target) &&
    sameProjectStageQcForm(next.values, current.values) &&
    JSON.stringify(next.attachment) === JSON.stringify(current.attachment);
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
              'Native storage has not proved this QC finding was never sent. It remains held for receipt review.',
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
        // terminal archive, or that the exact original QC finding is still active
        // with a fresh cancellation grant. It never submits another QC finding.
        current = next;
        request = undefined;
        unconfirmed = false;
      }),
  };
}

/** History remains discoverable after a QC item disappears. Native validates
 * each archive and current project read authority before returning its text. */
export function openProjectStageQcCancellationHistory(
  channel: Channel = openProjectStageQcCancellationChannel(),
) {
  return {
    read: async (
      cursor?: string,
    ): Promise<ProjectStageQcCancellationHistory> => {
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
          'Earlier cancelled QC findings could not be verified. Their saved copies remain on this phone.',
        );
      return parsed.data.history;
    },
  };
}
