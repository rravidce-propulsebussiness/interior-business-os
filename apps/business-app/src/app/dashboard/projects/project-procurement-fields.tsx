'use client';
import type {
  ProjectProcurementOperation,
  ProjectProcurementForm,
} from './project-procurement-model';
import type {
  ProjectMaterialOrderPermissionForm,
  ProjectMaterialOrderPermissionMember,
} from './project-material-order-permission-types';
import type { ProjectMaterialCashForm } from './project-material-cash-types';
export function ProjectProcurementFields({
  operation,
  values,
  members = [],
  disabled = false,
  readOnly = false,
  change,
}: {
  operation: ProjectProcurementOperation;
  values: ProjectProcurementForm;
  members?: readonly ProjectMaterialOrderPermissionMember[];
  disabled?: boolean;
  readOnly?: boolean;
  change?: (patch: Record<string, string>) => void;
}) {
  const labels =
    operation === 'material_order_permission'
      ? { user_id: 'Project team member', allowed: 'Ordering access' }
      : {
          supplier: 'Supplier name',
          amount: 'Amount paid (₹)',
          paid_date: 'Date paid',
          reference: 'Supplier receipt / cash reference',
          note: 'Owner note',
        };
  if (readOnly)
    return (
      <dl>
        {Object.entries(labels).map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              <pre>{(values as unknown as Record<string, string>)[key]}</pre>
            </dd>
          </div>
        ))}
      </dl>
    );
  if (operation === 'material_order_permission') {
    const form = values as ProjectMaterialOrderPermissionForm;
    return (
      <fieldset disabled={disabled} className="pv2-form-fields">
        <legend>Material ordering permission</legend>
        <label>
          Project team member
          <select
            aria-label="Project team member"
            value={form.user_id}
            onChange={(event) => change?.({ user_id: event.target.value })}
          >
            <option value="">Choose an eligible team member</option>
            {form.user_id &&
              !members.some((member) => member.userId === form.user_id) && (
                <option value={form.user_id}>
                  Saved member is unavailable: {form.user_id}
                </option>
              )}
            {members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.label}
                {member.canOrder ? ' · Can order' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ordering access
          <select
            aria-label="Ordering access"
            value={form.allowed}
            onChange={(event) => change?.({ allowed: event.target.value })}
          >
            {!['true', 'false'].includes(form.allowed) && (
              <option value={form.allowed}>Saved choice: {form.allowed}</option>
            )}
            <option value="true">Allow outside material orders</option>
            <option value="false">Remove ordering permission</option>
          </select>
        </label>
      </fieldset>
    );
  }
  const form = values as ProjectMaterialCashForm;
  return (
    <fieldset disabled={disabled} className="pv2-form-fields">
      <legend>Homeowner cash paid directly to supplier</legend>
      {Object.entries(labels).map(([key, label]) => (
        <label key={key}>
          {label}
          {key === 'note' ? (
            <textarea
              aria-label={label}
              value={form.note}
              maxLength={16000}
              onChange={(event) => change?.({ note: event.target.value })}
            />
          ) : (
            <input
              type="text"
              aria-label={label}
              value={form[key as keyof ProjectMaterialCashForm]}
              maxLength={['amount', 'paid_date'].includes(key) ? 128 : 16000}
              {...(key === 'amount' ? { inputMode: 'decimal' as const } : {})}
              placeholder={key === 'paid_date' ? 'YYYY-MM-DD' : undefined}
              onChange={(event) => change?.({ [key]: event.target.value })}
            />
          )}
        </label>
      ))}
    </fieldset>
  );
}
