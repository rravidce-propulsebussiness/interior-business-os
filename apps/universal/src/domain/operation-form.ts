import { siteQuantityIssues } from '../data/site-quantities';
import { stockIssues } from '../data/stock-draft';
import { calendarDate } from '../data/calendar-date';
import {
  operationDefinitions,
  operationSourceEntity,
  parseOperationCommand,
  type OperationDefinition,
  type OperationField,
} from '@business-os/core/operations-command';
import { operationsModules } from '@business-os/core/operations';

/** Raw form values remain separate from validated, immutable submissions. */
export type DraftValue = string | boolean | readonly DraftValues[];
export type DraftValues = Readonly<Record<string, DraftValue>>;
export type FieldIssue = Readonly<{ path: string; message: string }>;
export type OperationFormDefinition = Readonly<{
  id: string;
  moduleKey: 'projects';
  title: string;
  group: OperationDefinition['group'];
  permission: string;
  requiredModules: readonly string[];
  entity: string;
  sourceEntity: string;
  fields: readonly OperationField[];
  identityFields: readonly string[];
}>;

const identity = new Set(['id', 'version', 'idempotency_key']);

/** Reuse the existing business definitions; no second calculation/schema layer. */
export const operationFormDefinitions: readonly OperationFormDefinition[] =
  Object.entries(operationDefinitions).map(([id, definition]) => ({
    id,
    moduleKey: 'projects',
    title: definition.label,
    group: definition.group,
    permission: definition.permission,
    requiredModules: operationsModules(definition.permission),
    entity: definition.entity,
    sourceEntity: operationSourceEntity(id),
    fields: definition.fields,
    identityFields: [
      ...definition.fields
        .filter((field) => identity.has(field.key))
        .map((field) => field.key),
      ...(definition.group === 'save' ? ['id', 'version'] : []),
      ...(definition.group === 'stock' ? ['idempotency_key'] : []),
    ],
  }));

export function operationForm(id: string): OperationFormDefinition | null {
  return (
    operationFormDefinitions.find((definition) => definition.id === id) ?? null
  );
}

export function emptyOperationValues(id: string): DraftValues {
  const definition = operationForm(id);
  if (!definition) throw new Error('Unknown operation');
  return Object.fromEntries(
    definition.fields.map((field) => [
      field.key,
      field.children ? [] : field.type === 'boolean' ? false : '',
    ]),
  );
}

export function emptyRepeatedRow(field: OperationField): DraftValues {
  if (!field.children) throw new Error('Field does not contain rows');
  return Object.fromEntries(
    field.children.map((child) => [
      child.key,
      child.children ? [] : child.type === 'boolean' ? false : '',
    ]),
  );
}

function convertField(
  field: OperationField,
  value: DraftValue | undefined,
  path: string,
  issues: FieldIssue[],
): unknown {
  if (value === undefined) return undefined;
  if (
    value === '' &&
    !field.required &&
    (field.reference ||
      ['id', 'version', 'source_id'].includes(field.key) ||
      ['date', 'decimal', 'integer'].includes(field.type ?? ''))
  )
    return undefined;
  if (field.children) {
    if (!Array.isArray(value)) {
      issues.push({ path, message: 'Enter a list of rows.' });
      return undefined;
    }
    return value.map((row, index) =>
      convertValues(field.children!, row, `${path}.${index}`, issues),
    );
  }
  if (field.type === 'boolean') {
    if (typeof value !== 'boolean') {
      issues.push({ path, message: 'Choose yes or no.' });
      return undefined;
    }
    return value;
  }
  if (typeof value !== 'string') {
    issues.push({ path, message: 'Enter a text value.' });
    return undefined;
  }
  if (field.type === 'date' && !calendarDate(value)) {
    issues.push({ path, message: 'Enter a valid date in YYYY-MM-DD format.' });
    return undefined;
  }
  if (field.type === 'integer' || field.key === 'version') {
    if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value))) {
      issues.push({ path, message: 'Enter a whole number without decimals.' });
      return undefined;
    }
    return Number(value);
  }
  // Decimal amounts stay strings. Never pass financial values through Number.
  // The canonical parser owns precision, range, required values and normalizing.
  return value;
}

function convertValues(
  fields: readonly OperationField[],
  values: DraftValues,
  prefix: string,
  issues: FieldIssue[],
) {
  const input: Record<string, unknown> = {};
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    issues.push({ path: prefix, message: 'Enter a valid form.' });
    return input;
  }
  const known = new Set(fields.map((field) => field.key));
  for (const key of Object.keys(values)) {
    if (!known.has(key))
      issues.push({
        path: prefix ? `${prefix}.${key}` : key,
        message: 'This field is not part of the selected action.',
      });
  }
  for (const field of fields) {
    const path = prefix ? `${prefix}.${field.key}` : field.key;
    const value = convertField(field, values[field.key], path, issues);
    if (value !== undefined) input[field.key] = value;
  }
  for (const [from, to] of [
    ['planned_start', 'planned_end'],
    ['warranty_start', 'warranty_end'],
  ] as const) {
    const start = input[from];
    const end = input[to];
    if (typeof start === 'string' && typeof end === 'string' && end < start)
      issues.push({
        path: prefix ? `${prefix}.${to}` : to,
        message: 'End date must be on or after the start date.',
      });
  }
  return input;
}

export type PreparedOperation = Readonly<{
  action: string;
  input: ReturnType<typeof parseOperationCommand>['input'];
  serialized: string;
}>;

/**
 * Validates form values only. This does not authorize, queue or dispatch a write.
 * Retained families still require their exact current source/context, immutable
 * submission identity, canonical writer and separate original-receipt adapter.
 */
export function prepareOperationForm(
  action: string,
  values: DraftValues,
):
  | { ok: true; value: PreparedOperation }
  | { ok: false; issues: readonly FieldIssue[] } {
  const definition = Object.hasOwn(operationDefinitions, action)
    ? operationDefinitions[action]
    : undefined;
  if (!definition)
    return { ok: false, issues: [{ path: '', message: 'Unknown operation.' }] };
  const fields: OperationField[] = [...definition.fields];
  if (definition.group === 'save') {
    fields.push({ key: 'id', label: 'Record' });
    fields.push({ key: 'version', label: 'Version', type: 'integer' });
  }
  if (definition.group === 'stock')
    fields.push({
      key: 'idempotency_key',
      label: 'Original submission',
      required: true,
    });
  const issues: FieldIssue[] = [];
  const input = convertValues(fields, values, '', issues);
  if (definition.group === 'stock') issues.push(...stockIssues(action, input));
  issues.push(...siteQuantityIssues(action, input));
  if (issues.length) return { ok: false, issues };
  try {
    const parsed = parseOperationCommand({ action, input });
    const command = { action: parsed.action, input: parsed.input };
    return {
      ok: true,
      value: { ...command, serialized: JSON.stringify(command) },
    };
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'issues' in error &&
      Array.isArray(error.issues)
    ) {
      return {
        ok: false,
        issues: error.issues.map(
          (issue: { path?: unknown[]; message?: string }) => ({
            path: Array.isArray(issue.path)
              ? issue.path.map(String).join('.')
              : '',
            message:
              typeof issue.message === 'string'
                ? issue.message
                : 'Check this value.',
          }),
        ),
      };
    }
    return {
      ok: false,
      issues: [{ path: '', message: 'The action could not be validated.' }],
    };
  }
}

/** Converts known canonical values for editing without inventing extra fields. */
export function operationValuesFromRecord(
  action: string,
  record: Readonly<Record<string, unknown>>,
): DraftValues {
  const definition = Object.hasOwn(operationDefinitions, action)
    ? operationDefinitions[action]
    : undefined;
  if (!definition) throw new Error('Unknown operation');
  const fields: OperationField[] = [...definition.fields];
  if (definition.group === 'save')
    fields.push(
      { key: 'id', label: 'Record' },
      { key: 'version', label: 'Version', type: 'integer' },
    );
  if (definition.group === 'stock')
    fields.push({ key: 'idempotency_key', label: 'Original submission' });
  function valuesFor(
    items: readonly OperationField[],
    source: Readonly<Record<string, unknown>>,
  ): DraftValues {
    return Object.fromEntries(
      items.map((field) => {
        const value = source[field.key];
        if (field.children) {
          if (value == null) return [field.key, []];
          if (
            !Array.isArray(value) ||
            value.some(
              (row) => !row || typeof row !== 'object' || Array.isArray(row),
            )
          )
            throw new Error(`Invalid repeated field: ${field.key}`);
          return [
            field.key,
            value.map((row) => valuesFor(field.children!, row)),
          ];
        }
        if (field.type === 'boolean') {
          if (value != null && typeof value !== 'boolean')
            throw new Error(`Invalid boolean field: ${field.key}`);
          return [field.key, value ?? false];
        }
        if (value == null) return [field.key, ''];
        if (typeof value === 'string') return [field.key, value];
        if (
          (field.type === 'integer' || field.key === 'version') &&
          typeof value === 'number' &&
          Number.isSafeInteger(value)
        )
          return [field.key, String(value)];
        throw new Error(`Invalid source field: ${field.key}`);
      }),
    );
  }
  return valuesFor(fields, record);
}
