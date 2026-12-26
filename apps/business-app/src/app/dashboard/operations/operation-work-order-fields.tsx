'use client';
import { useId } from 'react';
import { operationWorkOrderFields } from './operation-work-order-schema';
import type {
  OperationWorkOrderAction,
  OperationWorkOrderChoices,
  OperationWorkOrderForm,
  OperationWorkOrderSource,
} from './operation-work-order-types';
const emptyChoices: OperationWorkOrderChoices = {
  plans: [],
  vendors: [],
  areas: [],
};
export function OperationWorkOrderRaw({
  values,
}: {
  values: OperationWorkOrderForm;
}) {
  return (
    <dl className="space-y-2" aria-label="Exact saved work order values">
      {Object.entries(values).map(([key, value]) => (
        <div key={key}>
          <dt className="font-medium">{key.replaceAll('_', ' ')}</dt>
          <dd className="whitespace-pre-wrap break-words">
            {value || 'Empty'}
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function OperationWorkOrderSourceSummary({
  source,
}: {
  source: OperationWorkOrderSource;
  choices?: OperationWorkOrderChoices;
}) {
  return (
    <section aria-label="Reviewed work order source" className="space-y-3">
      <p>
        <strong>{source.label}</strong> · {source.status.replaceAll('_', ' ')} ·
        version {source.target.version}
      </p>
      {source.workOrder && (
        <>
          <p>{source.workOrder.title}</p>
          <p className="whitespace-pre-wrap">{source.workOrder.scope}</p>
          <p>
            Ordered: {source.workOrder.quantity} {source.workOrder.unit} ·
            Completed {source.workOrder.completed_percentage}% · Accepted{' '}
            {source.workOrder.accepted_percentage}%
          </p>
        </>
      )}
      {source.record && 'work_order_id' in source.record && (
        <>
          <p>
            Measured: {source.record.quantity} {source.record.unit} ·{' '}
            {source.record.measurement_date}
          </p>
          <p className="whitespace-pre-wrap">{source.record.note}</p>
          <p className="whitespace-pre-wrap">{source.record.decision_reason}</p>
        </>
      )}
      {source.cost && (
        <p>
          Authorized cost: {String(source.cost.currency)}{' '}
          {String(source.cost.agreed_amount ?? source.cost.amount)} · Unit rate{' '}
          {String(source.cost.unit_rate)}
        </p>
      )}
      {source.blockers.map((message) => (
        <p role="status" key={message}>
          {message}
        </p>
      ))}
    </section>
  );
}
export function OperationWorkOrderFields({
  operation,
  values,
  choices = emptyChoices,
  disabled = false,
  readOnly = false,
  change: onChange,
}: {
  operation: OperationWorkOrderAction;
  values: OperationWorkOrderForm;
  source?: OperationWorkOrderSource;
  choices?: OperationWorkOrderChoices;
  disabled?: boolean;
  readOnly?: boolean;
  change: (values: OperationWorkOrderForm) => void;
}) {
  const prefix = useId();
  return (
    <div className="space-y-3">
      {operationWorkOrderFields(operation).map((field) => {
        const id = prefix + field.key,
          options =
            field.reference === 'execution_plans'
              ? choices.plans
              : field.reference === 'vendors'
                ? choices.vendors
                : field.reference === 'project_areas'
                  ? choices.areas
                  : null,
          value = values[field.key] ?? '';
        const change = (next: string) =>
          onChange({ ...values, [field.key]: next });
        return (
          <div key={field.key}>
            <label className="block font-medium" htmlFor={id}>
              {field.label}
              {field.required ? ' *' : ''}
            </label>
            {options ? (
              <select
                id={id}
                disabled={disabled || readOnly}
                className="w-full rounded border p-2"
                value={value}
                onChange={(e) => change(e.target.value)}
              >
                <option value="">
                  {field.required ? 'Choose ' + field.label : 'None'}
                </option>
                {value && !options.some((option) => option.id === value) && (
                  <option value={value}>Saved selection unavailable</option>
                )}
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : field.type === 'textarea' ||
              ['scope', 'note', 'reason'].includes(field.key) ? (
              <textarea
                id={id}
                disabled={disabled || readOnly}
                className="w-full rounded border p-2"
                value={value}
                onChange={(e) => change(e.target.value)}
              />
            ) : (
              <input
                id={id}
                disabled={disabled || readOnly}
                className="w-full rounded border p-2"
                type="text"
                inputMode={field.type === 'decimal' ? 'decimal' : undefined}
                placeholder={field.type === 'date' ? 'YYYY-MM-DD' : undefined}
                value={value}
                onChange={(e) => change(e.target.value)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
