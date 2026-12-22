'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  hasPhone,
  phoneRows,
  syncEditors,
  submitDraft,
  readAttachment,
  phoneOffline,
  removeReviewed,
  type PhoneRow,
} from './phone-editor';

export function PhoneSync({
  quotationPath = '/dashboard/quotations/new',
}: { quotationPath?: string } = {}) {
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
  const rows = items.filter((r) => {
    if (r.state === 'done') return false;
    if (path === '/dashboard' || path === '/dashboard/settings') return true;
    switch (r.kind) {
      case 'record':
        switch (r.input.section) {
          case 'operations':
            return path.startsWith('/dashboard/operations');
          case 'catalog':
            return (
              path.startsWith('/dashboard/catalog') ||
              path.startsWith('/dashboard/pricing')
            );
          case 'lead':
            return path.startsWith('/dashboard/crm/leads');
          case 'proof':
            return path === '/dashboard/finance';
          default:
            return false;
        }
      case 'crm':
      case 'project':
        return (
          path.startsWith('/dashboard/crm/leads') ||
          path === '/dashboard/projects'
        );
      case 'workflow':
        return false;
      case 'bill':
      case 'finance':
        return path === '/dashboard/finance';
      case 'site':
        return (
          path === '/dashboard/projects' ||
          path.startsWith('/dashboard/projects/' + r.input.projectId)
        );
      case 'cutlist':
      case 'defaults':
        return [
          '/dashboard/execution/cutlist',
          '/dashboard/execution/boq',
        ].includes(path);
      case 'boq':
        return path === '/dashboard/execution/boq';
      case 'media':
        return (
          path === '/dashboard/whatsapp' &&
          ['sending', 'review'].includes(r.state)
        );
      default:
        return path === '/dashboard/quotations';
    }
  });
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
      <details open={rows.length < 4}>
        <summary style={{ cursor: 'pointer' }}>
          Saved on this phone ({rows.length})
        </summary>
        {rows.map((row) => (
          <div key={row.key}>
            <strong>{row.label}</strong> ·{' '}
            {row.state === 'draft'
              ? 'On this phone'
              : row.state === 'sending'
                ? 'Waiting for confirmation'
                : row.error || 'Pending sync'}
            {row.kind === 'cutlist' && row.state === 'pending' && (
              <a
                href={
                  row.input.id
                    ? '/dashboard/execution/cutlist/' +
                      row.input.id +
                      '/cutlist'
                    : '/dashboard/execution/cutlist/new#local-' + row.key
                }
              >
                {' '}
                · Open cutlist
              </a>
            )}
            {[
              'site',
              'project',
              'workflow',
              'record',
              'crm',
              'finance',
              'media',
              'defaults',
            ].includes(row.kind) && <WorkReview row={row} />}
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
                <a href={quotationPath + '#phone-' + row.key}>
                  {' '}
                  · Continue quotation
                </a>
              )}
            {row.kind === 'boq' && row.state === 'pending' && (
              <a
                href={'/dashboard/execution/boq?open=' + row.key + '&mode=edit'}
              >
                {' '}
                · Edit BOQ
              </a>
            )}
            {![
              'site',
              'project',
              'workflow',
              'record',
              'crm',
              'finance',
              'media',
              'defaults',
            ].includes(row.kind) &&
              (row.state === 'review' || row.state === 'sending') && (
                <details>
                  <summary>Review phone copy</summary>
                  <pre
                    style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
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
      </details>
    </aside>
  );
}

function Fields({ values }: { values: Record<string, unknown> }) {
  return (
    <dl>
      {Object.entries(values).map(
        ([name, value]) =>
          value !== null &&
          value !== '' &&
          value !== undefined && (
            <div
              key={name}
              style={{ marginBlock: 6, overflowWrap: 'anywhere' }}
            >
              <dt style={{ fontWeight: 600 }}>{name.replaceAll('_', ' ')}</dt>
              <dd style={{ marginLeft: 12 }}>
                {typeof value === 'object' ? (
                  <Fields values={value as Record<string, unknown>} />
                ) : typeof value === 'string' &&
                  value.startsWith('data:image/') ? (
                  'Saved image'
                ) : (
                  String(value)
                )}
              </dd>
            </div>
          ),
      )}
    </dl>
  );
}
function WorkReview({ row }: { row: PhoneRow }) {
  const [notice, setNotice] = useState('');
  const [image, setImage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image);
    },
    [image],
  );
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await task();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Check phone storage.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details style={{ borderBottom: '1px solid #dbccc3', paddingBlock: 8 }}>
      <summary style={{ cursor: 'pointer' }}>
        Review {row.created ? new Date(row.created).toLocaleString() : ''}
      </summary>
      <Fields values={row.input} />
      {row.file && (
        <p>
          {row.file.name} · {Math.ceil(row.file.size / 1024)} KB
        </p>
      )}
      {row.file && /^image\/(png|jpeg|webp)$/.test(row.file.type) && !image && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () =>
              setImage(URL.createObjectURL(await readAttachment(row))),
            )
          }
        >
          View saved photo
        </button>
      )}
      {image && (
        // eslint-disable-next-line @next/next/no-img-element -- Decrypted local blob URL, never sent to a server.
        <img alt="Saved evidence" src={image} style={{ maxWidth: '100%' }} />
      )}
      {row.state === 'draft' && (
        <button
          type="button"
          className="erp-button"
          disabled={busy}
          onClick={() => {
            if (phoneOffline()) {
              setNotice('Turn on Sync and connect before submitting.');
              return;
            }
            if (
              window.confirm(
                'Submit ' +
                  row.label +
                  ' to your company now? Check the live record first to avoid duplicates.',
              )
            )
              void run(() => submitDraft(row.key));
          }}
        >
          Submit online
        </button>
      )}
      {row.state === 'sending' && (
        <p>
          Delivery not confirmed. Check the online record before making another
          entry.
        </p>
      )}
      {row.state !== 'pending' && (
        <button
          type="button"
          className="erp-button"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                'Remove this phone copy including its attachment? A submission already in progress cannot be cancelled.',
              )
            )
              void run(() => removeReviewed(row.key));
          }}
        >
          Discard phone copy
        </button>
      )}
      <p role="status">{notice}</p>
    </details>
  );
}
