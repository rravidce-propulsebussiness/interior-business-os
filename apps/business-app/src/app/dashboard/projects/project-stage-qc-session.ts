import { z } from 'zod';
import {
  openProjectStageQcAttachmentChannel,
  openProjectStageQcChannel,
} from '../phone-editor';
import {
  projectStageQcCommand,
  sameProjectStageQcEvidence,
  sameProjectStageQcForm,
  sameProjectStageQcPhoto,
  sameProjectStageQcTarget,
  type ProjectStageQcAttachment,
  type ProjectStageQcView,
} from './project-stage-qc-model';
import { projectStageQcFormSchema } from './project-stage-qc-schema';
import type {
  ProjectStageQcForm,
  ProjectStageQcTarget,
} from './project-stage-qc-types';
import {
  decodeProjectStageQcView,
  projectStageQcCursorSchema,
  projectStageQcHistorySchema,
  projectStageQcIdentitySchema,
  projectStageQcSavedSchema,
} from './project-stage-qc-native';
import {
  PROJECT_STAGE_QC_CHUNK,
  projectStageQcFile,
  projectStageQcFilePart,
  readProjectStageQcAttachment,
} from './project-stage-qc-attachment';

type Channel = ReturnType<typeof openProjectStageQcChannel>;
type AttachmentChannel = ReturnType<typeof openProjectStageQcAttachmentChannel>;
export type ProjectStageQcHistory = z.infer<
  typeof projectStageQcHistorySchema
>['history'];
export type ProjectStageQcSaved = z.infer<
  typeof projectStageQcSavedSchema
>['saved'];
export type ProjectStageQcSession = {
  readonly view: ProjectStageQcView;
  save: (values: ProjectStageQcForm) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: () => Promise<void>;
  startFresh: () => Promise<void>;
  importPhoto: (file: File, values: ProjectStageQcForm) => Promise<void>;
  readPhoto: (
    attachment: ProjectStageQcAttachment,
    archive?: string,
  ) => Promise<File>;
  history: (cursor?: string) => Promise<ProjectStageQcHistory>;
  checkReceipt: () => Promise<void>;
};
const blank = (): ProjectStageQcForm => ({
  decision: '',
  notes: '',
  onsite: false,
  photo: null,
});
export { blank as newProjectStageQcForm };

export async function readProjectStageQcHistory(
  projectId: string,
  stageId: string,
  index: number,
  cursor = '',
  channel: Channel = openProjectStageQcChannel(),
): Promise<ProjectStageQcHistory> {
  const identity = projectStageQcIdentitySchema.parse({
    projectId,
    stageId,
    index,
  });
  const page = cursor ? projectStageQcCursorSchema.parse(cursor) : undefined;
  const parsed = projectStageQcHistorySchema.safeParse(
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
    parsed.data.index !== index ||
    parsed.data.history.items.some(
      (copy) =>
        copy.target.stageId !== stageId ||
        copy.target.index !== index ||
        (copy.status !== 'draft' &&
          !projectStageQcCommand(projectId, copy.target, copy.values)),
    ) ||
    new Set(parsed.data.history.items.map((copy) => copy.id)).size !==
      parsed.data.history.items.length
  )
    throw Error(
      'Earlier QC findings could not be confirmed. Their original text and evidence remain retained.',
    );
  return parsed.data.history;
}
export function openProjectStageQcSaved(
  channel: Channel = openProjectStageQcChannel(),
) {
  return {
    read: async (cursor?: string): Promise<ProjectStageQcSaved> => {
      const page =
        cursor === undefined
          ? undefined
          : projectStageQcCursorSchema.parse(cursor);
      const parsed = projectStageQcSavedSchema.safeParse(
        await channel.exchange({
          action: 'list',
          ...(page === undefined ? {} : { cursor: page }),
        }),
      );
      if (
        !parsed.success ||
        new Set(
          parsed.data.saved.items.map(
            (item) => item.projectId + ':' + item.stageId + ':' + item.index,
          ),
        ).size !== parsed.data.saved.items.length
      )
        throw Error(
          'Saved QC findings could not be confirmed. Their original text and photographs remain retained.',
        );
      return parsed.data.saved;
    },
  };
}
const partSchema = projectStageQcIdentitySchema
  .extend({
    supported: z.literal(true),
    upload: z.uuid(),
    part: z.number().int().min(0).max(42),
    bytes: z.number().int().min(1).max(8388608),
    complete: z.boolean(),
  })
  .strict();

/** One source slot retains the raw inspection and immutable submitted command.
 * Native storage alone owns dispatch, attachment bytes and exact receipts. */
export async function openProjectStageQcSession(
  projectId: string,
  stageId: string,
  index: number,
  channel: Channel = openProjectStageQcChannel(),
  attachmentChannel: AttachmentChannel = openProjectStageQcAttachmentChannel(),
): Promise<ProjectStageQcSession> {
  const identity = projectStageQcIdentitySchema.parse({
    projectId,
    stageId,
    index,
  });
  let current = decodeProjectStageQcView(
    await channel.exchange({ action: 'read', ...identity }),
    identity,
  );
  const reviewedTarget =
    current.currentTarget && structuredClone(current.currentTarget);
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
      !sameProjectStageQcTarget(current.target, reviewedTarget) ||
      !sameProjectStageQcTarget(current.currentTarget, reviewedTarget)
    )
      throw Error(
        'This QC finding is retained for review or awaits confirmation. Reopen its exact saved source before editing.',
      );
    return reviewedTarget;
  };
  const mutate = async (
    target: ProjectStageQcTarget,
    request: Record<string, unknown>,
    valid: (next: ProjectStageQcView) => boolean,
    transport = channel,
  ) => {
    try {
      const next = decodeProjectStageQcView(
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
          'The QC save was not confirmed. Review its retained text and photograph before another change.',
        );
      current = next;
    } catch (error) {
      failed = true;
      throw error;
    }
  };
  const sameDraft = (
    next: ProjectStageQcView,
    target: ProjectStageQcTarget,
    values: ProjectStageQcForm,
  ) =>
    next.status === 'draft' &&
    !next.conflict &&
    sameProjectStageQcForm(next.values, values) &&
    sameProjectStageQcTarget(next.target, target) &&
    !!next.currentTarget &&
    sameProjectStageQcTarget(next.currentTarget, target);
  const start = (freshCopy: boolean) =>
    run(async () => {
      if (
        failed ||
        !reviewedTarget ||
        !current.currentTarget ||
        !sameProjectStageQcTarget(current.currentTarget, reviewedTarget) ||
        current.status !== (freshCopy ? 'draft' : 'done') ||
        !(freshCopy ? current.canStartFresh : current.canStartCurrent)
      )
        throw Error(
          'Review the current field check, QC order and evidence before starting another inspection.',
        );
      const id = freshCopy
        ? (fresh ??= crypto.randomUUID())
        : (restart ??= crypto.randomUUID());
      await mutate(
        reviewedTarget,
        {
          action: freshCopy ? 'startFresh' : 'start',
          restart: id,
          values: blank(),
        },
        (next) =>
          sameDraft(next, reviewedTarget, blank()) && next.attachment === null,
      );
      submission = undefined;
      notify();
    });
  return {
    get view() {
      return structuredClone(current);
    },
    save: (values) => {
      const input = projectStageQcFormSchema.parse(values);
      return run(async () => {
        const target = writable();
        const photo = input.photo;
        if (
          photo?.kind === 'upload' &&
          (!current.attachment ||
            !sameProjectStageQcEvidence(photo, current.attachment.photo))
        )
          throw Error(
            'Choose and retain the original photograph through its dedicated import before saving this selection.',
          );
        if (
          photo?.kind === 'existing' &&
          !current.photos.some((candidate) =>
            sameProjectStageQcPhoto(candidate, photo),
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
          original && projectStageQcCommand(projectId, target, original);
        if (
          !current.canSubmit ||
          !command ||
          !current.decisions.includes(command.values.decision)
        )
          throw Error(
            'Save an allowed QC decision, optional remarks, on-site confirmation and complete photograph before queueing.',
          );
        submission ??= crypto.randomUUID();
        await mutate(
          target,
          { action: 'submit', submission },
          (next) =>
            ['pending', 'sending', 'review', 'done'].includes(next.status) &&
            next.submissionId === submission &&
            sameProjectStageQcForm(next.values, original) &&
            sameProjectStageQcTarget(next.target, target),
        );
        notify();
      }),
    startCurrent: () => start(false),
    startFresh: () => start(true),
    history: (cursor = '') =>
      run(() =>
        readProjectStageQcHistory(projectId, stageId, index, cursor, channel),
      ),
    checkReceipt: () =>
      run(async () => {
        if (
          !['sending', 'review'].includes(current.status) ||
          !current.submissionId ||
          !current.values
        )
          throw Error(
            'Only an uncertain submitted QC finding can check its original receipt.',
          );
        const reply = await channel.exchange({
          action: 'checkReceipt',
          ...identity,
          token: current.token,
        });
        const next = decodeProjectStageQcView(reply, identity);
        if (
          (reply as { receiptRequested?: unknown }).receiptRequested !== true ||
          next.submissionId !== current.submissionId ||
          !sameProjectStageQcTarget(next.target, current.target) ||
          !sameProjectStageQcForm(next.values, current.values)
        )
          throw Error(
            'The original QC receipt lookup was not confirmed. The finding and photograph remain retained.',
          );
        notify();
      }),
    readPhoto: (attachment, archive) =>
      run(() =>
        readProjectStageQcAttachment(
          identity,
          attachment,
          archive,
          attachmentChannel,
        ),
      ),
    importPhoto: (file, values) => {
      const input = projectStageQcFormSchema.parse(values);
      return run(async () => {
        const target = writable();
        if (!current.canUpload)
          throw Error(
            'Current QC photo upload access is required. The earlier selected evidence remains saved.',
          );
        const chosen = await projectStageQcFile(file);
        const form = { ...input, photo: chosen.photo };
        const previous = current.attachment;
        const same =
          previous &&
          previous.name === chosen.name &&
          sameProjectStageQcEvidence(previous.photo, chosen.photo);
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
              start += PROJECT_STAGE_QC_CHUNK
            ) {
              const part = start / PROJECT_STAGE_QC_CHUNK;
              const data = await projectStageQcFilePart(file, part);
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
                start + PROJECT_STAGE_QC_CHUNK,
              );
              if (
                !parsed.success ||
                parsed.data.projectId !== projectId ||
                parsed.data.stageId !== stageId ||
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
            const sealed = decodeProjectStageQcView(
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
