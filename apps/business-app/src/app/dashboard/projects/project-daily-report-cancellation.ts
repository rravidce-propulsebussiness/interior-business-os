import { z } from 'zod';
import {
  openProjectDailyReportCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  projectDailyReportTargetSchema,
  projectDailyReportFormSchema,
} from './project-daily-report-schema';
import {
  projectDailyReportCommand,
  sameProjectDailyReportTarget,
  sameProjectDailyReportForm,
} from './project-daily-report-model';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identitySchema = z
  .object({ projectId: z.uuid(), key: z.uuid() })
  .strict();
const reviewSchema = identitySchema
  .extend({
    supported: z.literal(true),
    target: projectDailyReportTargetSchema,
    values: projectDailyReportFormSchema,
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
      !!projectDailyReportCommand(view.projectId, view.target, view.values),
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

export type ProjectDailyReportCancellationIdentity = z.infer<
  typeof identitySchema
>;
export type ProjectDailyReportCancellationReview = z.infer<typeof reviewSchema>;
export type ProjectDailyReportCancellationHistory = z.infer<
  typeof historySchema
>['history'];
export type ProjectDailyReportCancellationSession = {
  readonly view: ProjectDailyReportCancellationReview;
  readonly unconfirmed: boolean;
  cancel: () => Promise<void>;
  reinspect: () => Promise<void>;
};
type Channel = ReturnType<typeof openProjectDailyReportCancellationChannel>;
const unavailable =
  'The original daily report could not be verified. It remains retained; reopen its saved review.';

/** A row identifies what to inspect; its phase, error and markers never grant
 * cancellation. Only the dedicated native response can prove it was unsent. */
export function projectDailyReportCancellationIdentity(
  row: PhoneRow,
): ProjectDailyReportCancellationIdentity | null {
  if (row.kind !== 'site' || row.input.operation !== 'site_report') return null;
  const target = projectDailyReportTargetSchema.safeParse(row.input.target);
  if (!target.success) return null;
  const parsed = identitySchema.safeParse({
    projectId: row.input.projectId,
    key: row.key,
  });
  return parsed.success ? parsed.data : null;
}

function decodeReview(
  reply: unknown,
  identity: ProjectDailyReportCancellationIdentity,
): ProjectDailyReportCancellationReview {
  const parsed = reviewSchema.safeParse(reply);
  if (
    !parsed.success ||
    parsed.data.projectId !== identity.projectId ||
    parsed.data.key !== identity.key
  )
    throw Error(unavailable);
  return parsed.data;
}

export async function openProjectDailyReportCancellation(
  identity: ProjectDailyReportCancellationIdentity,
  channel: Channel = openProjectDailyReportCancellationChannel(),
): Promise<ProjectDailyReportCancellationSession> {
  const pinned = identitySchema.parse(identity);
  let current = decodeReview(
    await channel.exchange({ action: 'inspect', ...pinned }),
    pinned,
  );
  let serial: Promise<void> = Promise.resolve();
  let unconfirmed = false;
  let request:
    | (ProjectDailyReportCancellationIdentity & {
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
  const sameOriginal = (next: ProjectDailyReportCancellationReview) =>
    sameProjectDailyReportTarget(next.target, current.target) &&
    sameProjectDailyReportForm(next.values, current.values);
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
              'Native storage has not proved this daily report was never sent. It remains held for receipt review.',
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
        // terminal archive, or that the exact original daily report is still active
        // with a fresh cancellation grant. It never submits another daily report.
        current = next;
        request = undefined;
        unconfirmed = false;
      }),
  };
}

/** History remains discoverable after a reporting phase changes. Native validates
 * each archive and current project read authority before returning its text. */
export function openProjectDailyReportCancellationHistory(
  channel: Channel = openProjectDailyReportCancellationChannel(),
) {
  return {
    read: async (
      cursor?: string,
    ): Promise<ProjectDailyReportCancellationHistory> => {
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
          'Earlier cancelled daily reports could not be verified. Their saved copies remain on this phone.',
        );
      return parsed.data.history;
    },
  };
}
