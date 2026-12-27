import { z } from 'zod';
import {
  operationRequestSourceSchema,
  operationRequestLocationSchema,
  operationRequestMaterialSchema,
  operationRequestOriginalSchema,
  operationRequestTargetSchema,
  validateOperationRequestSubmission,
} from './operation-request-schema';
import {
  OPERATION_REQUEST_ACTIONS,
  OPERATION_REQUEST_MAX_CHOICES,
  OPERATION_REQUEST_MAX_SOURCES,
  type OperationRequestAction,
  type OperationRequestChoices,
  type OperationRequestCommand,
  type OperationRequestContext,
  type OperationRequestForm,
  type OperationRequestSource,
  type OperationRequestTarget,
} from './operation-request-types';

export type OperationRequestWorkspaceProps = OperationRequestContext & {
  organizationId: string;
  projectId: string;
};
export const operationRequestActionSchema = z.enum(OPERATION_REQUEST_ACTIONS);
export const operationRequestChoicesSchema = z
  .object({
    stores: z
      .array(operationRequestLocationSchema)
      .max(OPERATION_REQUEST_MAX_CHOICES),
    sites: z
      .array(operationRequestLocationSchema)
      .max(OPERATION_REQUEST_MAX_CHOICES),
    materials: z
      .array(operationRequestMaterialSchema)
      .max(OPERATION_REQUEST_MAX_CHOICES),
  })
  .strict();
export const operationRequestWorkspaceSchema = z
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
    creation: operationRequestSourceSchema.nullable(),
    sources: z
      .array(operationRequestSourceSchema)
      .max(OPERATION_REQUEST_MAX_SOURCES),
    choices: operationRequestChoicesSchema,
    reason: z.string().min(1).max(1000).nullable(),
  })
  .strict()
  .refine((p) => {
    const { stores, sites, materials } = p.choices;
    const unique = (values: readonly string[]) =>
      new Set(values).size === values.length;
    if (
      !unique(p.sources.map((s) => s.target.requestId ?? '')) ||
      !unique([...stores, ...sites].map((s) => s.id)) ||
      !unique(materials.map((m) => m.id)) ||
      !unique(materials.map((m) => m.conversionId)) ||
      stores.some((s) => s.kind === 'project_site' || s.projectId !== null) ||
      sites.some(
        (s) => s.kind !== 'project_site' || s.projectId !== p.projectId,
      ) ||
      p.sources.some((s) => s.status === 'new' || s.target.requestId === null)
    )
      return false;
    if (!p.access.complete || !p.access.view)
      return (
        !p.access.submit &&
        p.creation === null &&
        !p.sources.length &&
        !stores.length &&
        !sites.length &&
        !materials.length &&
        p.reason !== null &&
        (!p.access.complete || p.access.view)
      );
    return (
      p.reason === null &&
      p.creation?.status === 'new' &&
      p.access.submit ===
        Boolean(
          p.creation.actions.length || p.sources.some((s) => s.actions.length),
        ) &&
      (!p.creation.actions.includes('request_create') ||
        Boolean(stores.length && sites.length && materials.length))
    );
  });

export type OperationRequestIndex = OperationRequestWorkspaceProps;
export type OperationRequestSelection = {
  operation: OperationRequestAction;
  projectId: string;
  requestId: string | null;
  organizationId: string;
  source: OperationRequestSource;
  choices: OperationRequestChoices;
  submit: boolean;
  scope: string;
};
export function operationRequestStable(value: unknown): string {
  if (Array.isArray(value))
    return '[' + value.map(operationRequestStable).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ':' + operationRequestStable(v))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function operationRequestIndex(
  value: unknown,
): OperationRequestIndex | null {
  const p = operationRequestWorkspaceSchema.safeParse(value);
  return p.success ? p.data : null;
}
export function sameOperationRequestTarget(
  a: OperationRequestTarget,
  b: OperationRequestTarget,
): boolean {
  return (
    operationRequestTargetSchema.safeParse(a).success &&
    operationRequestTargetSchema.safeParse(b).success &&
    a.requestId === b.requestId &&
    a.version === b.version &&
    a.context === b.context
  );
}
function normalizedSource(source: OperationRequestSource) {
  return {
    ...source,
    actions: [...source.actions].sort(),
    items: [...source.items].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
function normalizedChoices(choices: OperationRequestChoices) {
  return {
    stores: [...choices.stores].sort((a, b) => a.id.localeCompare(b.id)),
    sites: [...choices.sites].sort((a, b) => a.id.localeCompare(b.id)),
    materials: [...choices.materials].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
export function sameOperationRequestSource(
  a: OperationRequestSource | null,
  b: OperationRequestSource | null,
): boolean {
  if (!a || !b) return a === b;
  return (
    operationRequestStable(normalizedSource(a)) ===
    operationRequestStable(normalizedSource(b))
  );
}
export function sameOperationRequestChoices(
  a: OperationRequestChoices,
  b: OperationRequestChoices,
): boolean {
  return (
    operationRequestStable(normalizedChoices(a)) ===
    operationRequestStable(normalizedChoices(b))
  );
}
export function selectOperationRequest(
  index: OperationRequestIndex | null,
  operation: OperationRequestAction,
  requestId: string | null,
): OperationRequestSelection | null {
  if (
    !index?.access.view ||
    !index.access.complete ||
    (operation === 'request_create') !== (requestId === null)
  )
    return null;
  const source =
    requestId === null
      ? index.creation
      : index.sources.find((s) => s.target.requestId === requestId);
  if (!source) return null;
  const submit = index.access.submit && source.actions.includes(operation);
  return {
    operation,
    projectId: index.projectId,
    requestId,
    organizationId: index.organizationId,
    source: structuredClone(source),
    choices: structuredClone(index.choices),
    submit,
    scope: operationRequestStable([
      index.organizationId,
      index.projectId,
      index.access,
      operation,
      normalizedSource(source),
      normalizedChoices(index.choices),
    ]),
  };
}
export function operationRequestCommand(
  operation: OperationRequestAction,
  projectId: string,
  target: OperationRequestTarget,
  values: OperationRequestForm,
  source?: OperationRequestSource,
  choices?: OperationRequestChoices,
): OperationRequestCommand | null {
  try {
    return validateOperationRequestSubmission(
      { operation, projectId, target, values },
      source,
      choices,
    );
  } catch {
    return null;
  }
}
export function parseOperationRequestForm(
  operation: OperationRequestAction,
  projectId: string,
  target: OperationRequestTarget,
  values: unknown,
): OperationRequestForm {
  return operationRequestOriginalSchema.parse({
    operation,
    projectId,
    target,
    values,
  }).values;
}
export function sameOperationRequestForm(
  a: OperationRequestForm | null,
  b: OperationRequestForm | null,
): boolean {
  return operationRequestStable(a) === operationRequestStable(b);
}
export function operationRequestTitle(action: OperationRequestAction): string {
  return action === 'request_create'
    ? 'Create material request'
    : action === 'request_submit'
      ? 'Submit material request'
      : action === 'request_approve'
        ? 'Approve requested quantities'
        : action === 'request_reject'
          ? 'Reject material request'
          : 'Cancel material request';
}
export function operationRequestPhase(status: string): string {
  return status === 'done'
    ? 'Original request command acknowledged'
    : status === 'pending'
      ? 'Queued for Sync'
      : status === 'sending'
        ? 'Waiting for original confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'cancelled'
            ? 'Cancelled before dispatch'
            : 'Unsent request preparation';
}
