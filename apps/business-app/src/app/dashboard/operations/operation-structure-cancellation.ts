import { z } from 'zod';
import {
  openOperationStructureCancellationChannel,
  type PhoneRow,
} from '../phone-editor';
import {
  operationStructureOriginalSchema,
  operationStructureTargetSchema,
} from './operation-structure-command';
import {
  operationStructureCommand,
  sameOperationStructureForm,
  sameOperationStructureTarget,
  operationStructureOriginalSourceSchema,
  operationStructureOriginalSourceBelongs,
  sameOperationStructureOriginalSource,
} from './operation-structure-model';
import {
  operationStructureCursorSchema,
  operationStructureHashSchema,
  operationStructureIdentitySchema,
  operationStructureKey,
  operationStructureTargetBelongs,
} from './operation-structure-native';

export const operationStructureCancellationIdentitySchema =
  operationStructureIdentitySchema.safeExtend({ key: z.uuid() }).strict();
export type OperationStructureCancellationIdentity = z.infer<
  typeof operationStructureCancellationIdentitySchema
>;
const schema = operationStructureCancellationIdentitySchema
  .safeExtend({
    supported: z.literal(true),
    target: operationStructureTargetSchema,
    values: z.unknown(),
    source: operationStructureOriginalSourceSchema,
    status: z.enum(['pending', 'sending', 'review', 'done', 'cancelled']),
    token: operationStructureHashSchema,
    canCancel: z.boolean(),
    reason: z.string().max(2000),
    archive: operationStructureHashSchema.nullable(),
    cancellation: z.uuid().nullable(),
  })
  .strict()
  .transform((v, context) => {
    const original = operationStructureOriginalSchema.safeParse({
      operation: v.operation,
      projectId: v.projectId,
      target: v.target,
      values: v.values,
    });
    if (
      !original.success ||
      !operationStructureTargetBelongs(v, v.target) ||
      !operationStructureOriginalSourceBelongs(
        v.source,
        v.target,
        v.projectId,
        v.operation,
      ) ||
      !operationStructureCommand(
        v.operation,
        v.projectId,
        v.target,
        original.data.values,
      ) ||
      (v.status === 'cancelled'
        ? v.canCancel || !v.archive || !v.cancellation
        : v.archive !== null ||
          v.cancellation !== null ||
          (v.canCancel && !['pending', 'review'].includes(v.status)))
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Invalid original structure change cancellation proof.',
      });
      return z.NEVER;
    }
    return { ...v, values: original.data.values };
  });
export type OperationStructureCancellationView = z.infer<typeof schema>;
const listSchema = z
  .object({
    supported: z.literal(true),
    history: z
      .object({
        items: z.array(schema.refine((v) => v.status === 'cancelled')).max(4),
        nextCursor: operationStructureCursorSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OperationStructureCancellationHistory = z.infer<
  typeof listSchema
>['history'];
type Channel = { exchange(request: Record<string, unknown>): Promise<unknown> };
const unavailable =
  'The original structure change cancellation could not be verified. Its original command remains retained.';
export function operationStructureCancellationIdentity(
  row: PhoneRow,
): OperationStructureCancellationIdentity | null {
  const marker = z
    .object({
      format: z.literal(1),
      sourceId: z.string(),
      recordId: z.uuid(),
      planId: z.uuid(),
      mode: z.enum(['creation', 'record']),
      epoch: z.uuid(),
      receiptVersion: z.literal(1).optional(),
    })
    .strict()
    .safeParse(
      (row as PhoneRow & { operationStructure?: unknown }).operationStructure,
    );
  if (row.kind !== 'site' || !marker.success) return null;
  const original = operationStructureOriginalSchema.safeParse(row.input);
  if (!original.success) return null;
  const p = operationStructureCancellationIdentitySchema.safeParse({
    operation: row.input.operation,
    projectId: row.input.projectId,
    recordId: marker.data.recordId,
    planId: marker.data.planId,
    mode: marker.data.mode,
    key: row.key,
  });
  return p.success &&
    operationStructureTargetBelongs(p.data, original.data.target) &&
    marker.data.sourceId ===
      [p.data.operation, p.data.planId, p.data.mode, p.data.recordId].join(':')
    ? p.data
    : null;
}
export function decodeOperationStructureCancellation(
  value: unknown,
  identity: OperationStructureCancellationIdentity,
): OperationStructureCancellationView {
  const p = schema.safeParse(value);
  if (
    !p.success ||
    operationStructureKey(p.data) !== operationStructureKey(identity) ||
    p.data.key !== identity.key
  )
    throw Error(unavailable);
  return p.data;
}
export async function openOperationStructureCancellation(
  identity: OperationStructureCancellationIdentity,
  channel: Channel = openOperationStructureCancellationChannel(),
) {
  const pinned = operationStructureCancellationIdentitySchema.parse(
    structuredClone(identity),
  );
  let current = decodeOperationStructureCancellation(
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
  const same = (next: OperationStructureCancellationView) =>
    sameOperationStructureTarget(next.target, current.target) &&
    sameOperationStructureForm(next.values, current.values) &&
    sameOperationStructureOriginalSource(next.source, current.source);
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
            'This structure change has no exact proof that it was never dispatched.',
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
        const next = decodeOperationStructureCancellation(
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
        const next = decodeOperationStructureCancellation(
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
export type OperationStructureCancellationSession = Awaited<
  ReturnType<typeof openOperationStructureCancellation>
>;
export function openOperationStructureCancellationHistory(
  channel: Channel = openOperationStructureCancellationChannel(),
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
    ): Promise<OperationStructureCancellationHistory> {
      if (
        closed ||
        busy ||
        (cursor !== undefined && (cursor !== next || cursors.has(cursor)))
      )
        throw Error(unavailable);
      if (cursor === undefined) {
        seen.clear();
        cursors.clear();
      } else operationStructureCursorSchema.parse(cursor);
      busy = true;
      try {
        const result = listSchema.parse(
          await channel.exchange({
            action: 'list',
            ...(cursor === undefined ? {} : { cursor }),
          }),
        ).history;
        const keys = result.items.map(
          (item) => operationStructureKey(item) + ':' + item.key,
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
