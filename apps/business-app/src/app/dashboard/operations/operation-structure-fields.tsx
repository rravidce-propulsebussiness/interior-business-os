'use client';
import { useId } from 'react';
import {
  operationDefinitions,
  type OperationField,
} from '@business-os/core/operations-command';
import {
  editOperationStructureField,
  operationStructureEffectiveOptional,
  parseOperationStructureForm,
  type OperationStructureSourceEvidence,
  type OperationStructureFieldSource,
} from './operation-structure-form';
import type {
  OperationStructureAction,
  OperationStructureChoices,
  OperationStructureForm,
  OperationStructureKeptReference,
  OperationStructureWorkForm,
} from './operation-structure-types';

type Choice = { id: string; label: string };
export type OperationStructureFieldChoices = {
  [Key in keyof OperationStructureChoices]: Readonly<
    NonNullable<OperationStructureChoices[Key]>
  > | null;
};
const unavailableChoices: OperationStructureFieldChoices = {
  areas: null,
  scopes: null,
  commercialSources: null,
  members: null,
  workPackages: null,
  milestones: null,
  tasks: null,
  dependencies: null,
};
const entityLabels = {
  work_packages: 'work package',
  project_milestones: 'milestone',
  project_tasks: 'task',
};

export function OperationStructureRaw({ values }: { values: unknown }) {
  return (
    <pre
      className="whitespace-pre-wrap break-words rounded border p-3 text-sm"
      aria-label="Exact saved structure values"
    >
      {JSON.stringify(values, null, 2)}
    </pre>
  );
}

/** Original evidence must remain readable without current execution directories.
 * Projected evidence deliberately excludes any extra current source properties. */
export function OperationStructureSourceSummary({
  source,
  original = false,
  choices = unavailableChoices,
}: {
  source: OperationStructureSourceEvidence;
  original?: boolean;
  choices?: OperationStructureFieldChoices | undefined;
}) {
  const label = original ? 'Original' : 'Reviewed';
  const record = source.record;
  const evidence = {
    entity: source.entity,
    record: source.record,
    fieldPolicy: source.fieldPolicy,
  };
  const reference = (
    title: string,
    id: string | null,
    rows: readonly Choice[] | null,
  ) => (
    <p>
      <strong>{title}:</strong>{' '}
      {id
        ? (!original && rows?.find((row) => row.id === id)?.label) ||
          'Recorded reference; see exact source evidence.'
        : 'Not set'}
    </p>
  );
  const text = (title: string, value: string) => (
    <p className="whitespace-pre-wrap">
      <strong>{title}:</strong> {value === '' ? 'Not set' : value}
    </p>
  );
  const dates = (row: {
    planned_start: string | null;
    planned_end: string | null;
    actual_start: string | null;
    actual_end: string | null;
  }) => (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
      <dt>Planned start</dt>
      <dd>{row.planned_start ?? 'Not set'}</dd>
      <dt>Planned end</dt>
      <dd>{row.planned_end ?? 'Not set'}</dd>
      <dt>Actual start</dt>
      <dd>{row.actual_start ?? 'Not recorded'}</dd>
      <dt>Actual end</dt>
      <dd>{row.actual_end ?? 'Not recorded'}</dd>
    </dl>
  );
  return (
    <section className="space-y-3" aria-label={label + ' structure source'}>
      <h3>
        {record
          ? 'title' in record
            ? record.title
            : record.name
          : 'New ' + entityLabels[source.entity]}
      </h3>
      {record && <p>Record version {record.version}</p>}
      {source.entity === 'work_packages' && source.record && (
        <>
          <p>
            Scope: {source.record.scope_state.replaceAll('_', ' ')} · Weight:{' '}
            {source.record.weight}
          </p>
          {reference('Area', source.record.area_id, choices.areas)}
          {reference('Estimate scope', source.record.scope_id, choices.scopes)}
          <p>
            <strong>Source:</strong>{' '}
            {source.record.source_type.replaceAll('_', ' ')}
          </p>
          {text('Notes', source.record.notes)}
        </>
      )}
      {source.entity === 'project_milestones' && source.record && (
        <>
          <p>
            {source.record.status.replaceAll('_', ' ')} ·{' '}
            {source.record.completion_percentage}% complete · Sequence{' '}
            {source.record.sequence}
          </p>
          {text('Description', source.record.description)}
          {reference('Owner', source.record.owner_id, choices.members)}
          {dates(source.record)}
          {text('Notes', source.record.notes)}
        </>
      )}
      {source.entity === 'project_tasks' && source.record && (
        <>
          <p>
            {source.record.status.replaceAll('_', ' ')} ·{' '}
            {source.record.completion_percentage}% complete ·{' '}
            {source.record.priority} priority · Weight: {source.record.weight}
          </p>
          {text('Description', source.record.description)}
          {reference('Area', source.record.area_id, choices.areas)}
          {reference(
            'Work package',
            source.record.work_package_id,
            choices.workPackages,
          )}
          {reference(
            'Milestone',
            source.record.milestone_id,
            choices.milestones,
          )}
          {reference('Assigned to', source.record.assigned_to, choices.members)}
          {dates(source.record)}
          {source.record.block_reason &&
            text('Blocked because', source.record.block_reason)}
          {text('Notes', source.record.notes)}
        </>
      )}
      <p className="text-sm">
        {record
          ? 'Blank optional fields keep their saved values, including descriptions, notes, dates and references. Existing dates and references cannot be cleared here.'
          : 'Blank optional fields use the defaults for a new record.'}
      </p>
      <details>
        <summary>Exact {label.toLowerCase()} source evidence</summary>
        <OperationStructureRaw values={evidence} />
      </details>
    </section>
  );
}

function WorkSourceReview({
  values,
  source,
  choices,
  contractId,
  keptReferences,
}: {
  values: OperationStructureWorkForm;
  source: Extract<OperationStructureFieldSource, { entity: 'work_packages' }>;
  choices: OperationStructureFieldChoices;
  contractId: string | undefined;
  keptReferences: readonly OperationStructureKeptReference[];
}) {
  const scopeId = operationStructureEffectiveOptional(
    values.scope_id,
    source.record?.scope_id,
  );
  const scope = contractId
    ? choices.scopes?.find(
        (item) => item.id === scopeId && item.contractId === contractId,
      )
    : null;
  const keptScope =
    scopeId === source.record?.scope_id &&
    keptReferences.some(
      (item) =>
        item.field === 'scope_id' &&
        item.id === scopeId &&
        item.eligible &&
        item.sourceType === source.record?.source_type &&
        item.sourceId === source.record?.source_id,
    );
  const sourceId = operationStructureEffectiveOptional(
    values.source_id,
    source.record?.source_id,
  );
  const commercial = contractId
    ? choices.commercialSources?.find(
        (item) =>
          item.sourceType === values.source_type &&
          item.sourceId === sourceId &&
          item.contractId === contractId,
      )
    : null;
  if (scopeId)
    return (
      <div
        className="col-span-full space-y-2"
        aria-label="Estimate scope source review"
      >
        <p>
          {values.scope_id === ''
            ? 'The blank estimate scope keeps the saved scope.'
            : 'The selected estimate scope determines the saved source type and reference.'}{' '}
          The entered source fields remain unchanged in this preparation.
        </p>
        {scope ? (
          <>
            <p>
              {scope.label} · {scope.sourceType.replaceAll('_', ' ')}
            </p>
            <p>Source reference used for this scope: {scope.sourceId}</p>
          </>
        ) : keptScope && source.record ? (
          <>
            <p>
              The saved scope and its recorded commercial source remain
              eligible.
            </p>
            <p>
              Recorded source: {source.record.source_type.replaceAll('_', ' ')}
              {source.record.source_id ? ' · ' + source.record.source_id : ''}
            </p>
          </>
        ) : (
          <p>
            This scope needs a current source review before its commercial
            source can be confirmed.
          </p>
        )}
      </div>
    );
  if (values.source_type === 'manual')
    return sourceId ? (
      <p className="col-span-full" role="status">
        A manual work package cannot use a source reference. A blank reference
        keeps an existing reference, so it cannot clear one.
      </p>
    ) : null;
  return (
    <p className="col-span-full" aria-label="Commercial source review">
      {commercial
        ? 'Reviewed commercial source: ' + commercial.label
        : 'Review a current commercial source for this plan before submitting.'}
    </p>
  );
}

function fieldChoices(
  field: OperationField,
  source: OperationStructureFieldSource,
  choices: OperationStructureFieldChoices,
  contractId: string | undefined,
): readonly Choice[] | null {
  switch (field.key) {
    case 'area_id':
      return choices.areas;
    case 'scope_id':
      return contractId
        ? (choices.scopes?.filter((row) => row.contractId === contractId) ??
            null)
        : null;
    case 'owner_id':
    case 'assigned_to':
      return choices.members;
    case 'work_package_id':
      return (
        choices.workPackages?.filter(
          (row) => row.planId === source.target.planId,
        ) ?? null
      );
    case 'milestone_id':
      return (
        choices.milestones?.filter(
          (row) => row.planId === source.target.planId,
        ) ?? null
      );
    case 'predecessor_id':
      return (
        choices.tasks?.filter(
          (row) =>
            row.planId === source.target.planId &&
            row.id !== source.target.recordId,
        ) ?? null
      );
    default:
      return null;
  }
}

export function OperationStructureFields({
  operation,
  values,
  source,
  choices = unavailableChoices,
  contractId,
  keptReferences = [],
  disabled = false,
  readOnly = false,
  change,
}: {
  operation: OperationStructureAction;
  values: OperationStructureForm;
  source: OperationStructureFieldSource;
  choices?: OperationStructureFieldChoices | undefined;
  contractId?: string | undefined;
  keptReferences?: readonly OperationStructureKeptReference[] | undefined;
  disabled?: boolean;
  readOnly?: boolean;
  change?: (value: OperationStructureForm) => void;
}) {
  const prefix = useId();
  const form = parseOperationStructureForm(operation, values);
  const definition = operationDefinitions[operation];
  if (
    readOnly ||
    !form ||
    !definition ||
    definition.entity !== source.entity ||
    (!source.record && !operation.startsWith('save_'))
  )
    return <OperationStructureRaw values={values} />;
  const blocked = disabled || !change;
  const fields = definition.fields.filter(
    (field) => !['id', 'version', 'project_id', 'plan_id'].includes(field.key),
  );
  const raw = form as Record<string, string>;
  const existing = source.record as Record<string, unknown> | null;
  const update = (key: string, value: string) => {
    if (blocked) return;
    const next = editOperationStructureField(operation, form, key, value);
    if (next) change?.(next);
  };
  const selectedPredecessor =
    'predecessor_id' in form
      ? choices.tasks?.find(
          (row) =>
            row.id === form.predecessor_id &&
            row.planId === source.target.planId &&
            row.id !== source.target.recordId,
        )
      : null;
  const dates = 'planned_start' in form ? form : null;
  const selectedRelationship =
    selectedPredecessor && choices.dependencies !== null
      ? choices.dependencies.some(
          (row) =>
            row.planId === source.target.planId &&
            row.taskId === source.target.recordId &&
            row.predecessorId === selectedPredecessor.id,
        )
      : null;
  return (
    <div
      className="grid gap-4 sm:grid-cols-2"
      aria-label="Structure preparation fields"
    >
      {operation.startsWith('save_') && (
        <p className="col-span-full text-sm">
          The project and execution plan are fixed for this preparation.{' '}
          {source.record
            ? 'Blank optional fields keep their saved values. Existing dates and references cannot be cleared here.'
            : 'Blank optional fields use the defaults for a new record.'}
        </p>
      )}
      {fields.map((field) => {
        const id = prefix + field.key;
        const value = raw[field.key]!;
        const rows = field.reference
          ? fieldChoices(field, source, choices, contractId)
          : field.options?.map((option) => ({
              id: option,
              label: option.replaceAll('_', ' '),
            }));
        const multiline =
          field.type === 'textarea' || field.key === 'description';
        const saved = existing?.[field.key];
        const savedText =
          typeof saved === 'string' || typeof saved === 'number'
            ? String(saved)
            : '';
        const keptReference =
          field.reference && savedText && (value === '' || value === savedText)
            ? keptReferences.find(
                (item) => item.field === field.key && item.id === savedText,
              )
            : undefined;
        const hintId = id + '-hint';
        return (
          <div key={field.key} className={multiline ? 'col-span-full' : ''}>
            <label htmlFor={id} className="mb-1 block text-sm">
              {field.label}
              {field.required ? ' *' : ''}
            </label>
            {field.reference || field.options ? (
              <select
                id={id}
                aria-label={field.label}
                aria-required={field.required}
                aria-describedby={hintId}
                className="w-full rounded border p-2"
                value={value}
                disabled={blocked || rows === null}
                onChange={(event) => update(field.key, event.target.value)}
              >
                <option value="">
                  {field.required
                    ? 'Select…'
                    : source.record
                      ? 'Keep saved value'
                      : 'No selection'}
                </option>
                {value && !rows?.some((row) => row.id === value) && (
                  <option value={value}>Saved choice: {value}</option>
                )}
                {rows?.map((row) => (
                  <option value={row.id} key={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            ) : multiline ? (
              <textarea
                id={id}
                aria-label={field.label}
                aria-required={field.required}
                aria-describedby={hintId}
                className="w-full rounded border p-2"
                value={value}
                maxLength={16000}
                disabled={blocked}
                onChange={(event) => update(field.key, event.target.value)}
              />
            ) : (
              <input
                id={id}
                aria-label={field.label}
                aria-required={field.required}
                aria-describedby={hintId}
                className="w-full rounded border p-2"
                type="text"
                inputMode={field.type === 'decimal' ? 'decimal' : undefined}
                maxLength={
                  field.key === 'name' || field.key === 'title' ? 16000 : 128
                }
                value={value}
                disabled={blocked}
                onChange={(event) => update(field.key, event.target.value)}
              />
            )}
            <div
              id={hintId}
              className="mt-1 space-y-1 whitespace-pre-wrap text-xs"
            >
              {field.reference && rows === null && (
                <p>Choices are unavailable for this source.</p>
              )}
              {field.reference && rows?.length === 0 && (
                <p>No current choices are available.</p>
              )}
              {keptReference && (
                <p>
                  {keptReference.eligible
                    ? 'The saved reference remains eligible.'
                    : 'The saved reference needs an eligible current replacement before submission.'}
                </p>
              )}
              {source.record && !field.required && (
                <p>
                  Blank keeps the saved value:{' '}
                  {savedText === '' ? 'Not set' : savedText}
                </p>
              )}
              {field.type === 'date' && <p>Dates use YYYY-MM-DD.</p>}
              {field.type === 'integer' && (
                <p>
                  The sequence is checked when you submit; your entered text is
                  retained.
                </p>
              )}
            </div>
          </div>
        );
      })}
      {operation === 'save_work_packages' &&
        source.entity === 'work_packages' && (
          <WorkSourceReview
            values={form as OperationStructureWorkForm}
            source={source}
            choices={choices}
            contractId={contractId}
            keptReferences={keptReferences}
          />
        )}
      {dates && (
        <div
          className="col-span-full space-y-1"
          aria-label="Effective planned dates"
        >
          <p>
            Planned start after this save:{' '}
            {operationStructureEffectiveOptional(
              dates.planned_start,
              typeof existing?.planned_start === 'string'
                ? existing.planned_start
                : null,
            ) || 'Not set'}
          </p>
          <p>
            Planned end after this save:{' '}
            {operationStructureEffectiveOptional(
              dates.planned_end,
              typeof existing?.planned_end === 'string'
                ? existing.planned_end
                : null,
            ) || 'Not set'}
          </p>
        </div>
      )}
      {'predecessor_id' in form &&
        source.entity === 'project_tasks' &&
        source.record && (
          <div
            className="col-span-full space-y-2"
            aria-label="Dependency review"
          >
            <p>
              {operation === 'dependency_add'
                ? 'Add a task that must precede this task.'
                : 'Remove the selected predecessor relationship from this task.'}
            </p>
            {selectedPredecessor && (
              <p>
                Requested relationship: {source.record.title} follows{' '}
                {selectedPredecessor.label}.
              </p>
            )}
            {selectedRelationship !== null ? (
              <p>
                {selectedRelationship
                  ? 'The selected relationship is currently recorded.'
                  : 'The selected relationship is not currently recorded.'}
              </p>
            ) : choices.dependencies === null ? (
              <p>
                Current predecessor relationships are unavailable. Review the
                complete current source before submitting.
              </p>
            ) : null}
            <p>
              Task progress and completion remain unchanged by this dependency
              edit.
            </p>
          </div>
        )}
    </div>
  );
}
