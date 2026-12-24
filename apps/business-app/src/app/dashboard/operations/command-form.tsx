'use client';
import type { OperationWorkOrderWorkspaceProps } from './operation-work-order-model';
import { operationWorkOrderActionSchema } from './operation-work-order-model';
import { OperationWorkOrderEntry } from './operation-work-order-workspace';
import type { OperationSnagContext } from './operation-snag-types';
import { operationSnagActionSchema } from './operation-snag-schema';
import { OperationSnagEntry } from './operation-snag-workspace';
import type { OperationStockContext } from './operation-stock-types';
import { operationStockActionSchema } from './operation-stock-schema';
import { OperationStockEntry } from './operation-stock-workspace';
import type { OperationInspectionWorkspaceProps } from './operation-inspection-model';
import { operationInspectionActionSchema } from './operation-inspection-schema';
import { OperationInspectionEntry } from './operation-inspection-workspace';
import { stageRecord, phoneOffline, hasPhone, saveWork } from '../phone-editor';
import { useEffect, useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  operationDefinitions,
  type OperationField,
} from '@business-os/core/operations-command';
import { queueOperation, offlineOperations } from '../../../lib/mobile-form';
import { operationCommand, operationChoices } from './actions';
import {
  operationDraftCodec,
  type OperationCommandAccess,
} from './operation-draft-codecs';
import { useOperationDraft } from './use-operation-draft';
import { OperationDraftControls } from './operation-draft-controls';
import { parseOperationCreation } from './operation-create';
import {
  operationRequestActionSchema,
  type OperationRequestWorkspaceProps,
} from './operation-request-model';
import { OperationRequestEntry } from './operation-request-workspace';
import {
  operationHandoverActionSchema,
  type OperationHandoverWorkspaceProps,
} from './operation-handover-model';
import { OperationHandoverEntry } from './operation-handover-workspace';
import {
  operationPlanActionSchema,
  type OperationPlanWorkspaceProps,
} from './operation-plan-model';
import {
  operationStructureActionSchema,
  type OperationStructureWorkspaceProps,
} from './operation-structure-model';
import { OperationStructureEntry } from './operation-structure-workspace';
import { OperationPlanEntry } from './operation-plan-workspace';
type Choices = Record<string, { id: string; label: string }[]>;
type Value = Record<string, unknown>;
function Reference({
  id,
  field,
  value,
  onChange,
  project,
  choices,
  disabled,
}: {
  id: string;
  field: OperationField;
  value: unknown;
  onChange: (value: unknown) => void;
  project?: string | undefined;
  choices: Choices;
  disabled: boolean;
}) {
  const [rows, setRows] = useState<{ id: string; label: string }[]>([]),
    [query, setQuery] = useState(''),
    [page, setPage] = useState(1),
    [more, setMore] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (window.businessPhoneOffline?.()) {
        const cached = choices[field.reference!];
        if (cached) {
          const term = query.trim().toLowerCase();
          setRows(
            cached.filter((row) => row.label.toLowerCase().includes(term)),
          );
          setMore(false);
          setError('');
        } else setError('Connect to load more choices.');
        return;
      }
      operationChoices(field.reference!, project, query, page)
        .then((r) => {
          if (active) {
            setRows(r.rows);
            setMore(r.has_more);
            setError('');
          }
        })
        .catch(() => {
          if (active) setError('Choices unavailable.');
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [field.reference, project, query, page, choices]);
  return (
    <div>
      <input
        disabled={disabled}
        aria-label={`Search ${field.label}`}
        placeholder="Search choices"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPage(1);
        }}
        className="mb-1 w-full rounded border p-2 text-sm"
      />
      <select
        id={id}
        disabled={disabled}
        aria-label={field.label}
        required={field.required}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded border p-2"
      >
        <option value="">Select…</option>
        {typeof value === 'string' &&
          value &&
          !rows.some((r) => r.id === value) && (
            <option value={value}>Selected record</option>
          )}
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </select>
      <div className="flex gap-3 text-xs">
        {page > 1 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setPage(page - 1)}
          >
            Previous choices
          </button>
        )}
        {more && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setPage(page + 1)}
          >
            More choices
          </button>
        )}
        {error && <span role="status">{error}</span>}
      </div>
    </div>
  );
}
function Fields({
  fields,
  value,
  onChange,
  project,
  choices,
  disabled = false,
  limits,
}: {
  fields: OperationField[];
  value: Value;
  onChange: (value: Value) => void;
  project?: string | undefined;
  choices: Choices;
  disabled?: boolean;
  limits?: Readonly<Record<string, number>> | undefined;
}) {
  const prefix = useId();
  return (
    <>
      {fields.map((field) => {
        const id = prefix + '-' + field.key,
          current = value[field.key],
          change = (v: unknown) => onChange({ ...value, [field.key]: v });
        if ((field.key === 'id' && !field.reference) || field.key === 'version')
          return null;
        if (field.children) {
          const rows = Array.isArray(current) ? (current as Value[]) : [{}];
          return (
            <fieldset
              className="col-span-full space-y-3 rounded border p-3"
              key={field.key}
            >
              <legend className="px-1 text-sm font-medium">
                {field.label}
              </legend>
              {rows.map((row, index) => (
                <div
                  className="grid gap-3 border-b pb-3 sm:grid-cols-2"
                  key={index}
                >
                  <Fields
                    fields={field.children!}
                    disabled={disabled}
                    limits={limits}
                    choices={choices}
                    value={row}
                    project={project}
                    onChange={(next) =>
                      change(rows.map((r, i) => (i === index ? next : r)))
                    }
                  />
                  <button
                    type="button"
                    disabled={disabled}
                    className="text-left text-xs underline"
                    onClick={() => change(rows.filter((_, i) => i !== index))}
                  >
                    Remove line
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="text-sm underline"
                disabled={disabled || rows.length >= 100}
                onClick={() => change([...rows, {}])}
              >
                Add line
              </button>
            </fieldset>
          );
        }
        return (
          <div
            key={field.key}
            className={field.type === 'textarea' ? 'col-span-full' : ''}
          >
            <label className="mb-1 block text-sm" htmlFor={id}>
              {field.label}
              {field.required ? ' *' : ''}
            </label>
            {field.reference ? (
              <Reference
                id={id}
                disabled={disabled}
                field={field}
                choices={choices}
                value={current}
                onChange={change}
                project={project}
              />
            ) : field.type === 'boolean' ? (
              <input
                id={id}
                disabled={disabled}
                aria-label={field.label}
                type="checkbox"
                checked={current === true}
                onChange={(e) => change(e.target.checked)}
              />
            ) : field.options ? (
              <select
                id={id}
                disabled={disabled}
                className="w-full rounded border p-2"
                required={field.required}
                value={String(current ?? '')}
                onChange={(e) => change(e.target.value)}
              >
                <option value="">Select…</option>
                {field.options.map((option) => (
                  <option key={option} value={option}>
                    {option.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            ) : field.type === 'textarea' ? (
              <textarea
                id={id}
                disabled={disabled}
                maxLength={limits?.[field.key]}
                className="w-full rounded border p-2"
                required={field.required}
                value={String(current ?? '')}
                onChange={(e) => change(e.target.value)}
              />
            ) : (
              <input
                id={id}
                disabled={disabled}
                maxLength={limits?.[field.key]}
                className="w-full rounded border p-2"
                required={field.required}
                type={
                  field.type === 'date'
                    ? 'date'
                    : field.type === 'integer'
                      ? 'number'
                      : 'text'
                }
                inputMode={field.type === 'decimal' ? 'decimal' : undefined}
                value={String(current ?? '')}
                onChange={(e) => change(e.target.value)}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
function payload(fields: OperationField[], value: Value): Value {
  const result: Value = {};
  for (const field of fields) {
    const v = value[field.key];
    if (field.type === 'boolean') result[field.key] = v === true;
    else if (field.children)
      result[field.key] = (Array.isArray(v) ? v : []).map((row) =>
        payload(field.children!, row as Value),
      );
    else if (v !== '' && v !== undefined && v !== null)
      result[field.key] = field.type === 'integer' ? Number(v) : v;
  }
  return result;
}
export function OperationForm(props: {
  action: string;
  initial?: Value;
  phoneCreation?: boolean;
  choices?: Choices;
  project?: string | undefined;
  access?: OperationCommandAccess | undefined;
  requestWorkspace?: OperationRequestWorkspaceProps | null | undefined;
  workOrderWorkspace?: OperationWorkOrderWorkspaceProps | null | undefined;
  handoverWorkspace?: OperationHandoverWorkspaceProps | null | undefined;
  planWorkspace?: OperationPlanWorkspaceProps | null | undefined;
  structureWorkspace?: OperationStructureWorkspaceProps | null | undefined;
  inspectionWorkspace?: OperationInspectionWorkspaceProps | null | undefined;
  stockWorkspace?: OperationStockContext | null | undefined;
  snagWorkspace?: OperationSnagContext | null | undefined;
}) {
  if (operationSnagActionSchema.safeParse(props.action).success)
    return (
      <OperationSnagEntry
        action={props.action}
        initial={{
          ...props.initial,
          ...(props.project ? { project_id: props.project } : {}),
        }}
        context={props.snagWorkspace}
      />
    );
  if (operationStockActionSchema.safeParse(props.action).success)
    return (
      <OperationStockEntry
        action={props.action}
        projectId={
          props.stockWorkspace
            ? props.stockWorkspace.projectId
            : props.initial?.project_id === null
              ? null
              : (props.project ??
                (typeof props.initial?.project_id === 'string'
                  ? props.initial.project_id
                  : undefined))
        }
        draftId={
          typeof props.initial?.draft_id === 'string'
            ? props.initial.draft_id
            : null
        }
        stockWorkspace={props.stockWorkspace}
      />
    );
  if (operationInspectionActionSchema.safeParse(props.action).success)
    return (
      <OperationInspectionEntry
        action={props.action}
        projectId={
          props.project ??
          (typeof props.initial?.project_id === 'string'
            ? props.initial.project_id
            : undefined)
        }
        recordId={
          typeof props.initial?.id === 'string' ? props.initial.id : null
        }
        draftId={
          typeof props.initial?.draft_id === 'string'
            ? props.initial.draft_id
            : null
        }
        predecessorId={
          typeof props.initial?.predecessor_id === 'string'
            ? props.initial.predecessor_id
            : null
        }
        inspectionWorkspace={props.inspectionWorkspace}
      />
    );
  if (operationStructureActionSchema.safeParse(props.action).success)
    return (
      <OperationStructureEntry
        action={props.action}
        projectId={
          props.project ??
          (typeof props.initial?.project_id === 'string'
            ? props.initial.project_id
            : undefined)
        }
        planId={
          typeof props.initial?.plan_id === 'string'
            ? props.initial.plan_id
            : null
        }
        recordId={
          typeof props.initial?.id === 'string' ? props.initial.id : null
        }
        draftId={
          typeof props.initial?.draft_id === 'string'
            ? props.initial.draft_id
            : null
        }
        structureWorkspace={props.structureWorkspace}
      />
    );
  if (operationPlanActionSchema.safeParse(props.action).success)
    return (
      <OperationPlanEntry
        action={props.action}
        projectId={
          props.project ??
          (typeof props.initial?.project_id === 'string'
            ? props.initial.project_id
            : undefined)
        }
        recordId={
          props.action === 'plan_create'
            ? typeof props.initial?.contract_id === 'string'
              ? props.initial.contract_id
              : null
            : typeof props.initial?.id === 'string'
              ? props.initial.id
              : null
        }
        planWorkspace={props.planWorkspace}
      />
    );
  if (operationHandoverActionSchema.safeParse(props.action).success)
    return (
      <OperationHandoverEntry
        action={props.action}
        projectId={
          props.project ??
          (typeof props.initial?.project_id === 'string'
            ? props.initial.project_id
            : undefined)
        }
        recordId={
          props.action === 'handover_create'
            ? typeof props.initial?.plan_id === 'string'
              ? props.initial.plan_id
              : null
            : typeof props.initial?.id === 'string'
              ? props.initial.id
              : null
        }
        handoverWorkspace={props.handoverWorkspace}
      />
    );
  if (operationRequestActionSchema.safeParse(props.action).success)
    return (
      <OperationRequestEntry
        action={props.action}
        projectId={
          props.project ??
          (typeof props.initial?.project_id === 'string'
            ? props.initial.project_id
            : undefined)
        }
        requestId={
          typeof props.initial?.id === 'string' ? props.initial.id : null
        }
        requestWorkspace={props.requestWorkspace}
      />
    );
  if (operationWorkOrderActionSchema.safeParse(props.action).success)
    return (
      <OperationWorkOrderEntry
        action={props.action}
        projectId={
          props.project ??
          (typeof props.initial?.project_id === 'string'
            ? props.initial.project_id
            : undefined)
        }
        targetId={
          typeof props.initial?.id === 'string' ? props.initial.id : null
        }
        workOrderWorkspace={props.workOrderWorkspace}
      />
    );
  return <LegacyOperationForm {...props} />;
}
function LegacyOperationForm({
  action,
  initial = {},
  choices = {},
  project,
  access,
  phoneCreation = false,
}: {
  action: string;
  initial?: Value;
  phoneCreation?: boolean;
  choices?: Choices;
  project?: string | undefined;
  access?: OperationCommandAccess | undefined;
}) {
  const definition = operationDefinitions[action]!,
    router = useRouter();
  const [value, setValue] = useState<Value>(() => ({
      ...Object.fromEntries(
        definition.fields
          .filter((f) => f.type === 'boolean')
          .map((f) => [f.key, f.key === 'active']),
      ),
      ...initial,
    })),
    [pending, start] = useTransition(),
    [message, setMessage] = useState(''),
    [retryKey, setRetryKey] = useState<string | null>(null);
  const [creationSaved, setCreationSaved] = useState(false);
  const codec = operationDraftCodec(action);
  const draft = useOperationDraft({
    action,
    access,
    initial,
    form: codec?.form(value) ?? {},
    restore: (form) => setValue((current) => ({ ...current, ...form })),
  });
  const localBlocked =
    creationSaved ||
    (draft.local && (!draft.ready || draft.blocked || pending));
  const permissionBlocked =
    codec !== null && access?.permissions.submit === false;
  return (
    <form
      className="grid max-w-3xl gap-4 rounded border p-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (permissionBlocked || localBlocked || pending) return;
        start(async () => {
          if (draft.local) {
            await draft.submit();
            return;
          }
          const input = payload(definition.fields, value);
          if (phoneCreation) {
            try {
              if (!project || !hasPhone())
                throw Error('Current phone project access is required.');
              const command = parseOperationCreation({
                section: 'operation_create',
                projectId: project,
                values: { action, input },
              });
              await saveWork({
                key: crypto.randomUUID(),
                kind: 'record',
                state: 'pending',
                label: definition.label,
                input: command,
              });
              setCreationSaved(true);
              setMessage(
                'Saved on phone. Native Sync will submit the original record.',
              );
            } catch (error) {
              setMessage(
                error instanceof Error
                  ? error.message
                  : 'Could not save the original creation.',
              );
            }
            return;
          }
          if (definition.group === 'save' && initial.id) {
            input.id = initial.id;
            input.version = initial.version;
          }
          if (
            hasPhone() &&
            phoneOffline() &&
            (!offlineOperations.some((k) => k === action) ||
              JSON.stringify(input).length > 9900)
          ) {
            if (definition.group === 'stock') {
              const key = retryKey ?? crypto.randomUUID();
              setRetryKey(key);
              input.idempotency_key = key;
            }
            setMessage(
              await stageRecord('operations', definition.label, {
                action,
                input,
              }),
            );
            return;
          }
          const phone = queueOperation(action, input);
          if (phone) {
            setMessage(await phone);
            return;
          }
          if (definition.group === 'stock') {
            const key = retryKey ?? crypto.randomUUID();
            setRetryKey(key);
            input.idempotency_key = key;
          }
          const result = await operationCommand({ action, input });
          setMessage(result.message);
          if (result.id) {
            setRetryKey(null);
            router.push(`/dashboard/operations/${result.entity}/${result.id}`);
            router.refresh();
          }
        });
      }}
    >
      {phoneCreation && (
        <p className="col-span-full text-sm">
          Choose from the synced project records. Approval remains on the
          server. If a required choice is missing, refresh the project online.
        </p>
      )}
      <Fields
        fields={definition.fields}
        disabled={permissionBlocked || localBlocked}
        limits={draft.local ? codec?.limits : undefined}
        choices={
          value.project_id && value.project_id !== project
            ? { projects: choices.projects ?? [] }
            : choices
        }
        value={value}
        onChange={setValue}
        project={
          typeof value.project_id === 'string' ? value.project_id : project
        }
      />
      <div className="col-span-full flex items-center gap-3">
        <button
          disabled={pending || permissionBlocked || localBlocked}
          className="rounded bg-primary px-4 py-2 text-sm text-primary-foreground"
        >
          {pending ? 'Saving…' : definition.label}
        </button>
        <p role="status" className="text-sm">
          {draft.local
            ? draft.message
            : permissionBlocked
              ? `Current access allows viewing this ${codec?.sourceLabel ?? 'record'} only.`
              : message}
        </p>
      </div>
      <OperationDraftControls draft={draft} />
    </form>
  );
}
