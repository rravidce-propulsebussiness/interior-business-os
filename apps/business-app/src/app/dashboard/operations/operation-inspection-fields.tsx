'use client';
import { useId } from 'react';
import {
  OPERATION_INSPECTION_DECISIONS,
  OPERATION_INSPECTION_MAX_ITEMS,
  OPERATION_INSPECTION_RAW_SHORT,
  OPERATION_INSPECTION_RAW_TEXT,
  OPERATION_INSPECTION_RESULTS,
  type OperationInspectionAction,
  type OperationInspectionChoices,
  type OperationInspectionForm,
  type OperationInspectionRecord,
  type OperationInspectionReview,
  type OperationInspectionSource,
  type OperationInspectionTemplateSnapshot,
} from './operation-inspection-types';

export function OperationInspectionRaw({
  values,
}: {
  values: OperationInspectionForm;
}) {
  return (
    <pre
      className="whitespace-pre-wrap break-words rounded border p-3 text-sm"
      aria-label="Exact saved inspection values"
    >
      {JSON.stringify(values, null, 2)}
    </pre>
  );
}

function FrozenTemplate({
  template,
  isFinal,
  mandatory,
}: {
  template: OperationInspectionTemplateSnapshot;
  isFinal: boolean;
  mandatory: boolean;
}) {
  return (
    <div className="space-y-2" aria-label="Frozen inspection checklist">
      <p>
        {template.name} · template version {template.version} ·{' '}
        {isFinal ? 'Final inspection' : 'Inspection'} ·{' '}
        {mandatory ? 'Mandatory' : 'Optional'}
      </p>
      <ul>
        {template.checklist.map((item) => (
          <li className="whitespace-pre-wrap" key={item.key}>
            {item.label} · {item.required ? 'Required' : 'Optional'}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function OperationInspectionSourceSummary({
  source,
  original = false,
}: {
  source: OperationInspectionReview | OperationInspectionSource | null;
  original?: boolean;
}) {
  if (!source)
    return (
      <p role="status">
        No inspection source has been captured for this preparation. Its raw
        fields can be saved before all selections are complete.
      </p>
    );
  if (source.operation === 'inspection_create') {
    const selected = source.fragments,
      template =
        selected.predecessor?.body.templateSnapshot ??
        selected.template?.body.snapshot;
    return (
      <div
        className="space-y-3"
        aria-label={
          original ? 'Original inspection source' : 'Reviewed inspection source'
        }
      >
        <p>
          {selected.predecessor
            ? 'Reinspection of ' + selected.predecessor.body.number
            : 'New independent inspection'}
        </p>
        {selected.predecessor && (
          <p>
            Previous result:{' '}
            {selected.predecessor.body.status.replaceAll('_', ' ')}. The new
            inspection inherits that record’s frozen checklist and inspection
            requirements.
          </p>
        )}
        {template ? (
          <FrozenTemplate
            template={template}
            isFinal={selected.predecessor?.body.isFinal ?? template.is_final}
            mandatory={
              selected.predecessor?.body.mandatory ?? template.mandatory
            }
          />
        ) : (
          <p>
            Template selection is unfinished or unavailable for this review.
          </p>
        )}
        <dl className="grid gap-2 sm:grid-cols-2">
          <div>
            <dt>Inspector</dt>
            <dd>{selected.inspector?.body.label ?? 'Not yet reviewed'}</dd>
          </div>
          <div>
            <dt>Area</dt>
            <dd>{selected.area?.body.name ?? 'No reviewed area'}</dd>
          </div>
          <div>
            <dt>Work package</dt>
            <dd>{selected.package?.body.name ?? 'No reviewed work package'}</dd>
          </div>
        </dl>
        {source.base.blockers.map((message) => (
          <p role="status" key={message}>
            {message}
          </p>
        ))}
      </div>
    );
  }
  const record = source.record;
  return (
    <div
      className="space-y-3"
      aria-label={
        original ? 'Original inspection source' : 'Reviewed inspection source'
      }
    >
      <p>
        <strong>{record.number}</strong> · {record.status.replaceAll('_', ' ')}{' '}
        · version {record.version} · {record.inspection_date}
      </p>
      <FrozenTemplate
        template={record.template_snapshot}
        isFinal={record.is_final}
        mandatory={record.mandatory}
      />
      <div className="bos-table-wrap">
        <table className="bos-table">
          <thead>
            <tr>
              <th>Frozen checklist item</th>
              <th>Required</th>
              <th>Saved result</th>
              <th>Saved note</th>
            </tr>
          </thead>
          <tbody>
            {record.checklist.map((item) => (
              <tr key={item.key}>
                <td className="whitespace-pre-wrap">{item.label}</td>
                <td>{item.required ? 'Required' : 'Optional'}</td>
                <td>{item.result.replaceAll('_', ' ')}</td>
                <td className="whitespace-pre-wrap">{item.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="whitespace-pre-wrap">
        Saved notes: {record.notes || 'None'}
      </p>
      <p className="text-sm">
        Existing inspection references, date and frozen checklist stay with the
        record. Blank notes keep the saved notes.
      </p>
    </div>
  );
}

export function OperationInspectionFields({
  operation,
  values,
  review,
  record = null,
  choices,
  disabled,
  readOnly = false,
  change,
}: {
  operation: OperationInspectionAction;
  values: OperationInspectionForm;
  review?: OperationInspectionReview | OperationInspectionSource | null;
  record?: OperationInspectionRecord | null;
  choices?: OperationInspectionChoices | undefined;
  disabled: boolean;
  readOnly?: boolean;
  change: (values: OperationInspectionForm) => void;
}) {
  const prefix = useId(),
    control = 'w-full rounded border p-2';
  if (readOnly) return <OperationInspectionRaw values={values} />;
  const reference = (
    key: string,
    label: string,
    value: string,
    rows: { id: string; label: string }[] | null,
    update: (value: string) => void,
    optional = false,
  ) => (
    <div key={key}>
      <label htmlFor={prefix + key} className="mb-1 block text-sm">
        {label}
      </label>
      <select
        id={prefix + key}
        aria-label={label}
        className={control}
        disabled={disabled || rows === null}
        value={value}
        onChange={(event) => update(event.target.value)}
      >
        <option value="">{optional ? 'None' : 'Select…'}</option>
        {value && !rows?.some((row) => row.id === value) && (
          <option value={value}>Saved choice: {value}</option>
        )}
        {rows?.map((row) => (
          <option key={row.id} value={row.id}>
            {row.label}
          </option>
        ))}
      </select>
      {rows === null && (
        <p className="text-sm">
          Current choices are unavailable for this field.
        </p>
      )}
    </div>
  );
  const notes = (
    <div>
      <label htmlFor={prefix + 'notes'} className="mb-1 block text-sm">
        Notes
      </label>
      <textarea
        id={prefix + 'notes'}
        aria-label="Notes"
        className={control}
        disabled={disabled}
        maxLength={OPERATION_INSPECTION_RAW_TEXT}
        value={values.notes}
        onChange={(event) => change({ ...values, notes: event.target.value })}
      />
    </div>
  );
  if (operation === 'inspection_create' && 'template_id' in values) {
    const selectedTemplate = choices?.templates?.find(
        (item) => item.proof.id === values.template_id,
      ),
      selectedPredecessor = choices?.predecessors?.find(
        (item) => item.proof.id === values.predecessor_id,
      ),
      snapshot =
        selectedPredecessor?.body.templateSnapshot ??
        selectedTemplate?.body.snapshot;
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={prefix + 'project'} className="mb-1 block text-sm">
              Project
            </label>
            <input
              id={prefix + 'project'}
              aria-label="Project"
              className={control}
              readOnly
              value={values.project_id}
            />
          </div>
          {reference(
            'template',
            'Template',
            values.template_id,
            choices?.templates?.map((item) => ({
              id: item.proof.id,
              label: item.body.snapshot.name,
            })) ?? null,
            (value) => change({ ...values, template_id: value }),
          )}
          {reference(
            'area',
            'Area',
            values.area_id,
            choices?.areas?.map((item) => ({
              id: item.proof.id,
              label: item.body.name,
            })) ?? null,
            (value) => change({ ...values, area_id: value }),
            true,
          )}
          {reference(
            'package',
            'Work package',
            values.work_package_id,
            choices?.packages?.map((item) => ({
              id: item.proof.id,
              label: item.body.name,
            })) ?? null,
            (value) => change({ ...values, work_package_id: value }),
            true,
          )}
          {reference(
            'predecessor',
            'Failed inspection to reinspect',
            values.predecessor_id,
            choices?.predecessors?.map((item) => ({
              id: item.proof.id,
              label:
                item.body.number +
                ' · ' +
                item.body.status.replaceAll('_', ' '),
            })) ?? null,
            (value) => change({ ...values, predecessor_id: value }),
            true,
          )}
          {reference(
            'inspector',
            'Inspector',
            values.inspector_id,
            choices?.inspectors?.map((item) => ({
              id: item.proof.id,
              label: item.body.label,
            })) ?? null,
            (value) => change({ ...values, inspector_id: value }),
          )}
          <div>
            <label htmlFor={prefix + 'date'} className="mb-1 block text-sm">
              Inspection date
            </label>
            <input
              id={prefix + 'date'}
              aria-label="Inspection date"
              className={control}
              type="text"
              placeholder="YYYY-MM-DD"
              disabled={disabled}
              maxLength={OPERATION_INSPECTION_RAW_SHORT}
              value={values.inspection_date}
              onChange={(event) =>
                change({ ...values, inspection_date: event.target.value })
              }
            />
            <p className="text-sm">
              A blank date uses the server’s current date when the original
              command is delivered. Unfinished text stays saved until reviewed.
            </p>
          </div>
        </div>
        {snapshot && (
          <div
            className="space-y-2 rounded border p-3"
            aria-label="Selected inspection template"
          >
            <p>Selected checklist for review</p>
            <FrozenTemplate
              template={snapshot}
              isFinal={selectedPredecessor?.body.isFinal ?? snapshot.is_final}
              mandatory={
                selectedPredecessor?.body.mandatory ?? snapshot.mandatory
              }
            />
            {selectedPredecessor && (
              <p>
                Reinspection keeps the predecessor’s checklist and requirements.
                Its matching template must still be active for creation.
              </p>
            )}
          </div>
        )}
        {notes}
      </div>
    );
  }
  if (operation === 'inspection_create' || !('results' in values))
    return <OperationInspectionRaw values={values} />;
  const original = review && 'record' in review ? review.record : record,
    missing =
      original?.template_snapshot.checklist.filter(
        (item) => !values.results.some((answer) => answer.key === item.key),
      ) ?? [];
  return (
    <div className="space-y-4">
      <fieldset className="space-y-3 rounded border p-3">
        <legend>Checklist results</legend>
        {values.results.map((item, index) => {
          const frozen = original?.template_snapshot.checklist.find(
              (check) => check.key === item.key,
            ),
            update = (patch: Partial<typeof item>) =>
              change({
                ...values,
                results: values.results.map((row, i) =>
                  i === index ? { ...row, ...patch } : row,
                ),
              });
          return (
            <div
              className="grid gap-3 border-b pb-3 sm:grid-cols-2"
              key={index}
            >
              <p className="col-span-full whitespace-pre-wrap font-medium">
                {frozen?.label ?? (item.key || 'Unidentified checklist item')} ·{' '}
                {frozen
                  ? frozen.required
                    ? 'Required'
                    : 'Optional'
                  : 'Original checklist match unavailable'}
              </p>
              <div>
                <label htmlFor={prefix + 'key' + index}>Key</label>
                <input
                  id={prefix + 'key' + index}
                  aria-label={'Checklist key ' + (index + 1)}
                  className={control}
                  disabled={disabled}
                  maxLength={OPERATION_INSPECTION_RAW_SHORT}
                  value={item.key}
                  onChange={(event) => update({ key: event.target.value })}
                />
              </div>
              {reference(
                'result' + index,
                'Checklist result ' + (index + 1),
                item.result,
                OPERATION_INSPECTION_RESULTS.map((result) => ({
                  id: result,
                  label: result.replaceAll('_', ' '),
                })),
                (value) => update({ result: value }),
              )}
              <div className="col-span-full">
                <label htmlFor={prefix + 'note' + index}>
                  Note {index + 1}
                </label>
                <textarea
                  id={prefix + 'note' + index}
                  aria-label={'Checklist note ' + (index + 1)}
                  className={control}
                  disabled={disabled}
                  maxLength={OPERATION_INSPECTION_RAW_TEXT}
                  value={item.note}
                  onChange={(event) => update({ note: event.target.value })}
                />
              </div>
              <button
                type="button"
                className="text-left text-xs underline"
                disabled={disabled}
                onClick={() =>
                  change({
                    ...values,
                    results: values.results.filter((_, i) => i !== index),
                  })
                }
              >
                Remove line
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="text-sm underline"
          disabled={
            disabled || values.results.length >= OPERATION_INSPECTION_MAX_ITEMS
          }
          onClick={() =>
            change({
              ...values,
              results: [...values.results, { key: '', result: '', note: '' }],
            })
          }
        >
          Add line
        </button>
        {missing.map((item) => (
          <div key={item.key}>
            <p role="status">
              The saved preparation has no answer for {item.label}.
            </p>
            <button
              type="button"
              disabled={
                disabled ||
                values.results.length >= OPERATION_INSPECTION_MAX_ITEMS
              }
              onClick={() =>
                change({
                  ...values,
                  results: [
                    ...values.results,
                    { key: item.key, result: 'not_checked', note: '' },
                  ],
                })
              }
            >
              Include original item: {item.label}
            </button>
          </div>
        ))}
      </fieldset>
      {operation === 'inspection_approve' &&
        'status' in values &&
        reference(
          'decision',
          'Decision',
          values.status,
          OPERATION_INSPECTION_DECISIONS.map((status) => ({
            id: status,
            label: status.replaceAll('_', ' '),
          })),
          (value) => change({ ...values, status: value }),
        )}
      {operation === 'inspection_approve' && (
        <p className="text-sm">
          Every required item needs a pass or fail answer before any final
          decision. A passed inspection cannot contain a failed item. Finalized
          inspections keep their original checklist and cannot be edited.
        </p>
      )}
      {notes}
      <p className="text-sm">
        Blank notes keep the record’s existing notes. A blank checklist note is
        saved as empty text.
      </p>
    </div>
  );
}
