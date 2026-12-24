import { z } from 'zod';
import {
  openOperationInspectionCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import { operationInspectionOriginalSchema } from './operation-inspection-command';
import {
  operationInspectionBytes,
  operationInspectionOriginalSourceBelongs,
  operationInspectionSourceSchema,
  operationInspectionTargetSchema,
  operationInspectionUuidSchema,
  sameOperationInspectionForm,
  sameOperationInspectionSource,
  sameOperationInspectionTarget,
  validateOperationInspectionSubmission,
} from './operation-inspection-model';
import {
  operationInspectionCursorSchema,
  operationInspectionHashSchema,
  operationInspectionIdentityFields,
  operationInspectionIdentityFrom,
  operationInspectionKey,
  operationInspectionTargetBelongs,
} from './operation-inspection-native';
import type { OperationInspectionChannel } from './operation-inspection-session';
import {
  OPERATION_INSPECTION_MAX_RETAINED_BYTES,
  type OperationInspectionIdentity,
} from './operation-inspection-types';

export type OperationInspectionCancellationIdentity =
  OperationInspectionIdentity & { key: string };
export const operationInspectionCancellationIdentitySchema = z
  .object({
    ...operationInspectionIdentityFields,
    key: operationInspectionUuidSchema,
  })
  .strict()
  .transform((value, context) => {
    try {
      return { ...operationInspectionIdentityFrom(value), key: value.key };
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Invalid inspection identity.',
      });
      return z.NEVER;
    }
  });
const schema = z
  .object({
    ...operationInspectionIdentityFields,
    key: operationInspectionUuidSchema,
    supported: z.literal(true),
    target: operationInspectionTargetSchema,
    values: z.unknown(),
    source: operationInspectionSourceSchema,
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: operationInspectionHashSchema,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: operationInspectionHashSchema.nullable(),
    cancellation: operationInspectionUuidSchema.nullable(),
  })
  .strict()
  .transform((value, context) => {
    try {
      const identity = operationInspectionIdentityFrom(value),
        original = operationInspectionOriginalSchema.parse({
          operation: value.operation,
          projectId: value.projectId,
          target: value.target,
          values: value.values,
        });
      if (
        !operationInspectionTargetBelongs(identity, value.target) ||
        !operationInspectionOriginalSourceBelongs(
          value.source,
          value.target,
          value.projectId,
          value.operation,
        ) ||
        operationInspectionBytes(value) >
          OPERATION_INSPECTION_MAX_RETAINED_BYTES ||
        (value.status === 'cancelled'
          ? value.canCancel || !value.archive || !value.cancellation
          : value.archive !== null ||
            value.cancellation !== null ||
            (value.canCancel && !['pending', 'review'].includes(value.status)))
      )
        throw Error('Invalid cancellation evidence.');
      validateOperationInspectionSubmission(original, value.source);
      return { ...value, ...identity, values: original.values };
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Invalid original inspection cancellation proof.',
      });
      return z.NEVER;
    }
  });
export type OperationInspectionCancellationView = z.infer<typeof schema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z
          .array(schema.refine((view) => view.status === 'cancelled'))
          .max(4),
        nextCursor: operationInspectionCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (value) =>
      operationInspectionBytes(value) <=
      OPERATION_INSPECTION_MAX_RETAINED_BYTES,
  );
export type OperationInspectionCancellationHistory = z.infer<
  typeof listSchema
>['history'];
const unavailable =
  'The original inspection cancellation could not be verified. Its exact command remains retained.';

export function operationInspectionCancellationIdentity(
  row: PhoneRow,
): OperationInspectionCancellationIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: operationInspectionUuidSchema,
      mode: z.enum(['creation', 'record']),
      epoch: operationInspectionUuidSchema,
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse(
      (row as PhoneRow & { operationInspection?: unknown }).operationInspection,
    );
  if (row.kind !== 'site' || !marker.success) return null;
  const original = operationInspectionOriginalSchema.safeParse(row.input);
  if (!original.success) return null;
  const parsed = operationInspectionCancellationIdentitySchema.safeParse({
    operation: original.data.operation,
    projectId: original.data.projectId,
    mode: marker.data.mode,
    recordId: marker.data.recordId,
    key: row.key,
  });
  return parsed.success &&
    operationInspectionTargetBelongs(parsed.data, original.data.target) &&
    marker.data.sourceId ===
      [parsed.data.operation, parsed.data.mode, parsed.data.recordId].join(':')
    ? parsed.data
    : null;
}
export function decodeOperationInspectionCancellation(
  value: unknown,
  identity: OperationInspectionCancellationIdentity,
): OperationInspectionCancellationView {
  const parsed = schema.safeParse(value);
  if (
    !parsed.success ||
    operationInspectionKey(parsed.data) !== operationInspectionKey(identity) ||
    parsed.data.key !== identity.key
  )
    throw Error(unavailable);
  return parsed.data;
}

export async function openOperationInspectionCancellation(
  identity: OperationInspectionCancellationIdentity,
  channel: OperationInspectionChannel = openOperationInspectionCancellationChannel(),
) {
  const pinned = operationInspectionCancellationIdentitySchema.parse(
    structuredClone(identity),
  );
  channel.assertCurrent?.();
  let current = decodeOperationInspectionCancellation(
      await channel.exchange({ action: 'inspect', ...pinned }),
      pinned,
    ),
    request: Record<string, unknown> | null = null,
    unconfirmed = false,
    closed = false,
    busy = false;
  channel.assertCurrent?.();
  const guard = () => {
      channel.assertCurrent?.();
      if (closed || busy) throw Error(unavailable);
    },
    same = (next: OperationInspectionCancellationView) =>
      sameOperationInspectionTarget(next.target, current.target) &&
      sameOperationInspectionForm(next.values, current.values) &&
      sameOperationInspectionSource(next.source, current.source);
  return {
    get view() {
      channel.assertCurrent?.();
      if (closed) throw Error(unavailable);
      return structuredClone(current);
    },
    get unconfirmed() {
      return unconfirmed;
    },
    close() {
      closed = true;
    },
    async cancel() {
      guard();
      if (current.status === 'cancelled') return;
      if (!current.canCancel)
        throw Error(
          current.reason ||
            'This inspection has no exact proof that it was never dispatched.',
        );
      request ??= {
        action: 'cancel',
        ...pinned,
        token: current.token,
        request: crypto.randomUUID(),
        confirm: 'cancel_without_dispatch',
      };
      unconfirmed = true;
      busy = true;
      try {
        const reply = await channel.exchange(structuredClone(request));
        channel.assertCurrent?.();
        const next = decodeOperationInspectionCancellation(reply, pinned);
        if (
          closed ||
          !same(next) ||
          next.status !== 'cancelled' ||
          next.token !== request.token ||
          next.cancellation !== request.request
        )
          throw Error(unavailable);
        current = next;
        unconfirmed = false;
        if (typeof window !== 'undefined')
          window.dispatchEvent(new Event('phone-editor-updated'));
      } finally {
        busy = false;
      }
    },
    async reinspect() {
      guard();
      busy = true;
      try {
        const reply = await channel.exchange({ action: 'inspect', ...pinned });
        channel.assertCurrent?.();
        const next = decodeOperationInspectionCancellation(reply, pinned);
        if (
          closed ||
          !same(next) ||
          (current.status === 'cancelled' && next.status !== 'cancelled')
        )
          throw Error(unavailable);
        current = next;
        unconfirmed = false;
        request = null;
      } catch (error) {
        closed = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
export type OperationInspectionCancellationSession = Awaited<
  ReturnType<typeof openOperationInspectionCancellation>
>;

export function openOperationInspectionCancellationHistory(
  channel: OperationInspectionChannel = openOperationInspectionCancellationChannel(),
) {
  let closed = false,
    busy = false,
    next: string | null | undefined;
  const seen = new Set<string>(),
    cursors = new Set<string>();
  return {
    close() {
      closed = true;
    },
    async read(
      cursor?: string,
    ): Promise<OperationInspectionCancellationHistory> {
      channel.assertCurrent?.();
      if (
        closed ||
        busy ||
        (cursor !== undefined && (cursor !== next || cursors.has(cursor)))
      )
        throw Error(unavailable);
      if (cursor === undefined) {
        seen.clear();
        cursors.clear();
      } else operationInspectionCursorSchema.parse(cursor);
      busy = true;
      try {
        const reply = await channel.exchange({
          action: 'list',
          ...(cursor === undefined ? {} : { cursor }),
        });
        channel.assertCurrent?.();
        const result = listSchema.parse(reply).history,
          keys = result.items.map(
            (item) => operationInspectionKey(item) + ':' + item.key,
          );
        if (
          closed ||
          new Set(keys).size !== keys.length ||
          keys.some((key) => seen.has(key)) ||
          (result.nextCursor !== null &&
            (result.nextCursor === cursor || cursors.has(result.nextCursor)))
        )
          throw Error(unavailable);
        keys.forEach((key) => seen.add(key));
        if (cursor !== undefined) cursors.add(cursor);
        next = result.nextCursor;
        return structuredClone(result);
      } catch (error) {
        closed = true;
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}
