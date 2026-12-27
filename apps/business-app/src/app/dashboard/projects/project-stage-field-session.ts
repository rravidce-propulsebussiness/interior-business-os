import { z } from 'zod';
import {
  openProjectStageFieldAttachmentChannel,
  openProjectStageFieldChannel,
} from '../phone-editor';
import {
  projectStageFieldCommand,
  projectStageFieldOriginal,
  sameProjectStageFieldEvidence,
  sameProjectStageFieldForm,
  sameProjectStageFieldPhoto,
  sameProjectStageFieldTarget,
  type ProjectStageFieldAttachment,
  type ProjectStageFieldView,
} from './project-stage-field-model';
import {
  projectStageFieldFormSchema,
  projectStageFieldUsesPhoto,
} from './project-stage-field-schema';
import type {
  ProjectStageFieldForm,
  ProjectStageFieldTarget,
  ProjectStageFieldKind,
} from './project-stage-field-types';
import {
  decodeProjectStageFieldView,
  projectStageFieldCursorSchema,
  projectStageFieldHistorySchema,
  projectStageFieldIdentitySchema,
  projectStageFieldSavedSchema,
} from './project-stage-field-native';
import {
  PROJECT_STAGE_FIELD_CHUNK,
  projectStageFieldFile,
  projectStageFieldFilePart,
  readProjectStageFieldAttachment,
} from './project-stage-field-attachment';

type Channel = ReturnType<typeof openProjectStageFieldChannel>;
type AttachmentChannel = ReturnType<
  typeof openProjectStageFieldAttachmentChannel
>;
export type ProjectStageFieldHistory = z.infer<
  typeof projectStageFieldHistorySchema
>['history'];
export type ProjectStageFieldSaved = z.infer<
  typeof projectStageFieldSavedSchema
>['saved'];
export type ProjectStageFieldSession = {
  readonly view: ProjectStageFieldView;
  save: (values: ProjectStageFieldForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  importPhoto: (file: File, values: ProjectStageFieldForm) => Promise<void>;
  readPhoto: (
    attachment: ProjectStageFieldAttachment,
    archive?: string,
  ) => Promise<File>;
  history: (cursor?: string) => Promise<ProjectStageFieldHistory>;
  checkReceipt: () => Promise<void>;
};
export { newProjectStageFieldForm } from './project-stage-field-schema';

export async function readProjectStageFieldHistory(
  projectId: string,
  stageId: string,
  kind: ProjectStageFieldKind,
  index: number,
  cursor = '',
  channel: Channel = openProjectStageFieldChannel(),
): Promise<ProjectStageFieldHistory> {
  const identity = projectStageFieldIdentitySchema.parse({
    projectId,
    stageId,
    kind,
    index,
  });
  const page = cursor ? projectStageFieldCursorSchema.parse(cursor) : undefined;
  const parsed = projectStageFieldHistorySchema.safeParse(
    await channel.exchange({
      action: 'history',
      ...identity,
      ...(page === undefined ? {} : { cursor: page }),
    }),
  );
  if (
    !parsed.success ||
    parsed.data.projectId !== projectId ||
    parsed.data.stageId !== stageId ||
    parsed.data.kind !== kind ||
    parsed.data.index !== index ||
    parsed.data.history.items.some(
      (copy) =>
        copy.target.stageId !== stageId ||
        copy.target.kind !== kind ||
        copy.target.index !== index ||
        (copy.status !== 'draft' &&
          !projectStageFieldOriginal(projectId, copy.target, copy.values)),
    ) ||
    new Set(parsed.data.history.items.map((copy) => copy.id)).size !==
      parsed.data.history.items.length
  )
    throw Error(
      'Earlier field commands could not be confirmed. Their original text and evidence remain retained.',
    );
  return parsed.data.history;
}
export function openProjectStageFieldSaved(
  channel: Channel = openProjectStageFieldChannel(),
) {
  return {
    read: async (cursor?: string): Promise<ProjectStageFieldSaved> => {
      const page =
        cursor === undefined
          ? undefined
          : projectStageFieldCursorSchema.parse(cursor);
      const parsed = projectStageFieldSavedSchema.safeParse(
        await channel.exchange({
          action: 'list',
          ...(page === undefined ? {} : { cursor: page }),
        }),
      );
      if (
        !parsed.success ||
        new Set(
          parsed.data.saved.items.map(
            (item) =>
              item.projectId +
              ':' +
              item.stageId +
              ':' +
              item.kind +
              ':' +
              item.index,
          ),
        ).size !== parsed.data.saved.items.length
      )
        throw Error(
          'Saved field commands could not be confirmed. Their original text and photographs remain retained.',
        );
      return parsed.data.saved;
    },
  };
}
const partSchema = projectStageFieldIdentitySchema
  .extend({
    supported: z.literal(true),
    upload: z.uuid(),
    part: z.number().int().min(0).max(42),
    bytes: z.number().int().min(1).max(8388608),
    complete: z.boolean(),
  })
  .strict();

/** One source slot retains the raw field work and immutable submitted command.
 * Native storage alone owns dispatch, attachment bytes and exact receipts. */
export async function openProjectStageFieldSession(
  projectId: string,
  stageId: string,
  kind: ProjectStageFieldKind,
  index: number,
  channel: Channel = openProjectStageFieldChannel(),
  attachmentChannel: AttachmentChannel = openProjectStageFieldAttachmentChannel(),
): Promise<ProjectStageFieldSession> {
  const identity = projectStageFieldIdentitySchema.parse({
    projectId,
    stageId,
    kind,
    index,
  });
  let current = decodeProjectStageFieldView(
    await channel.exchange({ action: 'read', ...identity }),
    identity,
  );
  const reviewedTarget =
    current.currentTarget && structuredClone(current.currentTarget);
  const reviewedValues = structuredClone(current.currentValues);
  let failed = false;
  let serial: Promise<void> = Promise.resolve();
  let submission: string | undefined;
  let restart: string | undefined;
  let fresh: string | undefined;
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
      !sameProjectStageFieldTarget(current.target, reviewedTarget) ||
      !sameProjectStageFieldTarget(current.currentTarget, reviewedTarget)
    )
      throw Error(
        'This field command is retained for review or awaits confirmation. Reopen its exact saved source before editing.',
      );
    return reviewedTarget;
  };
  const mutate = async (
    target: ProjectStageFieldTarget,
    request: Record<string, unknown>,
    valid: (next: ProjectStageFieldView) => boolean,
    transport = channel,
  ) => {
    try {
      const next = decodeProjectStageFieldView(
        await transport.exchange({
          ...identity,
          target,
          token: current.token,
          ...request,
        }),
        identity,
      );
      if (!valid(next))
        throw Error(
          'The field save was not confirmed. Review its retained text and photograph before another change.',
        );
      current = next;
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const sameDraft = (
    next: ProjectStageFieldView,
    target: ProjectStageFieldTarget,
    values: ProjectStageFieldForm,
  ) =>
    next.status === 'draft' &&
    !next.conflict &&
    sameProjectStageFieldForm(next.values, values) &&
    sameProjectStageFieldTarget(next.target, target) &&
    !!next.currentTarget &&
    sameProjectStageFieldTarget(next.currentTarget, target);
  const start = (freshCopy: boolean) =>
    run(async () => {
      if (
        failed ||
        !reviewedTarget ||
        !current.currentTarget ||
        !sameProjectStageFieldTarget(current.currentTarget, reviewedTarget) ||
        current.status !== (freshCopy ? 'draft' : 'done') ||
        !(freshCopy ? current.canStartFresh : current.canStartCurrent)
      )
        throw Error(
          'Review the current field work, order and evidence before starting another field command.',
        );
      const id = freshCopy
        ? (fresh ??= crypto.randomUUID())
        : (restart ??= crypto.randomUUID());
      await mutate(
        reviewedTarget,
        {
          action: freshCopy ? 'startFresh' : 'start',
          restart: id,
          values: structuredClone(reviewedValues),
        },
        (next) =>
          sameDraft(next, reviewedTarget, structuredClone(reviewedValues)) &&
          next.attachment === null,
      );
      submission = undefined;
      notify();
    });
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const input = projectStageFieldFormSchema.parse(values);
      return run(async () => {
        const target = writable();
        const photo = input.photo;
        if (
          photo?.kind === 'upload' &&
          (!current.attachment ||
            !sameProjectStageFieldEvidence(photo, current.attachment.photo))
        )
          throw Error(
            'Choose and retain the original photograph through its dedicated import before saving this selection.',
          );
        if (
          projectStageFieldUsesPhoto(target, input.action) &&
          photo?.kind === 'existing' &&
          !current.photos.some((candidate) =>
            sameProjectStageFieldPhoto(candidate, photo),
          )
        )
          throw Error(
            'That exact project photograph is no longer current. Review the original evidence before choosing again.',
          );
        await mutate(target, { action: 'save', values: input }, (next) =>
          sameDraft(next, target, input),
        );
        notify();
      });
    },
    submit: () =>
      run(async () => {
        const target = writable();
        const original = current.values;
        const command =
          original && projectStageFieldCommand(projectId, target, original);
        if (
          !current.canSubmit ||
          !command ||
          !current.actions.includes(command.values.action)
        )
          throw Error(
            'Save an allowed field action and its required raw fields and evidence before queueing.',
          );
        submission ??= crypto.randomUUID();
        await mutate(
          target,
          { action: 'submit', submission },
          (next) =>
            ['pending', 'sending', 'review', 'done'].includes(next.status) &&
            next.submissionId === submission &&
            sameProjectStageFieldForm(next.values, original) &&
            sameProjectStageFieldTarget(next.target, target),
        );
        notify();
      }),
    startCurrent: () => start(false),
    startFresh: () => start(true),
    history: (cursor = '') =>
      run(() =>
        readProjectStageFieldHistory(
          projectId,
          stageId,
          kind,
          index,
          cursor,
          channel,
        ),
      ),
    checkReceipt: () =>
      run(async () => {
        if (
          !['sending', 'review'].includes(current.status) ||
          !current.submissionId ||
          !current.values
        )
          throw Error(
            'Only an uncertain submitted field command can check its original receipt.',
          );
        const reply = await channel.exchange({
          action: 'checkReceipt',
          ...identity,
          token: current.token,
        });
        const next = decodeProjectStageFieldView(reply, identity);
        if (
          (reply as { receiptRequested?: unknown }).receiptRequested !== true ||
          next.submissionId !== current.submissionId ||
          !sameProjectStageFieldTarget(next.target, current.target) ||
          !sameProjectStageFieldForm(next.values, current.values)
        )
          throw Error(
            'The original field receipt lookup was not confirmed. The work and photograph remain retained.',
          );
        current = next;
        notify();
      }),
    readPhoto: (attachment, archive) =>
      run(() =>
        readProjectStageFieldAttachment(
          identity,
          attachment,
          archive,
          attachmentChannel,
        ),
      ),
    importPhoto: (file, values) => {
      const input = projectStageFieldFormSchema.parse(values);
      return run(async () => {
        const target = writable();
        if (!current.canUpload)
          throw Error(
            'Current field photo upload access is required. The earlier selected evidence remains saved.',
          );
        const chosen = await projectStageFieldFile(file);
        const form = { ...input, photo: chosen.photo };
        const previous = current.attachment;
        const same =
          previous &&
          previous.name === chosen.name &&
          sameProjectStageFieldEvidence(previous.photo, chosen.photo);
        const upload = same ? previous.key : crypto.randomUUID();
        await mutate(
          target,
          { action: 'begin', upload, name: chosen.name, values: form },
          (next) =>
            sameDraft(next, target, form) &&
            next.attachment?.key === upload &&
            next.attachment.name === chosen.name,
          attachmentChannel,
        );
        notify();
        try {
          const retained = current.attachment!;
          if (!retained.complete) {
            for (
              let start = retained.bytes;
              start < chosen.photo.byteSize;
              start += PROJECT_STAGE_FIELD_CHUNK
            ) {
              const part = start / PROJECT_STAGE_FIELD_CHUNK;
              const data = await projectStageFieldFilePart(file, part);
              const parsed = partSchema.safeParse(
                await attachmentChannel.exchange({
                  action: 'part',
                  ...identity,
                  upload,
                  part,
                  data,
                }),
              );
              const expected = Math.min(
                chosen.photo.byteSize,
                start + PROJECT_STAGE_FIELD_CHUNK,
              );
              if (
                !parsed.success ||
                parsed.data.projectId !== projectId ||
                parsed.data.stageId !== stageId ||
                parsed.data.kind !== kind ||
                parsed.data.index !== index ||
                parsed.data.upload !== upload ||
                parsed.data.part !== part ||
                parsed.data.bytes !== expected ||
                (parsed.data.complete && expected !== chosen.photo.byteSize)
              )
                throw Error(
                  'The photograph chunk was not confirmed. Reselect this same file after reviewing its retained copy.',
                );
              current = {
                ...current,
                canSubmit: false,
                attachment: { ...retained, bytes: expected, complete: false },
              };
            }
            const sealed = decodeProjectStageFieldView(
              await attachmentChannel.exchange({
                action: 'seal',
                ...identity,
                upload,
              }),
              identity,
            );
            if (
              !sameDraft(sealed, target, form) ||
              sealed.attachment?.key !== upload ||
              !sealed.attachment.complete ||
              sealed.attachment.name !== chosen.name
            )
              throw Error(
                'The complete photograph was not confirmed. Its retained chunks remain on this phone.',
              );
            current = sealed;
          }
          notify();
        } catch (error) {
          failed = true;
          throw error;
        }
      });
    },
  };
}
