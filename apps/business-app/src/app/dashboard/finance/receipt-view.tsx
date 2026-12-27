import type { ReactNode } from 'react';
import Link from 'next/link';
const value = (row: Record<string, unknown>, key: string) =>
  typeof row[key] === 'string'
    ? (row[key] as string)
    : typeof row[key] === 'number'
      ? String(row[key])
      : '';
const cash = (amount: string) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
export function financeUrl(contractId: string) {
  return (
    '/dashboard/finance?tab=payments' +
    (contractId ? '&contract_id=' + encodeURIComponent(contractId) : '')
  );
}

type Row = Record<string, unknown>;
export function ReceiptView({
  contracts,
  payments,
  selected,
  safePage,
  total,
  loadError = '',
  children,
}: {
  contracts: Row[];
  payments: Row[];
  selected: string;
  safePage: number;
  total: number;
  loadError?: string;
  children?: ReactNode;
}) {
  const received = payments
    .filter((row) => row.status === 'recorded')
    .reduce((sum, row) => sum + (Number(value(row, 'amount')) || 0), 0);
  const url = financeUrl(selected);
  return (
    <>
      <section className="fw-panel">
        <div className="fw-panel-head">
          <div>
            <h2>Customer payments & receipts</h2>
            <p>
              One Finance ledger for every project. The project shows these
              exact receipts without a second entry.
            </p>
          </div>
        </div>
        <form
          action="/dashboard/finance"
          method="get"
          className="fw-payment-filter"
        >
          <input type="hidden" name="tab" value="payments" />
          <label>
            Contract
            <select
              name="contract_id"
              defaultValue={selected}
              aria-label="Choose contract"
            >
              <option value="">All contracts</option>
              {contracts.map((row) => (
                <option key={value(row, 'id')} value={value(row, 'id')}>
                  {value(row, 'contract_number') || 'Contract'}
                  {value(row, 'customer_name')
                    ? ' · ' + value(row, 'customer_name')
                    : ''}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">View payments</button>
        </form>
        {loadError && (
          <p role="alert" className="fw-muted">
            {loadError}
          </p>
        )}
        {!loadError && (
          <div className="fw-payment-summary">
            <span>
              <small>
                {selected
                  ? 'Received for this contract'
                  : 'Received on this page'}
              </small>
              <strong>{cash(String(received))}</strong>
            </span>
            <span>
              <small>Recorded transactions</small>
              <strong>
                {payments.filter((p) => p.status === 'recorded').length}
              </strong>
            </span>
          </div>
        )}
      </section>
      {children}
      <section className="fw-panel">
        <div className="fw-panel-head">
          <div>
            <h2>Receipt history</h2>
            <p>
              Only actual recorded amounts count. Quotation milestones and
              proforma invoices are not receipts.
            </p>
          </div>
        </div>
        {!loadError && payments.length > 0 ? (
          <div className="fw-payment-history">
            {payments.map((row) => (
              <div className="fw-payment-history-row" key={value(row, 'id')}>
                <div>
                  <strong>{value(row, 'payment_number') || 'Payment'}</strong>
                  <small>
                    {value(row, 'payment_date') || 'Date unavailable'} ·{' '}
                    {value(row, 'status')}
                  </small>
                </div>
                <strong>{cash(value(row, 'amount'))}</strong>
              </div>
            ))}
          </div>
        ) : (
          <p className="fw-muted">
            {loadError || 'No customer payments recorded yet.'}
          </p>
        )}
        {!loadError && total > safePage * 25 && (
          <Link
            className="fw-payment-more"
            href={url + '&payment_page=' + (safePage + 1)}
          >
            Next payments →
          </Link>
        )}
        {!loadError && safePage > 1 && (
          <Link
            className="fw-payment-more"
            href={url + '&payment_page=' + (safePage - 1)}
          >
            ← Previous payments
          </Link>
        )}
      </section>
    </>
  );
}
