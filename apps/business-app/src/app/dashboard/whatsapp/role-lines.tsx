'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type Role = { id: string; name: string; line: string | null };
type Line = { id: string; phone: string };

export function RoleLines({
  org,
  roles,
  lines,
}: {
  org: string;
  roles: Role[];
  lines: Line[];
}) {
  return (
    <details className="wa-pref">
      <summary>
        Team access <small>Shared number by role</small>
      </summary>
      <p>
        Each role gets one number for chats and calls. A person with conflicting
        assignments has no inbox until both roles use the same number.
      </p>
      {roles.map((role) => (
        <RoleChoice
          key={role.id + role.line}
          org={org}
          role={role}
          lines={lines}
        />
      ))}
    </details>
  );
}
function RoleChoice({
  org,
  role,
  lines,
}: {
  org: string;
  role: Role;
  lines: Line[];
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(role.line ?? '');
  const [saved, setSaved] = useState(role.line ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function save() {
    setBusy(true);
    try {
      const response = await fetch('/api/whatsapp/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ org, role: role.id, line: choice }),
      });
      if (!response.ok || (await response.json()).saved !== true)
        throw new Error();
      setSaved(choice);
      setMessage('Saved');
      router.refresh();
    } catch {
      setMessage('Could not save. Check the number and try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="wa-role">
      <label>
        {role.name}
        <select
          value={choice}
          disabled={busy}
          onChange={(e) => {
            setChoice(e.target.value);
            setMessage('');
          }}
        >
          <option value="">No access</option>
          {lines.map((line) => (
            <option value={line.id} key={line.id}>
              {line.phone}
            </option>
          ))}
        </select>
      </label>
      {choice !== saved && (
        <button
          className="wa-connect"
          disabled={busy}
          type="button"
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
