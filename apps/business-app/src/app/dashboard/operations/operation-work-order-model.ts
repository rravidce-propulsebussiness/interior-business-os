import { z } from 'zod';
import { operationDefinitions } from '@business-os/core/operations-command';
import {
  operationWorkOrderSourceSchema,
  operationWorkOrderOriginalSchema,
  operationWorkOrderTargetSchema,
  operationWorkOrderActionSchema,
  operationWorkOrderChoicesSchema,
  operationWorkOrderCanonicalInput,
  validateOperationWorkOrderSubmission,
  stable,
} from './operation-work-order-schema';
import type {
  OperationWorkOrderAction,
  OperationWorkOrderChoices,
  OperationWorkOrderCommand,
  OperationWorkOrderContext,
  OperationWorkOrderForm,
  OperationWorkOrderSource,
  OperationWorkOrderTarget,
} from './operation-work-order-types';
export { operationWorkOrderActionSchema, operationWorkOrderChoicesSchema };
export type OperationWorkOrderWorkspaceProps = OperationWorkOrderContext & {
  organizationId: string;
  projectId: string;
};
export const operationWorkOrderWorkspaceSchema = z
  .object({
    organizationId: z.uuid(),
    projectId: z.uuid(),
    actorId: z.uuid(),
    access: z
      .object({
        schemaVersion: z.literal(1),
        complete: z.boolean(),
        view: z.boolean(),
        submit: z.boolean(),
      })
      .strict(),
    creation: operationWorkOrderSourceSchema.nullable(),
    sources: z.array(operationWorkOrderSourceSchema).max(500),
    choices: operationWorkOrderChoicesSchema,
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict()
  .refine((p) => {
    const all = p.sources;
    if (
      new Set(all.map((s) => s.target.targetId)).size !== all.length ||
      all.some(
        (s) =>
          s.target.targetId === null ||
          !s.record ||
          s.record.organization_id !== p.organizationId ||
          s.record.project_id !== p.projectId,
      ) ||
      new TextEncoder().encode(JSON.stringify(p)).length > 1048576
    )
      return false;
    if (!p.access.complete || !p.access.view)
      return (
        !p.access.submit &&
        p.creation === null &&
        !all.length &&
        Object.values(p.choices).every((a) => !a.length) &&
        p.reason !== null &&
        (!p.access.complete || p.access.view)
      );
    return (
      p.reason === null &&
      p.creation?.status === 'new' &&
      p.access.submit ===
        Boolean(
          p.creation.actions.length || all.some((s) => s.actions.length),
        ) &&
      (!p.creation.actions.includes('work_order_create') ||
        (p.choices.plans.length > 0 && p.choices.vendors.length > 0))
    );
  });
export type OperationWorkOrderIndex = OperationWorkOrderWorkspaceProps;
export type OperationWorkOrderSelection = {
  operation: OperationWorkOrderAction;
  projectId: string;
  targetId: string | null;
  organizationId: string;
  source: OperationWorkOrderSource;
  choices: OperationWorkOrderChoices;
  submit: boolean;
  scope: string;
};
export const operationWorkOrderStable = stable;
export function operationWorkOrderIndex(
  value: unknown,
): OperationWorkOrderIndex | null {
  const result = operationWorkOrderWorkspaceSchema.safeParse(value);
  return result.success ? result.data : null;
}
export function sameOperationWorkOrderTarget(
  a: OperationWorkOrderTarget,
  b: OperationWorkOrderTarget,
) {
  return (
    operationWorkOrderTargetSchema.safeParse(a).success &&
    operationWorkOrderTargetSchema.safeParse(b).success &&
    stable(a) === stable(b)
  );
}
export function sameOperationWorkOrderSource(
  a: OperationWorkOrderSource | null,
  b: OperationWorkOrderSource | null,
) {
  return stable(a) === stable(b);
}
export function sameOperationWorkOrderChoices(
  a: OperationWorkOrderChoices,
  b: OperationWorkOrderChoices,
) {
  return stable(a) === stable(b);
}
export function selectOperationWorkOrder(
  index: OperationWorkOrderIndex | null,
  operation: OperationWorkOrderAction,
  targetId: string | null,
): OperationWorkOrderSelection | null {
  if (
    !index?.access.view ||
    !index.access.complete ||
    (operation === 'work_order_create') !== (targetId === null)
  )
    return null;
  const source =
    targetId === null
      ? index.creation
      : index.sources.find((s) => s.target.targetId === targetId);
  if (!source) return null;
  return {
    operation,
    projectId: index.projectId,
    targetId,
    organizationId: index.organizationId,
    source: structuredClone(source),
    choices: structuredClone(index.choices),
    submit: index.access.submit && source.actions.includes(operation),
    scope: stable([
      index.organizationId,
      index.projectId,
      index.actorId,
      index.access,
      operation,
      source,
      index.choices,
    ]),
  };
}
export function operationWorkOrderCommand(
  operation: OperationWorkOrderAction,
  projectId: string,
  target: OperationWorkOrderTarget,
  values: OperationWorkOrderForm,
  source?: OperationWorkOrderSource,
  choices?: OperationWorkOrderChoices,
): OperationWorkOrderCommand | null {
  try {
    const command = operationWorkOrderOriginalSchema.parse({
      operation,
      projectId,
      target,
      values,
    });
    if (source && choices)
      return validateOperationWorkOrderSubmission(command, source, choices);
    operationWorkOrderCanonicalInput(command);
    return command;
  } catch {
    return null;
  }
}
export function parseOperationWorkOrderForm(
  operation: OperationWorkOrderAction,
  projectId: string,
  target: OperationWorkOrderTarget,
  values: unknown,
): OperationWorkOrderForm {
  return operationWorkOrderOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  }).values;
}
export function sameOperationWorkOrderForm(
  a: OperationWorkOrderForm | null,
  b: OperationWorkOrderForm | null,
) {
  return stable(a) === stable(b);
}
export function operationWorkOrderTitle(action: OperationWorkOrderAction) {
  return operationDefinitions[action]!.label;
}
export function operationWorkOrderPhase(status: string) {
  return (
    (
      {
        done: 'Original command acknowledged',
        pending: 'Queued for Sync',
        sending: 'Waiting for original confirmation',
        review: 'Held for review',
        cancelled: 'Cancelled before dispatch',
      } as Record<string, string>
    )[status] ?? 'Unsent preparation'
  );
}
