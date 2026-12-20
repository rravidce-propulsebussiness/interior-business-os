'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  hasPhone,
  phoneRows,
  syncEditors,
  removeReviewed,
  type PhoneRow,
} from './phone-editor';

export function PhoneSync() {
  const path = usePathname();
  const [items, setItems] = useState<PhoneRow[]>([]);
  useEffect(() => {
    if (!hasPhone()) return;
    let active = true;
    function refresh() {
      void phoneRows()
        .then((rows) => {
          if (active) setItems(rows);
        })
        .catch(() => {});
    }
    function run() {
      refresh();
      void syncEditors();
    }
    run();
    window.addEventListener('phone-editor-updated', refresh);
    window.addEventListener('online', run);
    window.addEventListener('business-network-changed', run);
    window.addEventListener('pageshow', run);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void syncEditors();
    }, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('phone-editor-updated', refresh);
      window.removeEventListener('online', run);
      window.removeEventListener('business-network-changed', run);
      window.removeEventListener('pageshow', run);
    };
  }, [path]);
  const rows = items.filter(
    (r) =>
      r.state !== 'done' &&
      (path === '/dashboard' ||
        (r.kind === 'bill'
          ? path === '/dashboard/finance'
          : r.kind === 'boq'
            ? path === '/dashboard/execution/boq'
            : path === '/dashboard/quotations')),
  );
  if (!rows.length) return null;
  return (
    <aside
      aria-label="Phone saves"
      style={{
        margin: 12,
        padding: 12,
        background: '#fff8f2',
        color: '#58271f',
        borderRadius: 12,
      }}
    >
      {rows.map((row) => (
        <div key={row.key}>
          <strong>{row.label}</strong> ·{' '}
          {row.state === 'draft'
            ? 'On this phone'
            : row.state === 'sending'
              ? 'Waiting for confirmation'
              : row.error || 'Pending sync'}
          {row.kind === 'bill' && (
            <>
              <a
                href={
                  '/dashboard/billing/new?kind=' +
                  (row.input.kind === 'purchase_bill'
                    ? 'purchase_bill'
                    : 'sales_invoice') +
                  '#bill-' +
                  row.key
                }
              >
                {' '}
                · Review draft{' '}
              </a>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Discard this local draft?'))
                    void removeReviewed(row.key);
                }}
              >
                Discard
              </button>
            </>
          )}
          {row.kind === 'quote' &&
            (row.state === 'draft' ||
              (row.state === 'pending' && Boolean(row.estimate))) && (
              <a href={'/dashboard/quotations/new#phone-' + row.key}>
                {' '}
                · Continue quotation
              </a>
            )}
          {row.kind === 'boq' && row.state === 'pending' && (
            <a href={'/dashboard/execution/boq?open=' + row.key + '&mode=edit'}>
              {' '}
              · Edit BOQ
            </a>
          )}
          {(row.state === 'review' || row.state === 'sending') && (
            <details>
              <summary>Review phone copy</summary>
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {JSON.stringify(
                  { ...row.input, estimate: row.estimate },
                  null,
                  2,
                )}
              </pre>
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      'Discard this phone copy? Check your cloud record first.',
                    )
                  )
                    void removeReviewed(row.key);
                }}
              >
                Discard phone copy
              </button>
            </details>
          )}
        </div>
      ))}
    </aside>
  );
}
