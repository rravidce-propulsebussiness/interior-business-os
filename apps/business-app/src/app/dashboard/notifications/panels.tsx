'use client';
import { useState, useTransition } from 'react';
import { preferenceDraft } from './preference-draft';
import { categories, preferenceSchema } from '@business-os/core/automation';
import { markNotification, savePreferences } from './actions';
export function NotificationControls({
  id,
  version,
  status,
}: {
  id: string;
  version: number;
  status: string;
}) {
  const [message, setMessage] = useState(''),
    [pending, start] = useTransition();
  return (
    <div className="bos-inline-actions">
      {(['read', 'unread', 'archived'] as const)
        .filter((s) => s !== status)
        .map((s) => (
          <button
            key={s}
            disabled={pending}
            className="bos-btn bos-btn-secondary bos-btn-sm"
            onClick={() =>
              start(async () =>
                setMessage((await markNotification(id, version, s)).message),
              )
            }
          >
            {s === 'archived' ? 'Archive' : `Mark ${s}`}
          </button>
        ))}
      <span role="status" className="bos-status-text">
        {message}
      </span>
    </div>
  );
}
const categoryLabels: Record<string, string> = {
  crm: 'CRM',
  quotation: 'Quotations',
  billing: 'Billing',
  payment: 'Payments',
  procurement: 'Procurement',
  inventory: 'Inventory',
  execution: 'Execution',
  inspection: 'Inspections',
  snag: 'Snags',
  handover: 'Handover',
  system: 'System',
};
export function Preferences({
  initial,
  version: initialVersion,
  retain,
  submitPreferences = savePreferences,
}: {
  initial: unknown;
  retain?: (configuration: ReturnType<typeof preferenceSchema.parse>) => void;
  submitPreferences?: typeof savePreferences;
  version: number;
}) {
  const [value, change] = useState(() =>
    (retain ? preferenceDraft : preferenceSchema).parse(initial),
  );
  function setValue(next: typeof value) {
    change(next);
    retain?.(next);
  }
  const [version, setVersion] = useState(initialVersion),
    [message, setMessage] = useState(''),
    [pending, start] = useTransition();
  return (
    <form
      className="bos-panel"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const result = await submitPreferences(value, version);
          setMessage(result.message);
          if ('version' in result && result.version !== undefined)
            setVersion(result.version);
        });
      }}
    >
      <div className="bos-panel-head">
        <div>
          <h2>Notification preferences</h2>
          <p>
            Choose how notifications reach you and which categories you follow.
          </p>
        </div>
      </div>
      <fieldset
        disabled={pending}
        className="bos-plain-fieldset bos-panel-body bos-stack"
      >
        <fieldset className="bos-plain-fieldset">
          <legend>Channels</legend>
          <div className="bos-choice-grid">
            {(['inApp', 'email'] as const).map((key) => (
              <label key={key} className="bos-choice">
                <input
                  type="checkbox"
                  checked={value[key]}
                  onChange={(e) =>
                    setValue({ ...value, [key]: e.target.checked })
                  }
                />
                <span>
                  {key === 'inApp'
                    ? 'In-app notifications'
                    : 'Email notifications'}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="bos-plain-fieldset">
          <legend>Categories</legend>
          <div className="bos-chip-group">
            {categories.map((category) => (
              <label key={category} className="bos-chip-check">
                <input
                  type="checkbox"
                  checked={value.categories.includes(category)}
                  onChange={(e) =>
                    setValue({
                      ...value,
                      categories: e.target.checked
                        ? [...value.categories, category]
                        : value.categories.filter((c) => c !== category),
                    })
                  }
                />
                <span>{categoryLabels[category] ?? category}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="bos-form-grid">
          <label className="bos-field-block">
            Timezone
            <input
              value={value.timezone}
              maxLength={100}
              required
              onChange={(e) => setValue({ ...value, timezone: e.target.value })}
            />
          </label>
          {(['quietStart', 'quietEnd'] as const).map((key) => (
            <label key={key} className="bos-field-block">
              {key === 'quietStart' ? 'Quiet hours start' : 'Quiet hours end'}
              <select
                value={value[key] ?? ''}
                onChange={(e) =>
                  setValue({
                    ...value,
                    [key]:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
              >
                <option value="">Off</option>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <p className="bos-help">
          Set both quiet-hour boundaries. Delayed notifications are checked
          again when quiet hours end.
        </p>
      </fieldset>
      <div className="bos-panel-foot">
        <p role="status">{message}</p>
        <button disabled={pending} className="bos-btn bos-btn-primary">
          Save preferences
        </button>
      </div>
    </form>
  );
}
