'use client';

import { queueOnPhone } from '../../../../lib/mobile-form';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { completeLeadActivity } from './lead-activity-actions';

export type ActivityQueueItem = {
  id: string;
  version: number;
  kind: 'followup' | 'visit';
  label: string;
  name: string;
  leadId: string;
  leadNumber: string;
  phone: string;
  date: string;
  notes: string;
  status: string;
  phoneState?: 'pending' | 'review';
};

export function LeadActivityQueue({
  items,
  total,
  canManageFollowups,
  canManageVisits,
  nextHref,
  device = false,
}: {
  items: ActivityQueueItem[];
  total: number;
  canManageFollowups: boolean;
  canManageVisits: boolean;
  nextHref: string | null;
  device?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [outcome, setOutcome] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [queued, setQueued] = useState<Record<string, boolean>>({});
  const queuedState = (item: ActivityQueueItem) =>
    device &&
    (item.phoneState ||
      (queued[item.kind + ':' + item.id + ':' + item.version]
        ? 'pending'
        : undefined));
  const canChange = (item: ActivityQueueItem) =>
    !queuedState(item) &&
    (item.kind === 'visit' ? canManageVisits : canManageFollowups);
  const run = async (
    item: ActivityQueueItem,
    status: 'completed' | 'cancelled',
  ) => {
    if (status === 'completed' && !outcome.trim()) {
      setError('Record the visit/call result before completing.');
      return;
    }
    if (
      status === 'cancelled' &&
      !window.confirm('Cancel this scheduled activity?')
    )
      return;
    setPending(item.id);
    setError('');
    try {
      const input = {
        id: item.id,
        version: item.version,
        kind: item.kind,
        status,
        outcome: status === 'completed' ? outcome : '',
      };
      if (device) {
        const result = queueOnPhone(
          item.kind === 'visit' ? 'visit_result' : 'followup_result',
          input,
          item.id,
          () => {
            setQueued((old) => ({
              ...old,
              [item.kind + ':' + item.id + ':' + item.version]: true,
            }));
            setEditing(null);
            setOutcome('');
          },
        );
        setError(
          result
            ? await result
            : 'Phone storage unavailable. Reopen the workspace.',
        );
        return;
      }
      const response = await completeLeadActivity(input);
      if (!response.ok) setError(response.message);
      else {
        setEditing(null);
        setOutcome('');
        router.refresh();
      }
    } catch {
      setError('Unable to update activity. Please retry.');
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="crm-activity-queue-content">
      <p className="crm-activity-count">
        {total.toLocaleString('en-IN')} scheduled activities match this view.
      </p>
      {items.length === 0 ? (
        <p className="crm-activity-empty">No matching scheduled activities.</p>
      ) : (
        <div className="crm-activity-items">
          {items.map((item) => (
            <article
              className="crm-activity-item"
              key={item.kind + ':' + item.id}
            >
              <div className="crm-activity-item-top">
                <span className="crm-activity-kind">{item.label}</span>
                <time>
                  {Number.isNaN(new Date(item.date).getTime())
                    ? item.date
                    : new Date(item.date).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                </time>
              </div>
              <div className="crm-activity-person">
                <a
                  href={
                    '/dashboard/crm/leads/' + encodeURIComponent(item.leadId)
                  }
                >
                  {item.name}
                </a>
                <small>{item.leadNumber}</small>
              </div>
              {queuedState(item) && (
                <p role="status">
                  {queuedState(item) === 'review'
                    ? 'Delivery needs review. Check the website before retrying.'
                    : 'Saved on phone. Pending sync and server confirmation.'}
                </p>
              )}
              {item.notes && <p className="crm-activity-notes">{item.notes}</p>}
              <div className="crm-activity-commands">
                <a
                  href={
                    '/dashboard/crm/leads/' + encodeURIComponent(item.leadId)
                  }
                >
                  Open lead
                </a>
                {item.phone && (
                  <a href={'tel:' + item.phone.replace(/[^0-9+]/g, '')}>Call</a>
                )}
                {canChange(item) && (
                  <button
                    type="button"
                    disabled={pending === item.id}
                    onClick={() => {
                      setEditing(editing === item.id ? null : item.id);
                      setOutcome('');
                      setError('');
                    }}
                  >
                    Record outcome
                  </button>
                )}
              </div>
              {editing === item.id && canChange(item) && (
                <div className="crm-activity-outcome">
                  <label>
                    What happened?
                    <textarea
                      rows={2}
                      maxLength={3000}
                      value={outcome}
                      onChange={(event) => setOutcome(event.target.value)}
                      placeholder="Met customer, discussed plans, next visit requested…"
                    />
                  </label>
                  {error && <p role="alert">{error}</p>}
                  <div>
                    <button
                      type="button"
                      disabled={pending === item.id || !outcome.trim()}
                      onClick={() => void run(item, 'completed')}
                    >
                      Mark completed
                    </button>
                    <button
                      type="button"
                      disabled={pending === item.id}
                      onClick={() => void run(item, 'cancelled')}
                    >
                      Cancel activity
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      {nextHref && (
        <p className="crm-activity-more">
          <a href={nextHref}>Next page →</a>
        </p>
      )}
    </div>
  );
}
