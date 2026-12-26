import { z } from 'zod';
import {
  openOperationStockCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import { operationStockOriginalSchema } from './operation-stock-command';
import {
  operationStockBytes,
  operationStockOriginalSourceBelongs,
  operationStockSourceSchema,
  operationStockTargetSchema,
  operationStockUuidSchema,
  sameOperationStockForm,
  sameOperationStockSource,
  sameOperationStockTarget,
  validateOperationStockSubmission,
} from './operation-stock-model';
import {
  operationStockCursorSchema,
  operationStockHashSchema,
  operationStockIdentityFields,
  operationStockIdentityFrom,
  operationStockKey,
  operationStockTargetBelongs,
} from './operation-stock-native';
import type { OperationStockChannel } from './operation-stock-session';
import {
  OPERATION_STOCK_MAX_RETAINED_BYTES,
  type OperationStockIdentity,
} from './operation-stock-types';

export type OperationStockCancellationIdentity = OperationStockIdentity & {
  key: string;
};
export const operationStockCancellationIdentitySchema = z
  .object({
    ...operationStockIdentityFields,
    key: operationStockUuidSchema,
  })
  .strict()
  .transform((value, context) => {
    try {
      return { ...operationStockIdentityFrom(value), key: value.key };
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Invalid stock identity.',
      });
      return z.NEVER;
    }
  });
const schema = z
  .object({
    ...operationStockIdentityFields,
    key: operationStockUuidSchema,
    supported: z.literal(true),
    target: operationStockTargetSchema,
    values: z.unknown(),
    source: operationStockSourceSchema,
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: operationStockHashSchema,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: operationStockHashSchema.nullable(),
    cancellation: operationStockUuidSchema.nullable(),
  })
  .strict()
  .transform((value, context) => {
    try {
      const identity = operationStockIdentityFrom(value),
        original = operationStockOriginalSchema.parse({
          operation: value.operation,
          projectId: value.projectId,
          target: value.target,
          values: value.values,
        });
      if (
        !operationStockTargetBelongs(identity, value.target) ||
        !operationStockOriginalSourceBelongs(
          value.source,
          value.target,
          value.projectId,
          value.operation,
        ) ||
        operationStockBytes(value) > OPERATION_STOCK_MAX_RETAINED_BYTES ||
        (value.status === 'cancelled'
          ? value.canCancel || !value.archive || !value.cancellation
          : value.archive !== null ||
            value.cancellation !== null ||
            (value.canCancel && !['pending', 'review'].includes(value.status)))
      )
        throw Error('Invalid cancellation evidence.');
      validateOperationStockSubmission(original, value.source);
      return { ...value, ...identity, values: original.values };
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Invalid original stock cancellation proof.',
      });
      return z.NEVER;
    }
  });
export type OperationStockCancellationView = z.infer<typeof schema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z
          .array(schema.refine((view) => view.status === 'cancelled'))
          .max(4),
        nextCursor: operationStockCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (value) => operationStockBytes(value) <= OPERATION_STOCK_MAX_RETAINED_BYTES,
  );
export type OperationStockCancellationHistory = z.infer<
  typeof listSchema
>['history'];
const unavailable =
  'The original stock cancellation could not be verified. Its exact command remains retained.';

export function operationStockCancellationIdentity(
  row: PhoneRow,
): OperationStockCancellationIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: operationStockUuidSchema,
      mode: z.literal('creation'),
      epoch: operationStockUuidSchema,
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse((row as PhoneRow & { operationStock?: unknown }).operationStock);
  if (row.kind !== 'site' || !marker.success) return null;
  const original = operationStockOriginalSchema.safeParse(row.input);
  if (!original.success) return null;
  const parsed = operationStockCancellationIdentitySchema.safeParse({
    operation: original.data.operation,
    projectId: original.data.projectId,
    mode: marker.data.mode,
    recordId: marker.data.recordId,
    key: row.key,
  });
  return parsed.success &&
    operationStockTargetBelongs(parsed.data, original.data.target) &&
    marker.data.sourceId ===
      [parsed.data.operation, parsed.data.mode, parsed.data.recordId].join(':')
    ? parsed.data
    : null;
}
export function decodeOperationStockCancellation(
  value: unknown,
  identity: OperationStockCancellationIdentity,
): OperationStockCancellationView {
  const parsed = schema.safeParse(value);
  if (
    !parsed.success ||
    operationStockKey(parsed.data) !== operationStockKey(identity) ||
    parsed.data.key !== identity.key
  )
    throw Error(unavailable);
  return parsed.data;
}

export async function openOperationStockCancellation(
  identity: OperationStockCancellationIdentity,
  channel: OperationStockChannel = openOperationStockCancellationChannel(),
) {
  const pinned = operationStockCancellationIdentitySchema.parse(
    structuredClone(identity),
  );
  channel.assertCurrent?.();
  let current = decodeOperationStockCancellation(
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
    same = (next: OperationStockCancellationView) =>
      sameOperationStockTarget(next.target, current.target) &&
      sameOperationStockForm(next.values, current.values) &&
      sameOperationStockSource(next.source, current.source);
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
            'This stock has no exact proof that it was never dispatched.',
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
        const next = decodeOperationStockCancellation(reply, pinned);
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
        const next = decodeOperationStockCancellation(reply, pinned);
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
export type OperationStockCancellationSession = Awaited<
  ReturnType<typeof openOperationStockCancellation>
>;

export function openOperationStockCancellationHistory(
  channel: OperationStockChannel = openOperationStockCancellationChannel(),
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
    async read(cursor?: string): Promise<OperationStockCancellationHistory> {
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
      } else operationStockCursorSchema.parse(cursor);
      busy = true;
      try {
        const reply = await channel.exchange({
          action: 'list',
          ...(cursor === undefined ? {} : { cursor }),
        });
        channel.assertCurrent?.();
        const result = listSchema.parse(reply).history,
          keys = result.items.map(
            (item) => operationStockKey(item) + ':' + item.key,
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
