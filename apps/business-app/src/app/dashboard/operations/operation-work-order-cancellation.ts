import { z } from 'zod';
import {
  openOperationWorkOrderCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  operationWorkOrderOriginalSchema,
  operationWorkOrderTargetSchema,
} from './operation-work-order-schema';
import {
  operationWorkOrderCommand,
  sameOperationWorkOrderForm,
  sameOperationWorkOrderTarget,
} from './operation-work-order-model';
import {
  operationWorkOrderCursorSchema,
  operationWorkOrderHashSchema,
  operationWorkOrderIdentitySchema,
  operationWorkOrderKey,
  operationWorkOrderTargetBelongs,
} from './operation-work-order-native';

export const operationWorkOrderCancellationIdentitySchema =
  operationWorkOrderIdentitySchema.extend({ key: z.uuid() }).strict();
export type OperationWorkOrderCancellationIdentity = z.infer<
  typeof operationWorkOrderCancellationIdentitySchema
>;
const schema = operationWorkOrderCancellationIdentitySchema
  .extend({
    supported: z.literal(true),
    target: operationWorkOrderTargetSchema,
    values: z.unknown(),
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: operationWorkOrderHashSchema,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: operationWorkOrderHashSchema.optional(),
    cancellation: z.uuid().optional(),
  })
  .strict()
  .transform((v, context) => {
    const original = operationWorkOrderOriginalSchema.safeParse({
      operation: v.operation,
      projectId: v.projectId,
      target: v.target,
      values: v.values,
    });
    if (
      !original.success ||
      !operationWorkOrderTargetBelongs(v, v.target) ||
      !operationWorkOrderCommand(
        v.operation,
        v.projectId,
        v.target,
        original.data.values,
      ) ||
      (v.status === 'cancelled'
        ? v.canCancel || !v.archive || !v.cancellation
        : v.archive !== undefined ||
          v.cancellation !== undefined ||
          (v.canCancel && !['pending', 'review'].includes(v.status)))
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Invalid original work order cancellation proof.',
      });
      return z.NEVER;
    }
    return { ...v, values: original.data.values };
  });
export type OperationWorkOrderCancellationView = z.infer<typeof schema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(schema.refine((v) => v.status === 'cancelled')).max(4),
        nextCursor: operationWorkOrderCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationWorkOrderCancellationHistory = z.infer<
  typeof listSchema
>['history'];
type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
const unavailable =
  'The original work order cancellation could not be verified. Its original command remains retained.';
export function operationWorkOrderCancellationIdentity(
  row: PhoneRow,
): OperationWorkOrderCancellationIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: z.uuid(),
      epoch: z.uuid(),
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse(
      (row as PhoneRow & { operationWorkOrder?: unknown }).operationWorkOrder,
    );
  if (row.kind !== 'site' || !marker.success) return null;
  const p = operationWorkOrderCancellationIdentitySchema.safeParse({
    operation: row.input.operation,
    projectId: row.input.projectId,
    recordId: marker.data.recordId,
    key: row.key,
  });
  return p.success &&
    marker.data.sourceId === p.data.operation + ':' + p.data.recordId
    ? p.data
    : null;
}
export function decodeOperationWorkOrderCancellation(
  value: unknown,
  identity: OperationWorkOrderCancellationIdentity,
): OperationWorkOrderCancellationView {
  const p = schema.safeParse(value);
  if (
    !p.success ||
    operationWorkOrderKey(p.data) !== operationWorkOrderKey(identity) ||
    p.data.key !== identity.key
  )
    throw Error(unavailable);
  return p.data;
}
export async function openOperationWorkOrderCancellation(
  identity: OperationWorkOrderCancellationIdentity,
  channel: Channel = openOperationWorkOrderCancellationChannel(),
) {
  const pinned = operationWorkOrderCancellationIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationWorkOrderCancellation(
    await channel.exchange({ action: 'inspect', ...pinned }),
    pinned,
  );
  let request: Record<string, unknown> | null = null,
    unconfirmed = false,
    closed = false,
    busy = false;
  const guard = () => {
    if (closed || busy) throw Error(unavailable);
  };
  const same = (next: OperationWorkOrderCancellationView) =>
    sameOperationWorkOrderTarget(next.target, current.target) &&
    sameOperationWorkOrderForm(next.values, current.values);
  return {
    get view() {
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
            'This work order has no exact proof that it was never dispatched.',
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
        const next = decodeOperationWorkOrderCancellation(
          await channel.exchange(structuredClone(request)),
          pinned,
        );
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
        const next = decodeOperationWorkOrderCancellation(
          await channel.exchange({ action: 'inspect', ...pinned }),
          pinned,
        );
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
export type OperationWorkOrderCancellationSession = Awaited<
  ReturnType<typeof openOperationWorkOrderCancellation>
>;
export function openOperationWorkOrderCancellationHistory(
  channel: Channel = openOperationWorkOrderCancellationChannel(),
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
    ): Promise<OperationWorkOrderCancellationHistory> {
      if (
        closed ||
        busy ||
        (cursor !== undefined && (cursor !== next || cursors.has(cursor)))
      )
        throw Error(unavailable);
      if (cursor === undefined) {
        seen.clear();
        cursors.clear();
      } else operationWorkOrderCursorSchema.parse(cursor);
      busy = true;
      try {
        const result = listSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        ).history;
        const keys = result.items.map(
          (item) => operationWorkOrderKey(item) + ':' + item.key,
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
