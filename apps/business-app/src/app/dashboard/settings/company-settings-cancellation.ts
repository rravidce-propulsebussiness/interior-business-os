import { z } from 'zod';
import {
  openCompanySettingsCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  companySettingsTargetSchema,
  companySettingsFormSchema,
  companySettingsSourceKeySchema,
} from './company-settings-schema';
import { companySettingsAttachmentsSchema } from './company-settings-native';
import {
  companySettingsOriginal,
  sameCompanySettingsTarget,
  sameCompanySettingsForm,
} from './company-settings-model';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identitySchema = z
  .object({
    organizationId: z.uuid(),
    sourceKey: companySettingsSourceKeySchema,
    key: z.uuid(),
  })
  .strict();
const reviewSchema = identitySchema
  .extend({
    supported: z.literal(true),
    target: companySettingsTargetSchema,
    values: companySettingsFormSchema,
    attachments: companySettingsAttachmentsSchema,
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
      view.sourceKey === view.target.key &&
      (view.target.section === 'branding' ||
        Object.keys(view.attachments).length === 0) &&
      Object.values(view.attachments).every(
        (file) => file.complete && file.preparedHash !== null,
      ) &&
      !!companySettingsOriginal(view.organizationId, view.target, view.values),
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

export type CompanySettingsCancellationIdentity = z.infer<
  typeof identitySchema
>;
export type CompanySettingsCancellationReview = z.infer<typeof reviewSchema>;
export type CompanySettingsCancellationHistory = z.infer<
  typeof historySchema
>['history'];
export type CompanySettingsCancellationSession = {
  readonly view: CompanySettingsCancellationReview;
  readonly unconfirmed: boolean;
  cancel: () => Promise<void>;
  reinspect: () => Promise<void>;
};
type Channel = ReturnType<typeof openCompanySettingsCancellationChannel>;
const unavailable =
  'The original settings change could not be verified. It remains retained; reopen its saved review.';

/** A row identifies what to inspect; its phase, error and markers never grant
 * cancellation. Only the dedicated native response can prove it was unsent. */
export function companySettingsCancellationIdentity(
  row: PhoneRow,
): CompanySettingsCancellationIdentity | null {
  if (row.kind !== 'record' || row.input.operation !== 'settings_save')
    return null;
  const target = companySettingsTargetSchema.safeParse(row.input.target);
  if (!target.success) return null;
  const parsed = identitySchema.safeParse({
    organizationId: row.input.organizationId,
    sourceKey: target.data.key,
    key: row.key,
  });
  return parsed.success ? parsed.data : null;
}

function decodeReview(
  reply: unknown,
  identity: CompanySettingsCancellationIdentity,
): CompanySettingsCancellationReview {
  const parsed = reviewSchema.safeParse(reply);
  if (
    !parsed.success ||
    parsed.data.organizationId !== identity.organizationId ||
    parsed.data.sourceKey !== identity.sourceKey ||
    parsed.data.key !== identity.key
  )
    throw Error(unavailable);
  return parsed.data;
}

export async function openCompanySettingsCancellation(
  identity: CompanySettingsCancellationIdentity,
  channel: Channel = openCompanySettingsCancellationChannel(),
): Promise<CompanySettingsCancellationSession> {
  const pinned = identitySchema.parse(identity);
  let current = decodeReview(
    await channel.exchange({ action: 'inspect', ...pinned }),
    pinned,
  );
  let serial: Promise<void> = Promise.resolve();
  let unconfirmed = false;
  let request:
    | (CompanySettingsCancellationIdentity & {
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
  const sameOriginal = (next: CompanySettingsCancellationReview) =>
    sameCompanySettingsTarget(next.target, current.target) &&
    sameCompanySettingsForm(next.values, current.values) &&
    JSON.stringify(next.attachments) === JSON.stringify(current.attachments);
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
              'Native storage has not proved this settings change was never sent. It remains held for receipt review.',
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
        // terminal archive, or that the exact original settings change is still active
        // with a fresh cancellation grant. It never submits another settings change.
        current = next;
        request = undefined;
        unconfirmed = false;
      }),
  };
}

/** History remains discoverable after a settings source disappears. Native validates
 * each archive and current section read authority before returning its text. */
export function openCompanySettingsCancellationHistory(
  channel: Channel = openCompanySettingsCancellationChannel(),
) {
  return {
    read: async (
      cursor?: string,
    ): Promise<CompanySettingsCancellationHistory> => {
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
          'Earlier cancelled settings changes could not be verified. Their saved copies remain on this phone.',
        );
      return parsed.data.history;
    },
  };
}
