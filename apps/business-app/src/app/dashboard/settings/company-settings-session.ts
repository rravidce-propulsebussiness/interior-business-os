import { z } from 'zod';
import {
  openCompanySettingsChannel,
  openCompanySettingsAttachmentChannel,
} from '../phone-editor';
import { photoDataUrl } from '../commercial/branding-image';
import {
  companySettingsFormSchema,
  companySettingsRawFormSchema,
  companySettingsFormSchemas,
  companySettingsSectionForKey,
} from './company-settings-schema';
import {
  companySettingsCommand,
  companySettingsOriginal,
  sameCompanySettingsForm,
  sameCompanySettingsTarget,
} from './company-settings-model';
import {
  companySettingsCursorSchema,
  companySettingsHistorySchema,
  companySettingsIdentitySchema,
  companySettingsImageFieldSchema,
  companySettingsSavedSchema,
  decodeCompanySettingsView,
} from './company-settings-native';
import {
  COMPANY_SETTINGS_CHUNK,
  companySettingsDigest,
  companySettingsImageFile,
  companySettingsImagePart,
  readCompanySettingsImage,
} from './company-settings-attachment';
import {
  COMPANY_SETTINGS_IMAGE_FIELDS,
  type CompanySettingsAttachment,
  type CompanySettingsBrandingForm,
  type CompanySettingsForm,
  type CompanySettingsImageField,
  type CompanySettingsTarget,
  type CompanySettingsView,
} from './company-settings-types';
type Channel = ReturnType<typeof openCompanySettingsChannel>;
export type CompanySettingsHistory = z.infer<
  typeof companySettingsHistorySchema
>['history'];
export type CompanySettingsSaved = z.infer<
  typeof companySettingsSavedSchema
>['saved'];
export type CompanySettingsSession = {
  readonly view: CompanySettingsView;
  save: (values: CompanySettingsForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<CompanySettingsHistory>;
  importImage: (
    field: CompanySettingsImageField,
    file: File,
    values: CompanySettingsBrandingForm,
  ) => Promise<void>;
  prepareImage: (field: CompanySettingsImageField) => Promise<void>;
  clearImage: (field: CompanySettingsImageField) => Promise<void>;
};
export async function readCompanySettingsHistory(
  organizationId: string,
  key: string,
  cursor = '',
  channel: Channel = openCompanySettingsChannel(),
): Promise<CompanySettingsHistory> {
  const identity = companySettingsIdentitySchema.parse({ organizationId, key });
  const page = cursor ? companySettingsCursorSchema.parse(cursor) : undefined;
  const p = companySettingsHistorySchema.safeParse(
    await channel.exchange({
      action: 'history',
      ...identity,
      ...(page === undefined ? {} : { cursor: page }),
    }),
  );
  if (
    !p.success ||
    p.data.organizationId !== organizationId ||
    p.data.key !== key ||
    new Set(p.data.history.items.map((item) => item.id)).size !==
      p.data.history.items.length ||
    p.data.history.items.some(
      (item) =>
        item.target.key !== key ||
        !companySettingsFormSchemas[item.target.section].safeParse(item.values)
          .success ||
        (item.target.section !== 'branding' &&
          Object.keys(item.attachments).length > 0) ||
        (item.status !== 'draft' &&
          (!companySettingsOriginal(organizationId, item.target, item.values) ||
            Object.values(item.attachments).some(
              (file) => !file.complete || !file.preparedHash,
            ))),
    )
  )
    throw Error(
      'Earlier settings could not be confirmed. Their original values and images remain retained.',
    );
  return p.data.history;
}
export function openCompanySettingsSaved(
  channel: Channel = openCompanySettingsChannel(),
) {
  return {
    read: async (cursor?: string): Promise<CompanySettingsSaved> => {
      const page =
        cursor === undefined
          ? undefined
          : companySettingsCursorSchema.parse(cursor);
      const p = companySettingsSavedSchema.safeParse(
        await channel.exchange({
          action: 'list',
          ...(page === undefined ? {} : { cursor: page }),
        }),
      );
      if (
        !p.success ||
        new Set(
          p.data.saved.items.map(
            (item) => item.organizationId + ':' + item.key,
          ),
        ).size !== p.data.saved.items.length ||
        p.data.saved.items.some(
          (item) => companySettingsSectionForKey(item.key) !== item.section,
        )
      )
        throw Error(
          'Saved settings could not be confirmed. Original copies remain on this phone.',
        );
      return p.data.saved;
    },
  };
}
const partReplySchema = companySettingsIdentitySchema
  .extend({
    supported: z.literal(true),
    field: companySettingsImageFieldSchema,
    upload: z.uuid(),
    part: z.number().int().min(0).max(61),
    bytes: z.number().int().min(1).max(12000000),
    complete: z.boolean(),
  })
  .strict();
const imageLimits = {
  logoDataUri: 130000,
  coverImageDataUri: 62000,
  detailImageDataUri: 39000,
  materialsImageDataUri: 42000,
} as const;
const sameFile = (a: CompanySettingsAttachment, b: CompanySettingsAttachment) =>
  a.key === b.key &&
  a.name === b.name &&
  a.mime === b.mime &&
  a.byteSize === b.byteSize &&
  a.sha256 === b.sha256;
export async function openCompanySettingsSession(
  organizationId: string,
  key: string,
  channel: Channel = openCompanySettingsChannel(),
  options: { attachment?: Channel; prepare?: typeof photoDataUrl } = {},
): Promise<CompanySettingsSession> {
  const identity = companySettingsIdentitySchema.parse({ organizationId, key });
  let current = decodeCompanySettingsView(
    await channel.exchange({ action: 'read', ...identity }),
    identity,
  );
  const reviewed =
      current.currentTarget && structuredClone(current.currentTarget),
    seed = structuredClone(current.currentValues);
  let failed = false,
    serial: Promise<void> = Promise.resolve();
  let submission: string | undefined,
    restart: string | undefined,
    fresh: string | undefined;
  let attachmentChannel = options.attachment;
  const images = () =>
    (attachmentChannel ??= openCompanySettingsAttachmentChannel());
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
      !reviewed ||
      !current.currentTarget ||
      !sameCompanySettingsTarget(current.target, reviewed) ||
      !sameCompanySettingsTarget(current.currentTarget, reviewed)
    )
      throw Error(
        'These settings await review or confirmation. Reopen their exact saved source before editing.',
      );
    return reviewed;
  };
  const mutate = async (
    target: CompanySettingsTarget,
    request: Record<string, unknown>,
    valid: (next: CompanySettingsView) => boolean,
    transport = channel,
    proof = true,
  ) => {
    try {
      const next = decodeCompanySettingsView(
        await transport.exchange({
          ...identity,
          ...(proof ? { target, token: current.token } : {}),
          ...request,
        }),
        identity,
      );
      if (!valid(next))
        throw Error(
          'The settings save was not confirmed. Review its retained copy before another change.',
        );
      current = next;
      notify();
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const matches = (
    next: CompanySettingsView,
    target: CompanySettingsTarget,
    values: CompanySettingsForm,
  ) =>
    next.status === 'draft' &&
    sameCompanySettingsTarget(next.target, target) &&
    sameCompanySettingsForm(next.values, values);
  const save = async (values: CompanySettingsForm) => {
    const target = writable();
    const pinned = companySettingsFormSchemas[target.section].parse(
      companySettingsRawFormSchema.parse(values),
    );
    if (sameCompanySettingsForm(current.values, pinned)) return;
    const original = current.values ?? current.currentValues;
    if (
      target.section === 'branding' &&
      (!original ||
        COMPANY_SETTINGS_IMAGE_FIELDS.some(
          (field) =>
            (pinned as CompanySettingsBrandingForm)[field] !==
            (original as CompanySettingsBrandingForm)[field],
        ))
    )
      throw Error(
        'Use the retained original image controls to replace or clear a branding image.',
      );
    const attachments = JSON.stringify(current.attachments);
    await mutate(
      target,
      { action: 'save', values: pinned },
      (next) =>
        matches(next, target, pinned) &&
        JSON.stringify(next.attachments) === attachments,
    );
  };
  const start = async (isFresh: boolean) => {
    if (
      failed ||
      !reviewed ||
      !seed ||
      !current.currentTarget ||
      !sameCompanySettingsTarget(reviewed, current.currentTarget) ||
      (isFresh
        ? !current.canStartFresh || current.status !== 'draft'
        : !current.canStartCurrent || current.status !== 'done')
    )
      throw Error(
        'Review the current settings before starting another saved choice.',
      );
    if (isFresh) fresh ??= crypto.randomUUID();
    else restart ??= crypto.randomUUID();
    await mutate(
      reviewed,
      {
        action: isFresh ? 'startFresh' : 'start',
        restart: isFresh ? fresh : restart,
        values: seed,
      },
      (next) =>
        matches(next, reviewed, seed) &&
        next.submissionId === null &&
        next.receipt === null &&
        Object.keys(next.attachments).length === 0,
    );
  };
  const branding = () => {
    const target = writable(),
      values = current.values ?? current.currentValues;
    if (target.section !== 'branding' || !values)
      throw Error(
        'Open the current quotation branding before preparing an image.',
      );
    return {
      target,
      values: companySettingsFormSchemas.branding.parse(values),
    };
  };
  const sameOtherImages = (
    next: CompanySettingsView,
    field: CompanySettingsImageField,
    before: CompanySettingsView['attachments'],
  ) =>
    COMPANY_SETTINGS_IMAGE_FIELDS.filter((other) => other !== field).every(
      (other) =>
        JSON.stringify(next.attachments[other]) ===
        JSON.stringify(before[other]),
    );
  const importImage = async (
    field: CompanySettingsImageField,
    file: File,
    raw: CompanySettingsBrandingForm,
  ) => {
    companySettingsImageFieldSchema.parse(field);
    const { target, values: before } = branding();
    const values = companySettingsFormSchemas.branding.parse(
      companySettingsFormSchema.parse(raw),
    );
    if (
      COMPANY_SETTINGS_IMAGE_FIELDS.some(
        (image) => before[image] !== values[image],
      )
    )
      throw Error(
        'Save other branding text without changing prepared image fields.',
      );
    const incoming = await companySettingsImageFile(file),
      old = current.attachments[field];
    if (
      old &&
      old.sha256 === incoming.sha256 &&
      old.name === incoming.name &&
      old.mime === incoming.mime &&
      old.byteSize === incoming.byteSize
    )
      incoming.key = old.key;
    const all = structuredClone(current.attachments),
      transport = images();
    await mutate(
      target,
      {
        action: 'begin',
        field,
        upload: incoming.key,
        name: incoming.name,
        mime: incoming.mime,
        byteSize: incoming.byteSize,
        sha256: incoming.sha256,
        values,
      },
      (next) =>
        matches(next, target, values) &&
        !!next.attachments[field] &&
        sameFile(next.attachments[field]!, incoming) &&
        sameOtherImages(next, field, all),
      transport,
    );
    try {
      const retained = current.attachments[field]!;
      for (
        let start = retained.bytes;
        start < retained.byteSize;
        start += COMPANY_SETTINGS_CHUNK
      ) {
        const part = start / COMPANY_SETTINGS_CHUNK;
        const reply = partReplySchema.safeParse(
          await transport.exchange({
            action: 'part',
            ...identity,
            field,
            upload: retained.key,
            part,
            data: await companySettingsImagePart(file, part),
          }),
        );
        if (
          !reply.success ||
          reply.data.organizationId !== organizationId ||
          reply.data.key !== key ||
          reply.data.field !== field ||
          reply.data.upload !== retained.key ||
          reply.data.part !== part ||
          reply.data.bytes !==
            Math.min(start + COMPANY_SETTINGS_CHUNK, retained.byteSize) ||
          reply.data.complete
        )
          throw Error(
            'Image import was not confirmed. Its saved bytes remain retained; reopen and reselect the same original file.',
          );
      }
      await mutate(
        target,
        { action: 'seal', field, upload: retained.key },
        (next) =>
          matches(next, target, values) &&
          !!next.attachments[field] &&
          sameFile(next.attachments[field]!, incoming) &&
          next.attachments[field]!.complete &&
          next.attachments[field]!.bytes === incoming.byteSize &&
          sameOtherImages(next, field, all),
        transport,
        false,
      );
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const prepareImage = async (field: CompanySettingsImageField) => {
    companySettingsImageFieldSchema.parse(field);
    const { target, values } = branding(),
      retained = current.attachments[field];
    if (!retained?.complete)
      throw Error(
        'Finish retaining the original image before preparing its quotation copy.',
      );
    const all = structuredClone(current.attachments),
      transport = images();
    const file = await readCompanySettingsImage(
      identity,
      field,
      retained,
      undefined,
      transport,
    );
    const prepared = await (options.prepare ?? photoDataUrl)(
      file,
      imageLimits[field],
    );
    const nextValues = companySettingsFormSchemas.branding.parse({
      ...values,
      [field]: prepared,
    });
    const expected = await companySettingsDigest(
      new TextEncoder().encode(prepared).buffer,
    );
    await mutate(
      target,
      { action: 'prepare', field, upload: retained.key, values: nextValues },
      (next) =>
        matches(next, target, nextValues) &&
        !!next.attachments[field] &&
        sameFile(next.attachments[field]!, retained) &&
        next.attachments[field]!.complete &&
        next.attachments[field]!.preparedHash === expected &&
        sameOtherImages(next, field, all),
      transport,
    );
  };
  const clearImage = async (field: CompanySettingsImageField) => {
    companySettingsImageFieldSchema.parse(field);
    const first = branding();
    await save(first.values);
    const { target, values } = branding(),
      all = structuredClone(current.attachments),
      nextValues = { ...values, [field]: '' };
    await mutate(
      target,
      {
        action: 'clear',
        field,
        upload: all[field]?.key ?? null,
        values: nextValues,
      },
      (next) =>
        matches(next, target, nextValues) &&
        !next.attachments[field] &&
        sameOtherImages(next, field, all),
      images(),
    );
  };
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const pinned = companySettingsFormSchema.parse(structuredClone(values));
      return run(() => save(pinned));
    },
    submit: () =>
      run(async () => {
        const target = writable(),
          values = current.values && structuredClone(current.values),
          files = JSON.stringify(current.attachments);
        if (
          !current.canSubmit ||
          !values ||
          !companySettingsCommand(organizationId, target, values)
        )
          throw Error(
            'Save complete settings and prepare every selected image before queueing.',
          );
        submission ??= crypto.randomUUID();
        await mutate(
          target,
          { action: 'submit', submission },
          (next) =>
            next.status === 'pending' &&
            next.submissionId === submission &&
            sameCompanySettingsTarget(next.target, target) &&
            sameCompanySettingsForm(next.values, values) &&
            JSON.stringify(next.attachments) === files,
        );
      }),
    startCurrent: () => run(() => start(false)),
    startFresh: () => run(() => start(true)),
    history: (cursor) =>
      run(() =>
        readCompanySettingsHistory(organizationId, key, cursor, channel),
      ),
    checkReceipt: () =>
      run(async () => {
        if (
          !current.submissionId ||
          !current.values ||
          !['sending', 'review'].includes(current.status)
        )
          throw Error(
            'Open the original unconfirmed settings before checking their receipt.',
          );
        const old = current,
          reply = await channel.exchange({
            action: 'checkReceipt',
            ...identity,
            token: current.token,
          });
        const next = decodeCompanySettingsView(reply, identity);
        if (
          (reply as Record<string, unknown>).receiptRequested !== true ||
          next.submissionId !== old.submissionId ||
          !sameCompanySettingsTarget(next.target, old.target) ||
          !sameCompanySettingsForm(next.values, old.values) ||
          JSON.stringify(next.attachments) !== JSON.stringify(old.attachments)
        )
          throw Error(
            'The original receipt could not be confirmed. Its settings remain held.',
          );
        current = next;
        notify();
      }),
    importImage: (field, file, values) => {
      const pinned = companySettingsFormSchemas.branding.parse(
        structuredClone(values),
      );
      return run(() => importImage(field, file, pinned));
    },
    prepareImage: (field) => run(() => prepareImage(field)),
    clearImage: (field) => run(() => clearImage(field)),
  };
}
