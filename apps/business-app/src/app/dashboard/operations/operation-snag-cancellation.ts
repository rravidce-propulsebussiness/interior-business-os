import { z } from 'zod';
import {
  openOperationSnagCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import { operationSnagOriginalSchema } from './operation-snag-command';
import {
  operationSnagBytes,
  operationSnagOriginalSourceBelongs,
  operationSnagSourceSchema,
  operationSnagTargetSchema,
  operationSnagUuidSchema,
  sameOperationSnagForm,
  sameOperationSnagSource,
  sameOperationSnagTarget,
  validateOperationSnagSubmission,
} from './operation-snag-model';
import {
  operationSnagCursorSchema,
  operationSnagHashSchema,
  operationSnagIdentityFields,
  operationSnagIdentityFrom,
  operationSnagKey,
  operationSnagTargetBelongs,
} from './operation-snag-native';
import type { OperationSnagChannel } from './operation-snag-session';
import {
  OPERATION_SNAG_MAX_RETAINED_BYTES,
  type OperationSnagIdentity,
} from './operation-snag-types';

export type OperationSnagCancellationIdentity = OperationSnagIdentity & {
  key: string;
};
export const operationSnagCancellationIdentitySchema = z
  .object({
    ...operationSnagIdentityFields,
    key: operationSnagUuidSchema,
  })
  .strict()
  .transform((value, context) => {
    try {
      return { ...operationSnagIdentityFrom(value), key: value.key };
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Invalid snag identity.',
      });
      return z.NEVER;
    }
  });
const schema = z
  .object({
    ...operationSnagIdentityFields,
    key: operationSnagUuidSchema,
    supported: z.literal(true),
    target: operationSnagTargetSchema,
    values: z.unknown(),
    source: operationSnagSourceSchema,
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: operationSnagHashSchema,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: operationSnagHashSchema.nullable(),
    cancellation: operationSnagUuidSchema.nullable(),
  })
  .strict()
  .transform((value, context) => {
    try {
      const identity = operationSnagIdentityFrom(value),
        original = operationSnagOriginalSchema.parse({
          operation: value.operation,
          projectId: value.projectId,
          target: value.target,
          values: value.values,
        });
      if (
        !operationSnagTargetBelongs(identity, value.target) ||
        !operationSnagOriginalSourceBelongs(
          value.source,
          value.target,
          value.projectId,
          value.operation,
        ) ||
        operationSnagBytes(value) > OPERATION_SNAG_MAX_RETAINED_BYTES ||
        (value.status === 'cancelled'
          ? value.canCancel || !value.archive || !value.cancellation
          : value.archive !== null ||
            value.cancellation !== null ||
            (value.canCancel && !['pending', 'review'].includes(value.status)))
      )
        throw Error('Invalid cancellation evidence.');
      validateOperationSnagSubmission(original, value.source);
      return { ...value, ...identity, values: original.values };
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Invalid original snag cancellation proof.',
      });
      return z.NEVER;
    }
  });
export type OperationSnagCancellationView = z.infer<typeof schema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z
          .array(schema.refine((view) => view.status === 'cancelled'))
          .max(4),
        nextCursor: operationSnagCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (value) => operationSnagBytes(value) <= OPERATION_SNAG_MAX_RETAINED_BYTES,
  );
export type OperationSnagCancellationHistory = z.infer<
  typeof listSchema
>['history'];
const unavailable =
  'The original snag cancellation could not be verified. Its exact command remains retained.';

export function operationSnagCancellationIdentity(
  row: PhoneRow,
): OperationSnagCancellationIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: operationSnagUuidSchema,
      mode: z.enum(['creation', 'record']),
      epoch: operationSnagUuidSchema,
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse((row as PhoneRow & { operationSnag?: unknown }).operationSnag);
  if (row.kind !== 'site' || !marker.success) return null;
  const original = operationSnagOriginalSchema.safeParse(row.input);
  if (!original.success) return null;
  const parsed = operationSnagCancellationIdentitySchema.safeParse({
    operation: original.data.operation,
    projectId: original.data.projectId,
    mode: marker.data.mode,
    recordId: marker.data.recordId,
    key: row.key,
  });
  return parsed.success &&
    operationSnagTargetBelongs(parsed.data, original.data.target) &&
    marker.data.sourceId ===
      [parsed.data.operation, parsed.data.mode, parsed.data.recordId].join(':')
    ? parsed.data
    : null;
}
export function decodeOperationSnagCancellation(
  value: unknown,
  identity: OperationSnagCancellationIdentity,
): OperationSnagCancellationView {
  const parsed = schema.safeParse(value);
  if (
    !parsed.success ||
    operationSnagKey(parsed.data) !== operationSnagKey(identity) ||
    parsed.data.key !== identity.key
  )
    throw Error(unavailable);
  return parsed.data;
}

export async function openOperationSnagCancellation(
  identity: OperationSnagCancellationIdentity,
  channel: OperationSnagChannel = openOperationSnagCancellationChannel(),
) {
  const pinned = operationSnagCancellationIdentitySchema.parse(
    structuredClone(identity),
  );
  channel.assertCurrent?.();
  let current = decodeOperationSnagCancellation(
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
    same = (next: OperationSnagCancellationView) =>
      sameOperationSnagTarget(next.target, current.target) &&
      sameOperationSnagForm(next.values, current.values) &&
      sameOperationSnagSource(next.source, current.source);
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
            'This snag has no exact proof that it was never dispatched.',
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
        const next = decodeOperationSnagCancellation(reply, pinned);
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
        const next = decodeOperationSnagCancellation(reply, pinned);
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
export type OperationSnagCancellationSession = Awaited<
  ReturnType<typeof openOperationSnagCancellation>
>;

export function openOperationSnagCancellationHistory(
  channel: OperationSnagChannel = openOperationSnagCancellationChannel(),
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
    async read(cursor?: string): Promise<OperationSnagCancellationHistory> {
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
      } else operationSnagCursorSchema.parse(cursor);
      busy = true;
      try {
        const reply = await channel.exchange({
          action: 'list',
          ...(cursor === undefined ? {} : { cursor }),
        });
        channel.assertCurrent?.();
        const result = listSchema.parse(reply).history,
          keys = result.items.map(
            (item) => operationSnagKey(item) + ':' + item.key,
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
