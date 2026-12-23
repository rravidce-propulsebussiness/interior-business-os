import { z } from 'zod';
import {
  operationHandoverSourceSchema,
  operationHandoverTemplateSchema,
  operationHandoverReadinessSchema,
  operationHandoverOriginalSchema,
  operationHandoverTargetSchema,
  validateOperationHandoverSubmission,
} from './operation-handover-schema';
import {
  OPERATION_HANDOVER_ACTIONS,
  OPERATION_HANDOVER_MAX_SOURCES,
  OPERATION_HANDOVER_MAX_TEMPLATES,
  type OperationHandoverAction,
  type OperationHandoverCommand,
  type OperationHandoverContext,
  type OperationHandoverCreateForm,
  type OperationHandoverForm,
  type OperationHandoverSource,
  type OperationHandoverTarget,
  type OperationHandoverTemplate,
} from './operation-handover-types';

export type OperationHandoverRawForm =
  OperationHandoverCreateForm | OperationHandoverForm;
export type OperationHandoverWorkspaceProps = OperationHandoverContext & {
  organizationId: string;
  projectId: string;
};
export const operationHandoverActionSchema = z.enum(OPERATION_HANDOVER_ACTIONS);
export const operationHandoverTemplatesSchema = z
  .array(operationHandoverTemplateSchema)
  .max(OPERATION_HANDOVER_MAX_TEMPLATES)
  .refine(
    (items) => new Set(items.map((item) => item.id)).size === items.length,
  );
export function operationHandoverStable(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(operationHandoverStable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
          ([key, item]) =>
            JSON.stringify(key) + ':' + operationHandoverStable(item),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export const operationHandoverWorkspaceSchema = z
  .object({
    organizationId: z.uuid(),
    projectId: z.uuid(),
    access: z
      .object({
        schemaVersion: z.literal(1),
        complete: z.boolean(),
        view: z.boolean(),
        submit: z.boolean(),
      })
      .strict(),
    creations: z
      .array(operationHandoverSourceSchema)
      .max(OPERATION_HANDOVER_MAX_SOURCES),
    sources: z
      .array(operationHandoverSourceSchema)
      .max(OPERATION_HANDOVER_MAX_SOURCES),
    templates: operationHandoverTemplatesSchema,
    readiness: operationHandoverReadinessSchema.nullable(),
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict()
  .refine((p) => {
    const unique = (values: readonly string[]) =>
      new Set(values).size === values.length;
    const all = [...p.creations, ...p.sources];
    if (
      !unique(all.map((s) => s.target.planId)) ||
      !unique(p.sources.map((s) => s.target.handoverId ?? '')) ||
      p.creations.some(
        (s) => s.status !== 'new' || s.target.handoverId !== null,
      ) ||
      p.sources.some((s) => s.status === 'new' || s.target.handoverId === null)
    )
      return false;
    if (!p.access.complete || !p.access.view)
      return (
        !p.access.submit &&
        !all.length &&
        !p.templates.length &&
        p.readiness === null &&
        p.reason !== null &&
        (!p.access.complete || p.access.view)
      );
    return (
      p.reason === null &&
      p.readiness !== null &&
      p.access.submit === all.some((s) => s.actions.length > 0) &&
      (!p.creations.some((s) => s.actions.includes('handover_create')) ||
        p.templates.length > 0)
    );
  });
export type OperationHandoverIndex = OperationHandoverWorkspaceProps;
export type OperationHandoverSelection = {
  operation: OperationHandoverAction;
  projectId: string;
  recordId: string;
  organizationId: string;
  source: OperationHandoverSource;
  templates: OperationHandoverTemplate[];
  submit: boolean;
  scope: string;
};
export function operationHandoverIndex(
  value: unknown,
): OperationHandoverIndex | null {
  const parsed = operationHandoverWorkspaceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
export function sameOperationHandoverTarget(
  a: OperationHandoverTarget,
  b: OperationHandoverTarget,
): boolean {
  return (
    operationHandoverTargetSchema.safeParse(a).success &&
    operationHandoverTargetSchema.safeParse(b).success &&
    a.handoverId === b.handoverId &&
    a.planId === b.planId &&
    a.planVersion === b.planVersion &&
    a.version === b.version &&
    a.context === b.context
  );
}
function normalizedSource(source: OperationHandoverSource) {
  return { ...source, actions: [...source.actions].sort() };
}
function normalizedTemplates(templates: readonly OperationHandoverTemplate[]) {
  return [...templates].sort((a, b) => a.id.localeCompare(b.id));
}
export function sameOperationHandoverSource(
  a: OperationHandoverSource | null,
  b: OperationHandoverSource | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    operationHandoverStable(normalizedSource(a)) ===
    operationHandoverStable(normalizedSource(b))
  );
}
export function sameOperationHandoverTemplates(
  a: readonly OperationHandoverTemplate[],
  b: readonly OperationHandoverTemplate[],
): boolean {
  return (
    operationHandoverStable(normalizedTemplates(a)) ===
    operationHandoverStable(normalizedTemplates(b))
  );
}
export function selectOperationHandover(
  index: OperationHandoverIndex | null,
  operation: OperationHandoverAction,
  recordId: string | null,
): OperationHandoverSelection | null {
  if (
    !index?.access.view ||
    !index.access.complete ||
    !z.uuid().safeParse(recordId).success
  )
    return null;
  const source =
    operation === 'handover_create'
      ? index.creations.find((s) => s.target.planId === recordId)
      : index.sources.find((s) => s.target.handoverId === recordId);
  if (!source) return null;
  // An existing handover owns its frozen checklist. Template edits cannot replace it.
  const templates = operation === 'handover_create' ? index.templates : [];
  return {
    operation,
    projectId: index.projectId,
    recordId: recordId!,
    organizationId: index.organizationId,
    source: structuredClone(source),
    templates: structuredClone(templates),
    submit: index.access.submit && source.actions.includes(operation),
    scope: operationHandoverStable([
      index.organizationId,
      index.projectId,
      index.access,
      operation,
      normalizedSource(source),
      normalizedTemplates(templates),
    ]),
  };
}
export function operationHandoverCommand(
  operation: OperationHandoverAction,
  projectId: string,
  target: OperationHandoverTarget,
  values: OperationHandoverRawForm,
  source?: OperationHandoverSource,
  templates?: readonly OperationHandoverTemplate[],
): OperationHandoverCommand | null {
  try {
    return validateOperationHandoverSubmission(
      { operation, projectId, target, values },
      source,
      templates,
    );
  } catch {
    return null;
  }
}
export function parseOperationHandoverForm(
  operation: OperationHandoverAction,
  projectId: string,
  target: OperationHandoverTarget,
  values: unknown,
): OperationHandoverRawForm {
  return operationHandoverOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  }).values;
}
export function sameOperationHandoverForm(
  a: OperationHandoverRawForm | null,
  b: OperationHandoverRawForm | null,
): boolean {
  return operationHandoverStable(a) === operationHandoverStable(b);
}
export function operationHandoverTitle(
  action: OperationHandoverAction,
): string {
  return action === 'handover_create'
    ? 'Open handover'
    : action === 'handover_save'
      ? 'Save handover'
      : 'Approve handover';
}
export function operationHandoverPhase(status: string): string {
  return status === 'done'
    ? 'Original handover command acknowledged'
    : status === 'pending'
      ? 'Queued for Sync'
      : status === 'sending'
        ? 'Waiting for original confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'cancelled'
            ? 'Cancelled before dispatch'
            : 'Unsent handover preparation';
}
