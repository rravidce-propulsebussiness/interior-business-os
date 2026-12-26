import type { ReactNode } from 'react';
import { SalaryList } from './salary-list';
import type { SalarySummary } from './salary-snapshot';

const money = (v: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(v) || 0);

export function SalaryView({
  rows,
  selected,
  monthPicker,
  recordForm,
  paymentForm,
  initial,
  remember,
}: {
  initial?: { search: string; filter: string };
  remember?: (value: { search: string; filter: string }) => void;
  rows: SalarySummary[];
  selected: string;
  monthPicker?: ReactNode;
  recordForm?: ReactNode;
  paymentForm?: ((id: string) => ReactNode) | undefined;
}) {
  const gross = rows.reduce((sum, r) => sum + Number(r.gross), 0);
  const paid = rows
    .filter((r) => r.status === 'paid')
    .reduce((s, r) => s + Number(r.net), 0);
  const pending = rows
    .filter((r) => r.status === 'pending')
    .reduce((s, r) => s + Number(r.net), 0);
  return (
    <>
      {rows.length >= 1000 && (
        <p role="status">
          The ledger returned its 1,000-entry limit. Totals cover only the
          loaded entries.
        </p>
      )}
      <div className="fw-metrics">
        <article className="fw-metric">
          <div>
            <span>Gross salaries</span>
            <strong>{money(gross)}</strong>
            <small>{selected}</small>
          </div>
        </article>
        <article className="fw-metric">
          <div>
            <span>Paid</span>
            <strong>{money(paid)}</strong>
            <small>Confirmed salary payments</small>
          </div>
        </article>
        <article className="fw-metric">
          <div>
            <span>Payment Pending</span>
            <strong>{money(pending)}</strong>
            <small>Awaiting payment</small>
          </div>
        </article>
        <article className="fw-metric">
          <div>
            <span>Employees</span>
            <strong>{rows.length}</strong>
            <small>Entries this month</small>
          </div>
        </article>
      </div>
      <section className="fw-panel">
        <div className="fw-panel-head">
          <div>
            <h2>Employee salaries</h2>
            <p>
              Company employee payroll only. Site labour is managed inside
              Projects.
            </p>
          </div>
          {monthPicker ?? <small>Saved month · {selected}</small>}
        </div>
        {recordForm}
        <SalaryList
          key={selected}
          initial={initial}
          remember={remember}
          rows={rows.map(({ id, employeeName, status }) => ({
            id,
            employeeName,
            status,
          }))}
        >
          {rows.map((row) => (
            <div className="fw-order" key={row.id}>
              <span>
                <strong>{row.employeeName}</strong>
                <small>
                  Gross {money(Number(row.gross))} · Deductions{' '}
                  {money(Number(row.deductions))}
                </small>
              </span>
              <span>
                <strong>{money(Number(row.net))}</strong>
                {row.status === 'paid' ? (
                  <small>
                    Paid · {row.paymentMethod?.replaceAll('_', ' ')}
                  </small>
                ) : paymentForm ? (
                  paymentForm(row.id)
                ) : (
                  <small>Pending</small>
                )}
              </span>
            </div>
          ))}
        </SalaryList>
        {!rows.length && (
          <p className="fw-muted">
            No salary entries for this month.
            {recordForm &&
              ' Use Add employee salary after calculating payroll.'}
          </p>
        )}
      </section>
    </>
  );
}
