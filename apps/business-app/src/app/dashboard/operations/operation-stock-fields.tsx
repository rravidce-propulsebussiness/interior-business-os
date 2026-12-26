'use client';
import { useId } from 'react';
import { operationDefinitions } from '@business-os/core/operations-command';
import { editOperationStockField } from './operation-stock-form';
import { operationStockChoiceLabel } from './operation-stock-model';
import {
  OPERATION_STOCK_RAW_SHORT,
  OPERATION_STOCK_RAW_TEXT,
  type OperationStockAction,
  type OperationStockChoices,
  type OperationStockForm,
  type OperationStockFragment,
  type OperationStockReview,
  type OperationStockSource,
} from './operation-stock-types';

export function OperationStockRaw({ values }: { values: unknown }) {
  return (
    <pre
      className="whitespace-pre-wrap break-words rounded border p-3 text-sm"
      aria-label="Exact saved stock values"
    >
      {JSON.stringify(values, null, 2)}
    </pre>
  );
}

export function operationStockRequiredFieldsMessage(
  operation: OperationStockAction,
  values: OperationStockForm,
): string {
  return operation === 'stock_issue_to_site' &&
    'received_by' in values &&
    values.received_by === ''
    ? 'Enter Received by before submitting this issue.'
    : '';
}

export function OperationStockSourceSummary({
  source,
  original = false,
}: {
  source: OperationStockReview | OperationStockSource | null;
  original?: boolean;
}) {
  if (!source)
    return (
      <p role="status">
        No stock source has been captured for this preparation. Its raw fields
        can be saved before all selections are complete.
      </p>
    );
  const selected = source.fragments,
    rows: [string, OperationStockFragment | null][] = [
      ['Accepted receipt item', selected.receipt],
      ['Receipt lot', selected.lot],
      ['Source location', selected.source],
      ['Destination', selected.destination],
      ['Approved request item', selected.requestItem],
      ['Original issue', selected.originalIssue],
      ['Original movement', selected.original],
      ['Area', selected.area],
      ['Task', selected.task],
      ['Work package', selected.package],
      ['Estimate line', selected.estimateLine],
    ];
  return (
    <section
      className="space-y-3"
      aria-label={original ? 'Original stock source' : 'Reviewed stock source'}
    >
      <p>
        {source.projectId === null
          ? 'Company stock — no project'
          : 'Project stock movement'}
      </p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {rows
          .filter(([, fragment]) => fragment !== null)
          .map(([label, fragment]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{operationStockChoiceLabel(fragment!)}</dd>
            </div>
          ))}
      </dl>
      {selected.sourceBalance && (
        <p>
          Reviewed source balance:{' '}
          {selected.sourceBalance.kind === 'known'
            ? selected.sourceBalance.fragment.body.quantity
            : '0 (no recorded movement for this lot and location)'}
        </p>
      )}
      {selected.original && (
        <p>
          The reversal keeps the original movement and reverses its exact ledger
          rows. Its original document remains retained.
        </p>
      )}
      {source.operation === 'stock_count' && (
        <p>
          A stock count records the counted quantity even when its difference is
          zero.
        </p>
      )}
      {source.base.blockers.map((message) => (
        <p role="status" key={message}>
          {message}
        </p>
      ))}
      <details>
        <summary>
          Exact {original ? 'original' : 'reviewed'} stock source evidence
        </summary>
        <OperationStockRaw values={source} />
      </details>
    </section>
  );
}

function rowsFor(
  operation: OperationStockAction,
  key: string,
  choices?: OperationStockChoices,
): OperationStockFragment[] | null {
  if (!choices) return null;
  const map: Record<string, keyof OperationStockChoices> = {
    receipt_item_id: 'receipts',
    lot_id: 'lots',
    source_location_id: 'locations',
    destination_location_id: 'locations',
    request_item_id: 'requestItems',
    original_transaction_id:
      operation === 'stock_reversal' ? 'reversals' : 'issues',
    area_id: 'areas',
    task_id: 'tasks',
    work_package_id: 'packages',
    estimate_line_id: 'estimateLines',
  };
  const category = map[key];
  return category ? choices[category] : null;
}

export function OperationStockFields({
  operation,
  values,
  choices,
  disabled,
  readOnly = false,
  usage = false,
  change,
}: {
  operation: OperationStockAction;
  values: OperationStockForm;
  review?: OperationStockReview | OperationStockSource | null;
  choices?: OperationStockChoices | undefined;
  disabled: boolean;
  readOnly?: boolean;
  usage?: boolean;
  change: (values: OperationStockForm) => void;
}) {
  const prefix = useId(),
    definition = operationDefinitions[operation];
  if (readOnly) return <OperationStockRaw values={values} />;
  const update = (key: string, value: string) => {
      const next = editOperationStockField(operation, values, key, value);
      if (next) change(next);
    },
    raw = values as unknown as Record<string, string>;
  return (
    <div
      className="grid gap-4 sm:grid-cols-2"
      aria-label={usage ? 'Record stock usage fields' : 'Stock movement fields'}
    >
      {!usage && (
        <p className="sm:col-span-2">
          {values.project_id === ''
            ? 'Company stock — no project'
            : 'Selected project: ' + values.project_id}
        </p>
      )}
      {definition?.fields
        .filter(
          (field) =>
            field.key !== 'project_id' &&
            (!usage || ['quantity', 'reason'].includes(field.key)),
        )
        .map((field) => {
          const value = raw[field.key] ?? '',
            id = prefix + field.key,
            rows = Boolean(field.reference)
              ? rowsFor(operation, field.key, choices)
              : null;
          return (
            <div
              className={field.key === 'reason' ? 'sm:col-span-2' : ''}
              key={field.key}
            >
              <label htmlFor={id} className="mb-1 block text-sm">
                {field.label}
              </label>
              {Boolean(field.reference) ? (
                <>
                  <select
                    id={id}
                    name={field.key}
                    aria-label={field.label}
                    className="w-full rounded border p-2"
                    required={field.required}
                    disabled={disabled || rows === null}
                    value={value}
                    onChange={(event) => update(field.key, event.target.value)}
                  >
                    <option value="">
                      {field.required ? 'Select…' : 'None'}
                    </option>
                    {value && !rows?.some((row) => row.proof.id === value) && (
                      <option value={value}>Saved choice: {value}</option>
                    )}
                    {rows?.map((row) => (
                      <option key={row.proof.id} value={row.proof.id}>
                        {operationStockChoiceLabel(row)}
                      </option>
                    ))}
                  </select>
                  {rows === null && (
                    <p className="text-sm">
                      Current choices are unavailable for this field.
                    </p>
                  )}
                </>
              ) : field.key === 'reason' ? (
                <textarea
                  id={id}
                  name={field.key}
                  aria-label={field.label}
                  className="w-full rounded border p-2"
                  required={field.required}
                  maxLength={OPERATION_STOCK_RAW_TEXT}
                  disabled={disabled}
                  value={value}
                  onChange={(event) => update(field.key, event.target.value)}
                />
              ) : (
                <input
                  id={id}
                  name={field.key}
                  aria-label={field.label}
                  className="w-full rounded border p-2"
                  type="text"
                  inputMode={field.type === 'decimal' ? 'decimal' : 'text'}
                  required={field.required}
                  maxLength={
                    field.key === 'received_by'
                      ? OPERATION_STOCK_RAW_TEXT
                      : OPERATION_STOCK_RAW_SHORT
                  }
                  placeholder={
                    field.type === 'date' ? 'YYYY-MM-DD (optional)' : undefined
                  }
                  disabled={disabled}
                  value={value}
                  onChange={(event) => update(field.key, event.target.value)}
                />
              )}
            </div>
          );
        })}
      {!usage && operation !== 'stock_reversal' && (
        <p className="text-sm sm:col-span-2">
          A blank movement date uses the server date when the movement is
          delivered. Optional blank references remain unset.
        </p>
      )}
    </div>
  );
}
