'use client';

import { queueOnPhone } from '../../../lib/mobile-form';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { quotationCommand } from './actions';

export function CreateRevisionControl({
  revisionId,
  version,
  phoneQuotationId,
  phoneState,
}: {
  phoneQuotationId?: string | undefined;
  phoneState?: 'pending' | 'review' | undefined;
  revisionId: string;
  version: number;
}) {
  const router = useRouter();
  const [queued, setQueued] = useState(false);
  const retained = phoneState ?? (queued ? 'pending' : undefined);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  return (
    <div
      className="qs-card"
      role="region"
      aria-label="Edit previously shared quotation"
    >
      <h2>Need to change a saved quotation?</h2>
      <button
        type="button"
        className="qs-btn primary mt-3"
        disabled={pending || Boolean(retained)}
        onClick={() =>
          start(async () => {
            setMessage('');
            try {
              if (phoneQuotationId) {
                if (!window.businessPhoneEdit) {
                  setMessage('Open the connected workspace for this action.');
                  return;
                }
                const request = queueOnPhone(
                  'clone_quote',
                  { quotationId: phoneQuotationId, version },
                  revisionId,
                  () => setQueued(true),
                );
                if (!request) {
                  setMessage('Open the connected workspace for this action.');
                  return;
                }
                const notice = await request;
                setMessage(notice);
                return;
              }
              const result = await quotationCommand({
                revision_id: revisionId,
                version,
                action: 'clone',
              });
              if (result.id) {
                router.push(
                  '/dashboard/quotations/' + result.id + '/studio?step=quote',
                );
              } else {
                setMessage(
                  result.message || 'Unable to create the new revision.',
                );
              }
            } catch {
              setMessage(
                phoneQuotationId
                  ? 'Check pending changes before submitting again.'
                  : 'Unable to open a new revision. Try again.',
              );
            }
          })
        }
      >
        {pending ? 'Preparing editable version…' : 'Edit Quote (New Revision)'}
      </button>
      {retained && (
        <p role="status" className="qs-message mt-3">
          {retained === 'review'
            ? 'Check the quotation register before retrying this revision request.'
            : 'Revision requested on this phone. After sync, open the new draft from Quotations.'}
        </p>
      )}
      {!retained && message && (
        <p className="qs-message mt-3" role="alert">
          {message}
        </p>
      )}
    </div>
  );
}
