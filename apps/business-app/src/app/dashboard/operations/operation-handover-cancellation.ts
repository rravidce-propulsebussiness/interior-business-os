import { z } from 'zod';
import {
  openOperationHandoverCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  operationHandoverOriginalSchema,
  operationHandoverTargetSchema,
} from './operation-handover-schema';
import {
  operationHandoverCommand,
  sameOperationHandoverForm,
  sameOperationHandoverTarget,
} from './operation-handover-model';
import {
  operationHandoverCursorSchema,
  operationHandoverHashSchema,
  operationHandoverIdentitySchema,
  operationHandoverKey,
  operationHandoverTargetBelongs,
} from './operation-handover-native';

export const operationHandoverCancellationIdentitySchema =
  operationHandoverIdentitySchema.extend({ key: z.uuid() }).strict();
export type OperationHandoverCancellationIdentity = z.infer<
  typeof operationHandoverCancellationIdentitySchema
>;
const schema = operationHandoverCancellationIdentitySchema
  .extend({
    supported: z.literal(true),
    target: operationHandoverTargetSchema,
    values: z.unknown(),
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: operationHandoverHashSchema,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: operationHandoverHashSchema.optional(),
    cancellation: z.uuid().optional(),
  })
  .strict()
  .transform((v, context) => {
    const original = operationHandoverOriginalSchema.safeParse({
      operation: v.operation,
      projectId: v.projectId,
      target: v.target,
      values: v.values,
    });
    if (
      !original.success ||
      !operationHandoverTargetBelongs(v, v.target) ||
      !operationHandoverCommand(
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
        message: 'Invalid original handover cancellation proof.',
      });
      return z.NEVER;
    }
    return { ...v, values: original.data.values };
  });
export type OperationHandoverCancellationView = z.infer<typeof schema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(schema.refine((v) => v.status === 'cancelled')).max(4),
        nextCursor: operationHandoverCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationHandoverCancellationHistory = z.infer<
  typeof listSchema
>['history'];
type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
const unavailable =
  'The original handover cancellation could not be verified. Its original command remains retained.';
export function operationHandoverCancellationIdentity(
  row: PhoneRow,
): OperationHandoverCancellationIdentity | null {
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
      (row as PhoneRow & { operationHandover?: unknown }).operationHandover,
    );
  if (row.kind !== 'site' || !marker.success) return null;
  const p = operationHandoverCancellationIdentitySchema.safeParse({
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
export function decodeOperationHandoverCancellation(
  value: unknown,
  identity: OperationHandoverCancellationIdentity,
): OperationHandoverCancellationView {
  const p = schema.safeParse(value);
  if (
    !p.success ||
    operationHandoverKey(p.data) !== operationHandoverKey(identity) ||
    p.data.key !== identity.key
  )
    throw Error(unavailable);
  return p.data;
}
export async function openOperationHandoverCancellation(
  identity: OperationHandoverCancellationIdentity,
  channel: Channel = openOperationHandoverCancellationChannel(),
) {
  const pinned = operationHandoverCancellationIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationHandoverCancellation(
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
  const same = (next: OperationHandoverCancellationView) =>
    sameOperationHandoverTarget(next.target, current.target) &&
    sameOperationHandoverForm(next.values, current.values);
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
            'This handover has no exact proof that it was never dispatched.',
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
        const next = decodeOperationHandoverCancellation(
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
        const next = decodeOperationHandoverCancellation(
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
export type OperationHandoverCancellationSession = Awaited<
  ReturnType<typeof openOperationHandoverCancellation>
>;
export function openOperationHandoverCancellationHistory(
  channel: Channel = openOperationHandoverCancellationChannel(),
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
    async read(cursor?: string): Promise<OperationHandoverCancellationHistory> {
      if (
        closed ||
        busy ||
        (cursor !== undefined && (cursor !== next || cursors.has(cursor)))
      )
        throw Error(unavailable);
      if (cursor === undefined) {
        seen.clear();
        cursors.clear();
      } else operationHandoverCursorSchema.parse(cursor);
      busy = true;
      try {
        const result = listSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        ).history;
        const keys = result.items.map(
          (item) => operationHandoverKey(item) + ':' + item.key,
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
