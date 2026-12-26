'use client';
import { useId } from 'react';
import { operationRequestCreateFormSchema } from './operation-request-schema';
import {
  OPERATION_REQUEST_MAX_ITEMS,
  type OperationRequestAction,
  type OperationRequestChoices,
  type OperationRequestForm,
  type OperationRequestSource,
} from './operation-request-types';

const emptyChoices: OperationRequestChoices = {
  stores: [],
  sites: [],
  materials: [],
};
export function OperationRequestRaw({
  values,
}: {
  values: OperationRequestForm;
}) {
  return (
    <pre
      className="whitespace-pre-wrap break-words rounded border p-3 text-sm"
      aria-label="Exact saved request values"
    >
      {JSON.stringify(values, null, 2)}
    </pre>
  );
}
export function OperationRequestSourceSummary({
  source,
  choices = emptyChoices,
}: {
  source: OperationRequestSource;
  choices?: OperationRequestChoices;
}) {
  if (source.status === 'new')
    return (
      <p>
        Prepare a request for this project using the complete current store,
        site and material choices. Approval and stock issue remain separate
        server decisions.
      </p>
    );
  const label = (id: string | null) =>
    [...choices.stores, ...choices.sites].find((s) => s.id === id)?.label ??
    id ??
    'Unavailable';
  return (
    <div aria-label="Reviewed request source" className="space-y-3">
      <p>
        <strong>{source.requestNumber}</strong> ·{' '}
        {source.status.replaceAll('_', ' ')} · version {source.target.version}
      </p>
      <p>
        From {label(source.sourceLocationId)} to{' '}
        {label(source.destinationLocationId)}
      </p>
      <p className="whitespace-pre-wrap">{source.reason}</p>
      <div className="bos-table-wrap">
        <table className="bos-table">
          <thead>
            <tr>
              <th>Material</th>
              <th>Requested</th>
              <th>Total approved</th>
            </tr>
          </thead>
          <tbody>
            {source.items.map((item) => (
              <tr key={item.id}>
                <td>
                  {choices.materials.find((m) => m.id === item.variantId)
                    ?.label ?? item.variantId}
                </td>
                <td>
                  {item.quantity} {item.unit}
                </td>
                <td>
                  {item.approvedQuantity ?? '0'} {item.unit}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {source.blockers.map((message) => (
        <p role="status" key={message}>
          {message}
        </p>
      ))}
    </div>
  );
}
export function OperationRequestFields({
  operation,
  values,
  source,
  choices = emptyChoices,
  disabled,
  readOnly = false,
  change,
}: {
  operation: OperationRequestAction;
  values: OperationRequestForm;
  source: OperationRequestSource | null;
  choices?: OperationRequestChoices;
  disabled: boolean;
  readOnly?: boolean;
  change: (values: OperationRequestForm) => void;
}) {
  const prefix = useId();
  if (readOnly) return <OperationRequestRaw values={values} />;
  const control = 'w-full rounded border p-2';
  const reference = (
    key: string,
    label: string,
    value: string,
    rows: { id: string; label: string }[],
    onChange: (value: string) => void,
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
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select…</option>
        {value && !rows.some((r) => r.id === value) && (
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
  const creation = operationRequestCreateFormSchema.safeParse(values);
  if (operation === 'request_create' && creation.success)
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        {reference(
          'store',
          'Source store',
          creation.data.source_location_id,
          choices.stores,
          (value) => change({ ...creation.data, source_location_id: value }),
        )}
        {reference(
          'site',
          'Destination project site',
          creation.data.destination_location_id,
          choices.sites,
          (value) =>
            change({ ...creation.data, destination_location_id: value }),
        )}
        <div className="col-span-full">
          <label htmlFor={prefix + 'reason'} className="mb-1 block text-sm">
            Reason for request
          </label>
          <textarea
            id={prefix + 'reason'}
            aria-label="Reason for request"
            className={control}
            maxLength={16000}
            disabled={disabled}
            value={creation.data.reason}
            onChange={(event) =>
              change({ ...creation.data, reason: event.target.value })
            }
          />
        </div>
        <fieldset className="col-span-full space-y-3 rounded border p-3">
          <legend>Requested materials</legend>
          {creation.data.items.map((item, index) => {
            const update = (patch: Partial<typeof item>) =>
              change({
                ...creation.data,
                items: creation.data.items.map((row, i) =>
                  i === index ? { ...row, ...patch } : row,
                ),
              });
            return (
              <div
                className="grid gap-3 border-b pb-3 sm:grid-cols-3"
                key={index}
              >
                {reference(
                  'material' + index,
                  'Material ' + (index + 1),
                  item.variant_id,
                  choices.materials,
                  (value) =>
                    update({
                      variant_id: value,
                      unit:
                        choices.materials.find((m) => m.id === value)?.unit ??
                        item.unit,
                    }),
                )}
                <div>
                  <label
                    htmlFor={prefix + 'unit' + index}
                    className="mb-1 block text-sm"
                  >
                    Unit {index + 1}
                  </label>
                  <input
                    id={prefix + 'unit' + index}
                    aria-label={'Unit ' + (index + 1)}
                    className={control}
                    maxLength={128}
                    value={item.unit}
                    disabled={disabled}
                    onChange={(event) => update({ unit: event.target.value })}
                  />
                </div>
                <div>
                  <label
                    htmlFor={prefix + 'quantity' + index}
                    className="mb-1 block text-sm"
                  >
                    Quantity {index + 1}
                  </label>
                  <input
                    id={prefix + 'quantity' + index}
                    aria-label={'Quantity ' + (index + 1)}
                    className={control}
                    type="text"
                    inputMode="decimal"
                    maxLength={128}
                    value={item.quantity}
                    disabled={disabled}
                    onChange={(event) =>
                      update({ quantity: event.target.value })
                    }
                  />
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  className="text-left text-xs underline"
                  onClick={() =>
                    change({
                      ...creation.data,
                      items: creation.data.items.filter((_, i) => i !== index),
                    })
                  }
                >
                  Remove request line {index + 1}
                </button>
              </div>
            );
          })}
          <button
            type="button"
            disabled={
              disabled ||
              creation.data.items.length >= OPERATION_REQUEST_MAX_ITEMS
            }
            className="text-sm underline"
            onClick={() =>
              change({
                ...creation.data,
                items: [
                  ...creation.data.items,
                  { variant_id: '', unit: '', quantity: '' },
                ],
              })
            }
          >
            Add request line
          </button>
        </fieldset>
      </div>
    );
  if (
    operation === 'request_approve' &&
    'items' in values &&
    !('source_location_id' in values)
  )
    return (
      <fieldset className="space-y-3">
        <legend>Total approved quantities</legend>
        <p className="text-sm">
          Review every requested item. Each value is the total approved
          quantity, including any earlier approval. It cannot decrease or exceed
          the requested quantity.
        </p>
        {values.items.map((item, index) => {
          const original = source?.items.find((row) => row.id === item.id);
          return (
            <div key={item.id || index}>
              <label
                htmlFor={prefix + 'approved' + index}
                className="mb-1 block text-sm"
              >
                {original
                  ? (choices.materials.find((m) => m.id === original.variantId)
                      ?.label ?? original.variantId)
                  : item.id || 'Unidentified item'}{' '}
                · requested {original?.quantity ?? 'unavailable'}{' '}
                {original?.unit ?? ''}, previously approved{' '}
                {original?.approvedQuantity ?? '0'}
              </label>
              <input
                id={prefix + 'approved' + index}
                aria-label={'Total approved quantity ' + (index + 1)}
                className={control}
                type="text"
                inputMode="decimal"
                maxLength={128}
                disabled={disabled}
                value={item.approved_quantity}
                onChange={(event) =>
                  change({
                    items: values.items.map((row, i) =>
                      i === index
                        ? { ...row, approved_quantity: event.target.value }
                        : row,
                    ),
                  })
                }
              />
            </div>
          );
        })}
      </fieldset>
    );
  if (
    (operation === 'request_reject' || operation === 'request_cancel') &&
    'reason' in values
  )
    return (
      <div>
        <label htmlFor={prefix + 'reason'} className="mb-1 block text-sm">
          Reason
        </label>
        <textarea
          id={prefix + 'reason'}
          aria-label="Reason"
          maxLength={16000}
          className={control}
          disabled={disabled}
          value={values.reason}
          onChange={(event) => change({ reason: event.target.value })}
        />
      </div>
    );
  return (
    <p>
      Review the complete request above before submitting it for approval.
      Preparing or queueing this action does not approve a request or issue
      stock.
    </p>
  );
}
