'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import type { LeadCategory } from '../lead-category';
import { classifyLead } from './lead-category-actions';
import { queueOnPhone } from '../../../../../lib/mobile-form';

export function LeadCategoryEditor({
  leadId,
  version,
  currentCategory,
  categories,
  phoneState,
}: {
  leadId: string;
  version: number;
  currentCategory: LeadCategory;
  categories: LeadCategory[];
  phoneState?: 'pending' | 'review' | undefined;
}) {
  const router = useRouter();
  const categoryId = useId();
  const [category, setCategory] = useState<LeadCategory>(currentCategory);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [queued, setQueued] = useState(false);
  const held = phoneState || (queued ? 'pending' : undefined);
  if (!categories.length) return null;

  return (
    <form
      className="crm-lead-category-editor"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!category || category === currentCategory || busy || held) return;
        setBusy(true);
        setMessage('');
        try {
          const input = { leadId, version, category };
          const pending = queueOnPhone('lead_category', input, leadId, () =>
            setQueued(true),
          );
          if (pending) {
            setMessage(await pending);
            return;
          }
          const result = await classifyLead(input);
          setMessage(result.message);
          if (result.ok) router.refresh();
        } catch {
          setMessage('Unable to update service category.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor={categoryId}>Service category</label>
      <div className="crm-lead-category-controls">
        <select
          id={categoryId}
          disabled={busy || Boolean(held)}
          value={category ?? ''}
          onChange={(event) => {
            setCategory(
              event.target.value === 'construction' ||
                event.target.value === 'interior'
                ? event.target.value
                : null,
            );
            setMessage('');
          }}
        >
          <option value="">Select service</option>
          {categories.includes('construction') && (
            <option value="construction">Construction</option>
          )}
          {categories.includes('interior') && (
            <option value="interior">Interiors</option>
          )}
        </select>
        <button
          type="submit"
          disabled={
            busy || Boolean(held) || !category || category === currentCategory
          }
        >
          {busy ? 'Saving…' : 'Save category'}
        </button>
      </div>
      {!currentCategory && (
        <p>
          Confirm whether this customer needs construction or interior services.
        </p>
      )}
      {(held || message) && (
        <p role="status">
          {held === 'review'
            ? 'Service change needs review. Check the saved lead before submitting again.'
            : held === 'pending'
              ? 'Service change saved on phone. Pending sync and server confirmation.'
              : message}
        </p>
      )}
    </form>
  );
}
