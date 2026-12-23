import { SalaryView } from './salary-view';
import { pageServices } from '@business-os/auth/server';
import { DomainError } from '@business-os/shared';
import { ActionForm } from '@business-os/ui/action-form';
import { salaryLedger } from './salary-service';
import { payEmployeeSalary, saveEmployeeSalary } from './salary-actions';

import { salaryMonth } from './salary-snapshot';
export async function SalaryPanel({
  organizationId,
  canRecord,
  canView,
  month,
}: {
  organizationId: string;
  canRecord: boolean;
  canView: boolean;
  month?: string | undefined;
}) {
  if (!canView)
    return (
      <section className="fw-panel">
        <p>Salary access requires payment permissions.</p>
      </section>
    );
  const selected = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '')
    ? month!
    : salaryMonth();
  const { client } = await pageServices();
  let rows: Awaited<
    ReturnType<ReturnType<typeof salaryLedger>['list']>
  > | null = null;
  let errorMessage: string | null = null;
  try {
    rows = await salaryLedger(client).list(organizationId, selected + '-01');
  } catch (error) {
    const code = error instanceof DomainError ? error.code : 'INTERNAL_ERROR';
    console.error('[Business OS] salary list failed', { code });
    errorMessage =
      code === 'FORBIDDEN'
        ? 'This company does not have permission to view employee salary records.'
        : 'Unable to load the salary ledger. Please refresh or contact the administrator.';
  }
  if (!rows)
    return (
      <section className="fw-panel">
        <h2>Salaries</h2>
        <p role="alert">{errorMessage}</p>
      </section>
    );
  return (
    <SalaryView
      rows={rows}
      selected={selected}
      monthPicker={
        <form action="/dashboard/finance" className="fw-period">
          <input type="hidden" name="tab" value="salaries" />
          <input
            type="month"
            name="month"
            defaultValue={selected}
            aria-label="Salary month"
          />
          <button type="submit">View</button>
        </form>
      }
      recordForm={
        canRecord && (
          <details className="fw-salary-form">
            <summary>＋ Add employee salary</summary>
            <ActionForm
              action={saveEmployeeSalary}
              label="Record salary as pending"
            >
              <input type="hidden" name="salaryMonth" value={selected} />
              <div className="fw-salary-fields">
                <label>
                  Employee name
                  <input
                    name="employeeName"
                    minLength={2}
                    maxLength={160}
                    required
                    placeholder="Employee name"
                  />
                </label>
                <label>
                  Gross salary (₹)
                  <input
                    name="gross"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                  />
                </label>
                <label>
                  Deductions (₹)
                  <input
                    name="deductions"
                    type="number"
                    defaultValue="0"
                    min="0"
                    step="0.01"
                  />
                </label>
                <label>
                  Notes
                  <input
                    name="notes"
                    maxLength={800}
                    placeholder="Optional notes"
                  />
                </label>
              </div>
            </ActionForm>
          </details>
        )
      }
      paymentForm={
        canRecord
          ? (id) => (
              <details className="fw-salary-paid">
                <summary>Mark paid</summary>
                <ActionForm
                  action={payEmployeeSalary}
                  label="Confirm salary paid"
                >
                  <input type="hidden" name="id" value={id} />
                  <label>
                    Method
                    <select name="method" defaultValue="bank_transfer">
                      <option value="upi">UPI</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="cash">Cash</option>
                      <option value="cheque">Cheque</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label>
                    Payment reference
                    <input
                      name="reference"
                      maxLength={120}
                      placeholder="Transaction reference"
                    />
                  </label>
                </ActionForm>
              </details>
            )
          : undefined
      }
    />
  );
}
