'use client';
import { useState } from 'react';
type Props = {
  scope: string;
  section: string;
  id: string;
  version: number;
  fields: Record<string, string>;
};
export function DraftEditor(props: Props) {
  const [status, setStatus] = useState('');
  const busy = status === 'Saving…';
  return (
    <details
      style={{
        marginTop: 14,
        padding: 18,
        background: 'white',
        borderRadius: 14,
      }}
    >
      <summary style={{ cursor: 'pointer' }}>
        <strong>{props.section}</strong> ·{' '}
        {Object.values(props.fields)[0]?.slice(0, 90)}
      </summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          setStatus('Saving…');
          try {
            const r = await fetch('/api/mobile/sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...props, fields, kind: 'draft' }),
            });
            if (r.ok && (await r.json()).saved) {
              window.location.reload();
              return;
            }
            setStatus(
              r.status === 409
                ? 'Another edit was saved. Copy your changes and refresh.'
                : 'Could not save this draft. Check your access and fields.',
            );
          } catch {
            setStatus('Connection unavailable. Try again when online.');
          }
        }}
      >
        {Object.entries(props.fields).map(([key, value], i) => (
          <label style={{ display: 'block', marginTop: 10 }} key={key}>
            {key}
            <textarea
              style={{ display: 'block', width: '100%', padding: 8 }}
              name={key}
              required={!i}
              maxLength={4000}
              defaultValue={value}
            />
          </label>
        ))}
        <button
          type="submit"
          disabled={busy}
          style={{
            background: '#88352b',
            color: 'white',
            padding: 10,
            borderRadius: 10,
            marginTop: 10,
          }}
        >
          Save draft
        </button>
        <p role="status">{status}</p>
      </form>
    </details>
  );
}
