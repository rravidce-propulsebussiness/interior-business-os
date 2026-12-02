'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { runCrmCommand } from '../actions';

/** Permanent lead deletion preserves linked customer and commercial records. */
export function LeadRemovalButton({
  id,
  name,
  version,
}: {
  id: string;
  name: string;
  version: number;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  return (
    <span
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'start',
        gap: 4,
      }}
    >
      <button
        type="button"
        className="crm-lead-delete-btn"
        aria-label={'Delete lead ' + name}
        title="Permanently delete this lead from the company database"
        disabled={pending}
        onClick={async () => {
          if (
            !window.confirm(
              'Delete lead ' +
                name +
                '? This permanently deletes the lead and its CRM activity. It cannot be restored. Linked quotations, customer, project and financial records will remain.',
            )
          )
            return;
          setPending(true);
          setError('');
          try {
            const result = await runCrmCommand({
              action: 'delete',
              id,
              version,
            });
            if (result.id) {
              router.refresh();
            } else {
              setError(result.message || 'Unable to remove lead.');
            }
          } catch {
            setError('Unable to remove lead. Please retry.');
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? 'Removing…' : 'Delete'}
      </button>
      {error && (
        <span role="alert" className="crm-lead-delete-error">
          {error}
        </span>
      )}
    </span>
  );
}
