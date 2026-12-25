import { z } from 'zod';
import {
  openOperationPlanCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  operationPlanOriginalSchema,
  operationPlanTargetSchema,
} from './operation-plan-schema';
import {
  operationPlanCommand,
  sameOperationPlanForm,
  sameOperationPlanTarget,
} from './operation-plan-model';
import {
  operationPlanCursorSchema,
  operationPlanHashSchema,
  operationPlanIdentitySchema,
  operationPlanKey,
  operationPlanTargetBelongs,
} from './operation-plan-native';

export const operationPlanCancellationIdentitySchema =
  operationPlanIdentitySchema.extend({ key: z.uuid() }).strict();
export type OperationPlanCancellationIdentity = z.infer<
  typeof operationPlanCancellationIdentitySchema
>;
const schema = operationPlanCancellationIdentitySchema
  .extend({
    supported: z.literal(true),
    target: operationPlanTargetSchema,
    values: z.unknown(),
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: operationPlanHashSchema,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: operationPlanHashSchema.optional(),
    cancellation: z.uuid().optional(),
  })
  .strict()
  .transform((v, context) => {
    const original = operationPlanOriginalSchema.safeParse({
      operation: v.operation,
      projectId: v.projectId,
      target: v.target,
      values: v.values,
    });
    if (
      !original.success ||
      !operationPlanTargetBelongs(v, v.target) ||
      !operationPlanCommand(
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
        message: 'Invalid original execution plan cancellation proof.',
      });
      return z.NEVER;
    }
    return { ...v, values: original.data.values };
  });
export type OperationPlanCancellationView = z.infer<typeof schema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(schema.refine((v) => v.status === 'cancelled')).max(4),
        nextCursor: operationPlanCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationPlanCancellationHistory = z.infer<
  typeof listSchema
>['history'];
type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
const unavailable =
  'The original execution plan cancellation could not be verified. Its original command remains retained.';
export function operationPlanCancellationIdentity(
  row: PhoneRow,
): OperationPlanCancellationIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: z.uuid(),
      epoch: z.uuid(),
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse((row as PhoneRow & { operationPlan?: unknown }).operationPlan);
  if (row.kind !== 'site' || !marker.success) return null;
  const p = operationPlanCancellationIdentitySchema.safeParse({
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
export function decodeOperationPlanCancellation(
  value: unknown,
  identity: OperationPlanCancellationIdentity,
): OperationPlanCancellationView {
  const p = schema.safeParse(value);
  if (
    !p.success ||
    operationPlanKey(p.data) !== operationPlanKey(identity) ||
    p.data.key !== identity.key
  )
    throw Error(unavailable);
  return p.data;
}
export async function openOperationPlanCancellation(
  identity: OperationPlanCancellationIdentity,
  channel: Channel = openOperationPlanCancellationChannel(),
) {
  const pinned = operationPlanCancellationIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationPlanCancellation(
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
  const same = (next: OperationPlanCancellationView) =>
    sameOperationPlanTarget(next.target, current.target) &&
    sameOperationPlanForm(next.values, current.values);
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
            'This execution plan has no exact proof that it was never dispatched.',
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
        const next = decodeOperationPlanCancellation(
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
        const next = decodeOperationPlanCancellation(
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
export type OperationPlanCancellationSession = Awaited<
  ReturnType<typeof openOperationPlanCancellation>
>;
export function openOperationPlanCancellationHistory(
  channel: Channel = openOperationPlanCancellationChannel(),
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
    async read(cursor?: string): Promise<OperationPlanCancellationHistory> {
      if (
        closed ||
        busy ||
        (cursor !== undefined && (cursor !== next || cursors.has(cursor)))
      )
        throw Error(unavailable);
      if (cursor === undefined) {
        seen.clear();
        cursors.clear();
      } else operationPlanCursorSchema.parse(cursor);
      busy = true;
      try {
        const result = listSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        ).history;
        const keys = result.items.map(
          (item) => operationPlanKey(item) + ':' + item.key,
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
