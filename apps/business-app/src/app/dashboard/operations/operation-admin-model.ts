import { z } from 'zod';
import {
  operationDefinitions,
  parseOperationCommand,
  type OperationField,
} from '@business-os/core/operations-command';

export const OPERATION_ADMIN_ACTIONS = [
  'save_project_execution_members',
  'save_inventory_locations',
  'save_vendor_execution_profiles',
  'save_inspection_templates',
  'save_handover_templates',
] as const;
export const operationAdminActionSchema = z.enum(OPERATION_ADMIN_ACTIONS);
export type OperationAdminAction = z.infer<typeof operationAdminActionSchema>;
export const operationAdminUuid = z
  .string()
  .regex(
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const text = z.string().refine((s) => s.length <= 60000);
const scalarText = text.refine(operationAdminUnicode);
const line = z
  .object({ key: text, label: text, required: z.boolean() })
  .strict();
const choice = z.object({ id: operationAdminUuid, label: scalarText }).strict();
export const operationAdminScopeSchema = z
  .object({
    operation: operationAdminActionSchema,
    recordId: operationAdminUuid.nullable(),
    projectId: operationAdminUuid.nullable(),
  })
  .strict()
  .refine((s) =>
    s.operation === 'save_project_execution_members'
      ? s.recordId === null || s.projectId !== null
      : s.projectId === null,
  );
export type OperationAdminScope = z.infer<typeof operationAdminScopeSchema>;
export const operationAdminIdentitySchema = z
  .object({
    operation: operationAdminActionSchema,
    recordId: operationAdminUuid.nullable(),
    projectId: operationAdminUuid.nullable(),
    draftId: operationAdminUuid,
  })
  .strict()
  .refine(
    (s) =>
      operationAdminScopeSchema.safeParse({
        operation: s.operation,
        recordId: s.recordId,
        projectId: s.projectId,
      }).success,
  );
export type OperationAdminIdentity = OperationAdminScope & { draftId: string };
export const operationAdminTargetSchema = z
  .object({
    recordId: operationAdminUuid.nullable(),
    version: z.number().int().min(0).max(2147483646),
    source: hash,
  })
  .strict()
  .refine((s) => (s.recordId === null ? s.version === 0 : s.version > 0));
export const operationAdminContextSchema = z
  .object({
    organizationId: operationAdminUuid,
    actorId: operationAdminUuid,
    operation: operationAdminActionSchema,
    projectId: operationAdminUuid.nullable(),
    target: operationAdminTargetSchema,
    record: z.record(z.string(), z.json()).nullable(),
    choices: z
      .object({
        projects: z.array(choice).max(250),
        members: z.array(choice).max(250),
        vendors: z.array(choice).max(250),
      })
      .strict(),
    access: z
      .object({
        schemaVersion: z.literal(1),
        view: z.literal(true),
        complete: z.literal(true),
        submit: z.boolean(),
        locationIdentityEditable: z.boolean().optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (
      (c.target.recordId === null) !== (c.record === null) ||
      (c.record &&
        (c.record.id !== c.target.recordId ||
          c.record.version !== c.target.version ||
          c.record.organization_id !== c.organizationId))
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Keep the exact current administration record.',
      });
    if (
      c.operation !== 'save_project_execution_members' &&
      c.projectId !== null
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Keep the original company scope.',
      });
    if (
      c.operation === 'save_project_execution_members' &&
      c.record &&
      (c.projectId === null || c.record.project_id !== c.projectId)
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Keep the original member project.',
      });
    for (const rows of Object.values(c.choices))
      if (new Set(rows.map((r) => r.id)).size !== rows.length)
        ctx.addIssue({
          code: 'custom',
          message: 'Reference choices must be complete and unique.',
        });
    if (operationAdminBytes(c) > 1024 * 1024)
      ctx.addIssue({
        code: 'custom',
        message: 'Administration source exceeds its complete retention budget.',
      });
  });
export type OperationAdminContext = z.infer<typeof operationAdminContextSchema>;
export type OperationAdminRaw = Record<
  string,
  string | boolean | { key: string; label: string; required: boolean }[]
>;
/** Exact separator overhead for the canonical jsonb::text writer budget. */
export function operationAdminJsonbBytes(value: unknown): number {
  if (Array.isArray(value))
    return (
      2 +
      value.reduce((n, v) => n + operationAdminJsonbBytes(v), 0) +
      Math.max(0, value.length - 1) * 2
    );
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    return (
      2 +
      entries.reduce(
        (n, [k, v]) =>
          n + operationAdminBytes(k) + 2 + operationAdminJsonbBytes(v),
        0,
      ) +
      Math.max(0, entries.length - 1) * 2
    );
  }
  return operationAdminBytes(value);
}
export function operationAdminBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
export function parseOperationAdminRaw(
  operation: OperationAdminAction,
  value: unknown,
): OperationAdminRaw {
  const fields = operationDefinitions[operation]!.fields;
  return z
    .object(
      Object.fromEntries(
        fields.map((f) => [
          f.key,
          f.children
            ? z.array(line).max(100)
            : f.type === 'boolean'
              ? z.boolean()
              : text,
        ]),
      ),
    )
    .strict()
    .refine((v) => operationAdminBytes(v) <= 128 * 1024)
    .parse(value) as OperationAdminRaw;
}
export function operationAdminSeed(
  context: OperationAdminContext,
): OperationAdminRaw {
  const fields = operationDefinitions[context.operation]!.fields;
  return parseOperationAdminRaw(
    context.operation,
    Object.fromEntries(
      fields.map((f) => [
        f.key,
        context.record?.[f.key] ??
          (f.key === 'project_id'
            ? (context.projectId ?? '')
            : f.children
              ? [{ key: '', label: '', required: false }]
              : f.type === 'boolean'
                ? f.key === 'active' || f.key === 'mandatory'
                : ''),
      ]),
    ),
  );
}
function payload(
  fields: OperationField[],
  value: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const f of fields) {
    const v = value[f.key];
    if (f.children)
      result[f.key] = (v as Record<string, unknown>[]).map((r) =>
        payload(f.children!, r),
      );
    else if (f.type === 'boolean') result[f.key] = v;
    else if (v !== '' || f.required || !f.reference) result[f.key] = v;
  }
  return result;
}
export const operationAdminOriginalSchema = z
  .object({
    operation: operationAdminActionSchema,
    projectId: operationAdminUuid.nullable(),
    target: operationAdminTargetSchema,
    values: z.unknown(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (
      !operationAdminScopeSchema.safeParse({
        operation: c.operation,
        projectId: c.projectId,
        recordId: c.target.recordId,
      }).success
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Keep the administration scope.',
      });
    try {
      parseOperationAdminRaw(c.operation, c.values);
    } catch {
      ctx.addIssue({
        code: 'custom',
        message: 'Keep the exact raw administration fields.',
      });
    }
  });
export type OperationAdminCommand = Omit<
  z.infer<typeof operationAdminOriginalSchema>,
  'values'
> & { values: OperationAdminRaw };
export function operationAdminInput(command: OperationAdminCommand) {
  operationAdminOriginalSchema.parse(command);
  const input = payload(
    operationDefinitions[command.operation]!.fields,
    parseOperationAdminRaw(command.operation, command.values),
  );
  if (command.target.recordId) {
    input.id = command.target.recordId;
    input.version = command.target.version;
  }
  if (
    command.operation === 'save_project_execution_members' &&
    command.projectId !== null &&
    input.project_id !== command.projectId
  )
    throw Error('Keep the original project.');
  if (
    command.operation === 'save_inventory_locations' &&
    (input.kind === 'project_site') !== (command.values.site_project_id !== '')
  )
    throw Error('Select a site project only for a project-site location.');
  if (
    typeof input.name === 'string' &&
    Array.from(input.name.trim()).length > 200
  )
    throw Error('Use a name of 1–200 characters.');
  const parsed = parseOperationCommand({ action: command.operation, input });
  if (
    command.operation === 'save_inventory_locations' &&
    command.values.site_project_id === ''
  )
    parsed.input.site_project_id = null;
  if (operationAdminJsonbBytes(parsed.input) > 60000)
    throw Error('The administration input is too large.');
  const scalar = (v: unknown): boolean =>
    typeof v === 'string'
      ? operationAdminUnicode(v) && !v.includes('\u0000')
      : Array.isArray(v)
        ? v.every(scalar)
        : v !== null && typeof v === 'object'
          ? Object.values(v).every(scalar)
          : true;
  if (!scalar(parsed.input))
    throw Error(
      'Finish the incomplete Unicode text and remove NUL before submission.',
    );
  if (Array.isArray(input.checklist)) {
    const seen = new Set<string>();
    for (const row of input.checklist as { key: string; label: string }[]) {
      if (
        !/^[a-z][a-z0-9_]{0,63}$/.test(row.key) ||
        seen.has(row.key) ||
        !row.label.trim() ||
        Array.from(row.label.trim()).length > 300
      )
        throw Error(
          'Use unique checklist keys and checks of 1–300 characters.',
        );
      seen.add(row.key);
    }
  }
  return parsed.input;
}
export const operationAdminReceiptSchema = z
  .object({
    ok: z.literal(true),
    organizationId: operationAdminUuid,
    actorId: operationAdminUuid,
    submissionId: operationAdminUuid,
    operation: operationAdminActionSchema,
    projectId: operationAdminUuid.nullable(),
    target: operationAdminTargetSchema,
    values: z.unknown(),
    result: z
      .object({
        entity: z.string(),
        id: operationAdminUuid,
        version: z.number().int().positive(),
        record: z.record(z.string(), z.json()),
      })
      .strict(),
  })
  .strict();
export type OperationAdminReceipt = z.infer<typeof operationAdminReceiptSchema>;
export function sameOperationAdmin(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => sameOperationAdmin(x, b[i]))
    );
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  return (
    Object.keys(x).length === Object.keys(y).length &&
    Object.keys(x).every(
      (k) => Object.hasOwn(y, k) && sameOperationAdmin(x[k], y[k]),
    )
  );
}
export function operationAdminReceiptMatches(
  value: unknown,
  command: OperationAdminCommand,
  id: string,
  owner: string,
): value is OperationAdminReceipt {
  const parsed = operationAdminReceiptSchema.safeParse(value);
  if (!parsed.success) return false;
  const r = parsed.data;
  let input: Record<string, unknown>;
  try {
    input = operationAdminInput(command);
  } catch {
    return false;
  }
  return (
    operationAdminBytes(r) <= 256 * 1024 &&
    Object.entries(input).every(
      ([key, value]) =>
        key === 'id' ||
        key === 'version' ||
        sameOperationAdmin(r.result.record[key], value),
    ) &&
    `${r.actorId}:${r.organizationId}` === owner &&
    r.submissionId === id &&
    r.operation === command.operation &&
    r.projectId === command.projectId &&
    sameOperationAdmin(r.target, command.target) &&
    sameOperationAdmin(r.values, command.values) &&
    r.result.entity === operationDefinitions[command.operation]!.entity &&
    r.result.version === command.target.version + 1 &&
    (command.target.recordId === null ||
      r.result.id === command.target.recordId) &&
    r.result.record.id === r.result.id &&
    r.result.record.version === r.result.version &&
    r.result.record.organization_id === r.organizationId
  );
}

export function operationAdminUnicode(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = value.charCodeAt(++i);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return false;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}
export function operationAdminModule(scope: OperationAdminScope): string {
  operationAdminScopeSchema.parse(scope);
  return `operation-admin:${scope.operation}:${scope.recordId ?? 'new'}:${scope.projectId ?? 'company'}`;
}
export function operationAdminLink(
  scope: OperationAdminScope,
  draftId?: string,
): string {
  operationAdminScopeSchema.parse(scope);
  const q = new URLSearchParams();
  if (scope.recordId) q.set('id', scope.recordId);
  if (scope.projectId) q.set('project', scope.projectId);
  if (draftId) q.set('draft', operationAdminUuid.parse(draftId));
  return (
    '/dashboard/operations/command/' +
    scope.operation +
    (q.size ? '?' + q.toString() : '')
  );
}
export function operationAdminRoute(
  value: string,
): { scope: OperationAdminScope; draftId: string | null } | null {
  try {
    const url = new URL(value, 'https://workspace.invalid');
    if (url.hash) return null;
    const action = operationAdminActionSchema.parse(
      url.pathname.slice('/dashboard/operations/command/'.length),
    );
    if (url.pathname !== '/dashboard/operations/command/' + action) return null;
    for (const k of url.searchParams.keys())
      if (
        !['id', 'project', 'draft'].includes(k) ||
        url.searchParams.getAll(k).length !== 1
      )
        return null;
    const scope = operationAdminScopeSchema.parse({
      operation: action,
      recordId: url.searchParams.get('id'),
      projectId: url.searchParams.get('project'),
    });
    const draftId = url.searchParams.has('draft')
      ? operationAdminUuid.parse(url.searchParams.get('draft'))
      : null;
    return { scope, draftId };
  } catch {
    return null;
  }
}
export function operationAdminReferences(
  context: OperationAdminContext,
  raw: OperationAdminRaw,
): void {
  if (
    context.operation === 'save_inventory_locations' &&
    context.record &&
    context.access.locationIdentityEditable !== true &&
    (raw.kind !== context.record.kind ||
      raw.site_project_id !== (context.record.site_project_id ?? ''))
  )
    throw Error('The identity of a used inventory location cannot change.');
  for (const f of operationDefinitions[context.operation]!.fields)
    if (
      f.reference &&
      raw[f.key] !== '' &&
      !context.choices[f.reference as keyof typeof context.choices]?.some(
        (q) => q.id === raw[f.key],
      )
    )
      throw Error(
        'Review the currently available ' + f.label.toLowerCase() + '.',
      );
}
export const operationAdminAccessSchema = z
  .object({
    organizationId: operationAdminUuid,
    actorId: operationAdminUuid,
    actions: z.array(operationAdminActionSchema).max(5),
    projectIds: z.array(operationAdminUuid).max(5000),
    inventoryAll: z.boolean(),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.actions).size === v.actions.length &&
      new Set(v.projectIds).size === v.projectIds.length,
  );
