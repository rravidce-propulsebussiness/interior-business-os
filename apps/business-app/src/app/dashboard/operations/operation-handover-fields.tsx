'use client';
import { useId } from 'react';
import {
  operationHandoverCreateFormSchema,
  operationHandoverFormSchema,
} from './operation-handover-schema';
import type { OperationHandoverRawForm } from './operation-handover-model';
import {
  OPERATION_HANDOVER_RESULTS,
  type OperationHandoverAction,
  type OperationHandoverSource,
  type OperationHandoverTemplate,
} from './operation-handover-types';

export function OperationHandoverRaw({
  values,
}: {
  values: OperationHandoverRawForm;
}) {
  return (
    <pre
      className="whitespace-pre-wrap break-words rounded border p-3 text-sm"
      aria-label="Exact saved handover values"
    >
      {JSON.stringify(values, null, 2)}
    </pre>
  );
}
export function OperationHandoverSourceSummary({
  source,
  original = false,
  templates = [],
}: {
  source: OperationHandoverSource;
  templates?: readonly OperationHandoverTemplate[];
  original?: boolean;
}) {
  const checks = [
    ['tasks_complete', 'Required tasks complete'],
    ['snags_resolved', 'Snags resolved'],
    ['final_passed', 'Final inspection passed'],
    ['inspections_passed', 'Required inspections passed'],
    ['critical_resolved', 'Critical issues resolved'],
  ] as const;
  return (
    <div aria-label="Reviewed handover source" className="space-y-3">
      <p>
        <strong>{source.number ?? 'New handover'}</strong> · {source.status} ·
        plan {source.planNumber} · {source.planStatus.replaceAll('_', ' ')} ·
        plan version {source.target.planVersion}
        {source.target.handoverId !== null
          ? ' · handover version ' + source.target.version
          : ''}
      </p>
      {source.status !== 'new' && (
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
              {source.checklist.map((item) => (
                <tr key={item.key}>
                  <td>{item.label}</td>
                  <td>{item.required ? 'Required' : 'Optional'}</td>
                  <td>{item.result.replaceAll('_', ' ')}</td>
                  <td className="whitespace-pre-wrap">{item.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {templates.length > 0 && (
        <details>
          <summary>
            {original
              ? 'Original handover template inventory'
              : 'Reviewed handover template inventory'}
          </summary>
          <pre className="whitespace-pre-wrap break-words">
            {JSON.stringify(templates, null, 2)}
          </pre>
        </details>
      )}
      <div
        aria-label={
          original
            ? 'Original handover readiness'
            : 'Reviewed handover readiness'
        }
      >
        <p className="font-medium">
          {original
            ? source.readiness.ready
              ? 'Readiness recorded with this original: ready'
              : 'Readiness recorded with this original: incomplete'
            : source.readiness.ready
              ? 'Ready for handover review'
              : 'Handover readiness is incomplete'}
        </p>
        <ul>
          {checks.map(([key, label]) => (
            <li key={key}>
              {label}: {source.readiness[key] ? 'Yes' : 'No'}
            </li>
          ))}
        </ul>
      </div>
      <p className="text-sm">
        Blank handover or warranty dates keep their saved values. Existing dates
        cannot be cleared here.
      </p>
      {source.blockers.map((message) => (
        <p role="status" key={message}>
          {message}
        </p>
      ))}
    </div>
  );
}
export function OperationHandoverFields({
  operation,
  values,
  source,
  templates = [],
  disabled,
  readOnly = false,
  change,
}: {
  operation: OperationHandoverAction;
  values: OperationHandoverRawForm;
  source: OperationHandoverSource | null;
  templates?: readonly OperationHandoverTemplate[];
  disabled: boolean;
  readOnly?: boolean;
  change: (values: OperationHandoverRawForm) => void;
}) {
  const prefix = useId();
  if (readOnly) return <OperationHandoverRaw values={values} />;
  const control = 'w-full rounded border p-2';
  const reference = (
    key: string,
    label: string,
    value: string,
    rows: { id: string; label: string }[],
    update: (value: string) => void,
  ) => (
    <div key={key}>
      <label htmlFor={prefix + key} className="mb-1 block text-sm">
        {label}
      </label>
      <select
        id={prefix + key}
        aria-label={label}
        className={control}
        value={value}
        disabled={disabled}
        onChange={(event) => update(event.target.value)}
      >
        <option value="">Select…</option>
        {value && !rows.some((row) => row.id === value) && (
          <option value={value}>Saved choice: {value}</option>
        )}
        {rows.map((row) => (
          <option key={row.id} value={row.id}>
            {row.label}
          </option>
        ))}
      </select>
    </div>
  );
  const creation = operationHandoverCreateFormSchema.safeParse(values);
  if (operation === 'handover_create' && creation.success) {
    const template = templates.find(
      (item) => item.id === creation.data.template_id,
    );
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        {reference(
          'plan',
          'Execution plan',
          creation.data.plan_id,
          source
            ? [{ id: source.target.planId, label: source.planNumber }]
            : [],
          (value) => change({ ...creation.data, plan_id: value }),
        )}
        {reference(
          'template',
          'Checklist template',
          creation.data.template_id,
          [...templates],
          (value) => change({ ...creation.data, template_id: value }),
        )}
        {template && (
          <div
            className="col-span-full space-y-2"
            aria-label="Selected checklist template"
          >
            <p>
              {template.label} · template version {template.version}
            </p>
            <ul>
              {template.checklist.map((item) => (
                <li key={item.key}>
                  {item.label} · {item.required ? 'Required' : 'Optional'}
                </li>
              ))}
            </ul>
            <p className="text-sm">
              Creating the handover stores this checklist with the record.
            </p>
          </div>
        )}
      </div>
    );
  }
  const form = operationHandoverFormSchema.safeParse(values);
  if (!form.success || operation === 'handover_create')
    return <OperationHandoverRaw values={values} />;
  const raw = form.data;
  const notes = [
    ['customer_notes', 'Customer notes'],
    ['internal_notes', 'Internal notes'],
    ['acknowledgement', 'Acknowledgement evidence'],
    ['commercial_review', 'Commercial review'],
    ['materials_review', 'Material reconciliation'],
  ] as const;
  const dates = [
    ['handover_date', 'Handover date'],
    ['warranty_start', 'Warranty start'],
    ['warranty_end', 'Warranty end'],
  ] as const;
  const missing =
    source?.checklist.filter(
      (item) => !raw.results.some((result) => result.key === item.key),
    ) ?? [];
  return (
    <div className="space-y-4">
      <fieldset className="space-y-3 rounded border p-3">
        <legend>Frozen handover checklist</legend>
        {raw.results.map((item, index) => {
          const original = source?.checklist.find(
            (row) => row.key === item.key,
          );
          const update = (patch: Partial<typeof item>) =>
            change({
              ...raw,
              results: raw.results.map((row, i) =>
                i === index ? { ...row, ...patch } : row,
              ),
            });
          return (
            <div
              key={index + ':' + item.key}
              className="grid gap-3 border-b pb-3 sm:grid-cols-2"
            >
              <p className="col-span-full font-medium">
                {original?.label ?? (item.key || 'Unidentified checklist item')}{' '}
                ·{' '}
                {original
                  ? original.required
                    ? 'Required'
                    : 'Optional'
                  : 'Original checklist match unavailable'}
              </p>
              {reference(
                'result' + index,
                'Checklist result ' + (index + 1),
                item.result,
                OPERATION_HANDOVER_RESULTS.map((result) => ({
                  id: result,
                  label: result.replaceAll('_', ' '),
                })),
                (value) => update({ result: value }),
              )}
              <div>
                <label
                  htmlFor={prefix + 'note' + index}
                  className="mb-1 block text-sm"
                >
                  Checklist note {index + 1}
                </label>
                <textarea
                  id={prefix + 'note' + index}
                  aria-label={'Checklist note ' + (index + 1)}
                  className={control}
                  maxLength={6000}
                  disabled={disabled}
                  value={item.note}
                  onChange={(event) => update({ note: event.target.value })}
                />
              </div>
            </div>
          );
        })}
        {missing.map((item) => (
          <div key={item.key}>
            <p role="status">
              The saved preparation has no answer for {item.label}.
            </p>
            <button
              type="button"
              className="text-sm underline"
              disabled={disabled}
              onClick={() =>
                change({
                  ...raw,
                  results: [
                    ...raw.results,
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
      <div className="grid gap-4 sm:grid-cols-2">
        {notes.map(([key, label]) => (
          <div key={key}>
            <label htmlFor={prefix + key} className="mb-1 block text-sm">
              {label}
            </label>
            <textarea
              id={prefix + key}
              aria-label={label}
              className={control}
              maxLength={16000}
              disabled={disabled}
              value={raw[key]}
              onChange={(event) =>
                change({ ...raw, [key]: event.target.value })
              }
            />
          </div>
        ))}
      </div>
      <fieldset className="space-y-3">
        <legend>Handover and warranty dates</legend>
        <p className="text-sm">
          Blank dates keep their saved values. Existing dates cannot be cleared
          here.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          {dates.map(([key, label]) => (
            <div key={key}>
              <label htmlFor={prefix + key} className="mb-1 block text-sm">
                {label}
              </label>
              <input
                id={prefix + key}
                aria-label={label}
                className={control}
                type="text"
                placeholder="YYYY-MM-DD"
                maxLength={128}
                disabled={disabled}
                value={raw[key]}
                onChange={(event) =>
                  change({ ...raw, [key]: event.target.value })
                }
              />
              {source?.values[key] && (
                <p className="text-xs">Saved date: {source.values[key]}</p>
              )}
            </div>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
