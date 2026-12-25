'use client';
import type {
  ProjectMaterialTransitionAction,
  ProjectMaterialTransitionForm,
} from './project-material-transition-types';
export const projectMaterialTransitionLabels: Record<
  ProjectMaterialTransitionAction,
  string
> = {
  approve: 'Approve for ordering',
  reject: 'Reject request',
  place_outside_order: 'Record outside order',
  update_eta: 'Update delivery estimate',
  confirm_received: 'Confirm materials received',
  order_amount: 'Record order amount',
};
const fields: Record<
  Exclude<keyof ProjectMaterialTransitionForm, 'action'>,
  string
> = {
  decision_note: 'Reason',
  reference: 'Outside supplier / order reference',
  delivery_date: 'Expected delivery date',
  delivery_window: 'Delivery time window',
  order_amount: 'Order amount (₹)',
  received_quantity: 'Quantity received',
};
export function ProjectMaterialTransitionFields({
  values,
  actions = [],
  disabled = false,
  readOnly = false,
  change = () => undefined,
}: {
  values: ProjectMaterialTransitionForm;
  actions?: readonly ProjectMaterialTransitionAction[];
  disabled?: boolean;
  readOnly?: boolean;
  change?: (patch: Partial<ProjectMaterialTransitionForm>) => void;
}) {
  if (readOnly)
    return (
      <dl aria-label="Original material command values">
        {Object.entries(values).map(([field, value]) => (
          <div key={field}>
            <dt>
              {field === 'action'
                ? 'Material action'
                : fields[field as keyof typeof fields]}
            </dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>{value || 'Not entered'}</dd>
          </div>
        ))}
      </dl>
    );
  const action = values.action;
  const visible: Exclude<keyof ProjectMaterialTransitionForm, 'action'>[] =
    action === 'approve' || action === 'reject'
      ? ['decision_note']
      : action === 'place_outside_order'
        ? ['reference', 'order_amount', 'delivery_date', 'delivery_window']
        : action === 'update_eta'
          ? ['delivery_date', 'delivery_window']
          : action === 'confirm_received'
            ? ['received_quantity']
            : action === 'order_amount'
              ? ['order_amount']
              : [];
  return (
    <>
      <label>
        Material action
        <select
          aria-label="Material action"
          value={action}
          disabled={disabled}
          onChange={(event) =>
            change({
              action: event.target
                .value as ProjectMaterialTransitionForm['action'],
            })
          }
        >
          <option value="">Choose a current action</option>
          {action && !actions.includes(action) && (
            <option value={action}>
              {projectMaterialTransitionLabels[action]} · retained action
            </option>
          )}
          {actions.map((item) => (
            <option key={item} value={item}>
              {projectMaterialTransitionLabels[item]}
            </option>
          ))}
        </select>
      </label>
      {visible.map((field) => (
        <label key={field}>
          {fields[field]}
          {field === 'delivery_window' ? (
            <select
              aria-label={fields[field]}
              value={values[field]}
              disabled={disabled}
              onChange={(e) => change({ [field]: e.target.value })}
            >
              <option value="">Choose time window</option>
              {!['', 'morning', 'afternoon', 'evening', 'anytime'].includes(
                values[field],
              ) && (
                <option value={values[field]}>
                  {values[field]} · retained value
                </option>
              )}
              <option value="morning">Morning</option>
              <option value="afternoon">Afternoon</option>
              <option value="evening">Evening</option>
              <option value="anytime">Any time</option>
            </select>
          ) : (
            <input
              aria-label={fields[field]}
              type="text"
              inputMode={
                field === 'order_amount' || field === 'received_quantity'
                  ? 'decimal'
                  : undefined
              }
              maxLength={
                field === 'reference' || field === 'decision_note' ? 16000 : 128
              }
              disabled={disabled}
              value={values[field]}
              placeholder={
                field === 'delivery_date'
                  ? 'YYYY-MM-DD'
                  : field === 'received_quantity'
                    ? 'Optional; blank leaves the recorded quantity unchanged'
                    : undefined
              }
              onChange={(e) => change({ [field]: e.target.value })}
            />
          )}
        </label>
      ))}
      <details>
        <summary>All retained material details</summary>
        <ProjectMaterialTransitionFields values={values} readOnly />
      </details>
    </>
  );
}
