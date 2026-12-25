import { z } from 'zod';
import { openOperationAdminChannel } from '../phone-editor';
import {
  operationAdminContextSchema,
  operationAdminOriginalSchema,
  operationAdminReceiptMatches,
  operationAdminScopeSchema,
  operationAdminUuid,
  parseOperationAdminRaw,
  sameOperationAdmin,
  operationAdminInput,
  operationAdminReferences,
  type OperationAdminContext,
  type OperationAdminScope,
  type OperationAdminRaw,
  type OperationAdminCommand,
} from './operation-admin-model';
const slotSchema = z
  .object({
    draftId: operationAdminUuid,
    scope: operationAdminScopeSchema,
    source: operationAdminContextSchema,
    values: z.unknown(),
    status: z.enum([
      'draft',
      'pending',
      'sending',
      'review',
      'done',
      'cancelled',
    ]),
    created: z.number().int().positive(),
    submissionId: operationAdminUuid.optional(),
    command: operationAdminOriginalSchema.optional(),
    attempted: z.literal(true).optional(),
    claim: operationAdminUuid.optional(),
    receipt: z.unknown().optional(),
    message: z.string().max(1000).optional(),
    reviews: z
      .array(
        z
          .object({
            source: operationAdminContextSchema,
            values: z.unknown(),
            at: z.number().int().positive(),
          })
          .strict(),
      )
      .max(25)
      .optional(),
  })
  .strict();
export type OperationAdminSlot = Omit<z.infer<typeof slotSchema>, 'values'> & {
  values: OperationAdminRaw;
};
const viewSchema = z
  .object({
    draftId: operationAdminUuid,
    token: z.string().regex(/^[a-f0-9]{64}$/),
    original: slotSchema.nullable(),
    current: operationAdminContextSchema,
    canSave: z.boolean(),
    canSubmit: z.boolean(),
    canReview: z.boolean(),
    canCancel: z.boolean(),
    canCheckReceipt: z.boolean(),
  })
  .strict();
export type OperationAdminView = Omit<
  z.infer<typeof viewSchema>,
  'original'
> & { original: OperationAdminSlot | null };
export function decodeOperationAdminView(
  value: unknown,
  scope: OperationAdminScope,
  draftId: string,
  owner: string,
): OperationAdminView {
  const v = viewSchema.parse(value);
  const source = (c: OperationAdminContext) => {
    if (
      `${c.actorId}:${c.organizationId}` !== owner ||
      c.operation !== scope.operation ||
      c.projectId !== scope.projectId ||
      c.target.recordId !== scope.recordId
    )
      throw Error('Administration source changed.');
  };
  if (v.draftId !== draftId) throw Error('Keep the original preparation.');
  source(v.current);
  const original = v.original;
  if (original) {
    source(original.source);
    for (const previous of original.reviews ?? []) {
      source(previous.source);
      parseOperationAdminRaw(scope.operation, previous.values);
    }
    if (
      original.draftId !== draftId ||
      !sameOperationAdmin(original.scope, scope)
    )
      throw Error('Keep the original preparation scope.');
    parseOperationAdminRaw(scope.operation, original.values);
    const command = {
      operation: scope.operation,
      projectId: scope.projectId,
      target: original.source.target,
      values: original.values,
    };
    if (original.submissionId && !sameOperationAdmin(command, original.command))
      throw Error('Keep the frozen original command.');
    if (
      ['pending', 'sending', 'review', 'done'].includes(original.status) &&
      !original.submissionId
    )
      throw Error('Original submission identity missing.');
    if (
      original.status === 'draft' &&
      (original.submissionId ||
        original.attempted ||
        original.claim ||
        original.receipt)
    )
      throw Error('Submitted original cannot become editable.');
    if (
      (original.attempted &&
        !['sending', 'review', 'done'].includes(original.status)) ||
      (original.claim && original.status !== 'sending')
    )
      throw Error('Invalid delivery claim.');
    if (
      original.status === 'sending' &&
      (!original.attempted || !original.claim)
    )
      throw Error('Delivery claim missing.');
    if (original.status === 'cancelled' && original.attempted)
      throw Error('An uncertain command cannot be cancelled.');
    if (original.status === 'done') {
      if (
        !original.attempted ||
        !operationAdminReceiptMatches(
          original.receipt,
          command as OperationAdminCommand,
          original.submissionId!,
          owner,
        )
      )
        throw Error('The exact original receipt is not confirmed.');
    } else if (original.receipt !== undefined)
      throw Error('Unexpected administration receipt.');
  }
  const status = original?.status ?? 'empty',
    same = !!original && sameOperationAdmin(original.source, v.current);
  const flags = {
    canSave: ['empty', 'draft'].includes(status),
    canSubmit: status === 'draft' && same && v.current.access.submit,
    canReview: status === 'draft' && !same,
    canCancel:
      !!original &&
      ['draft', 'pending', 'review'].includes(status) &&
      !original.attempted,
    canCheckReceipt:
      ['sending', 'review'].includes(status) && original?.attempted === true,
  };
  if (
    !Object.entries(flags).every(([k, x]) => v[k as keyof typeof flags] === x)
  )
    throw Error('Administration capabilities changed.');
  return v as OperationAdminView;
}
export const operationAdminHistorySchema = z
  .object({
    items: z
      .array(
        z
          .object({
            draftId: operationAdminUuid,
            status: slotSchema.shape.status,
            created: z.number().int().positive(),
            submissionId: operationAdminUuid.optional(),
          })
          .strict(),
      )
      .max(25),
    next: operationAdminUuid.nullable(),
  })
  .strict();
export type OperationAdminHistory = z.infer<typeof operationAdminHistorySchema>;
export function operationAdminSession(
  scope: OperationAdminScope,
  id: string,
  owner: string,
  channel = openOperationAdminChannel(),
) {
  operationAdminScopeSchema.parse(scope);
  operationAdminUuid.parse(id);
  let current: OperationAdminView | null = null,
    serial = Promise.resolve(),
    failed = false;
  function work<T>(task: () => Promise<T>): Promise<T> {
    const run = serial.then(task);
    serial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  const update = (v: unknown) =>
    (current = decodeOperationAdminView(v, scope, id, owner));
  async function read() {
    const v = await channel.exchange({ action: 'read', scope, draftId: id });
    channel.assertCurrent();
    failed = false;
    return update(v);
  }
  async function change(action: string, extra: Record<string, unknown> = {}) {
    if (failed || !current)
      throw Error('Reopen the saved preparation before continuing.');
    try {
      const result = await channel.exchange({
        action,
        scope,
        draftId: id,
        token: current.token,
        ...extra,
      });
      channel.assertCurrent();
      return update(result);
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  return {
    get view() {
      return current;
    },
    read: () => work(read),
    save: (values: OperationAdminRaw) => {
      const raw = parseOperationAdminRaw(
        scope.operation,
        structuredClone(values),
      );
      return work(() => change('save', { values: raw }));
    },
    replace: () =>
      work(async () => {
        if (failed || !current || current.original?.status !== 'cancelled')
          throw Error(
            'Cancel the unsent original before preparing a replacement.',
          );
        const replacementId = crypto.randomUUID();
        const result = decodeOperationAdminView(
          await channel.exchange({
            action: 'replace',
            scope,
            draftId: id,
            token: current.token,
            replacementId,
          }),
          scope,
          replacementId,
          owner,
        );
        channel.assertCurrent();
        if (
          !sameOperationAdmin(
            result.original?.values,
            current.original.values,
          ) ||
          result.original?.status !== 'draft'
        )
          throw Error('The original replacement was not saved exactly.');
        return replacementId;
      }),
    review: () => work(() => change('review')),
    cancel: () => work(() => change('cancel')),
    submit: () =>
      work(() => {
        if (!current?.canSubmit || !current.original)
          throw Error('Review and save the form before submitting.');
        const command = {
          operation: scope.operation,
          projectId: scope.projectId,
          target: current.original.source.target,
          values: current.original.values,
        };
        operationAdminInput(command);
        operationAdminReferences(current.current, command.values);
        return change('submit', { submissionId: crypto.randomUUID() });
      }),
    checkReceipt: () => work(() => change('checkReceipt')),
    history: (cursor: string | null = null) =>
      work(async () => {
        if (cursor !== null) operationAdminUuid.parse(cursor);
        const result = operationAdminHistorySchema.parse(
          await channel.exchange({ action: 'list', scope, cursor }),
        );
        channel.assertCurrent();
        if (
          new Set(result.items.map((i) => i.draftId)).size !==
            result.items.length ||
          (result.next !== null && result.items.at(-1)?.draftId !== result.next)
        )
          throw Error('The saved history page is incomplete.');
        return result;
      }),
  };
}
