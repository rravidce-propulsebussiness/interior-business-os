'use client';

import { useEffect, useRef, useState } from 'react';

const endpoint = (line: string) =>
  '/api/whatsapp/voice/business?line=' + encodeURIComponent(line);
type Settings = {
  phone: string | null;
  enabled: boolean;
  route: string | null;
  callback: string | null;
  members: { id: string; name: string | null; phone: string | null }[];
};
function mobile(raw: string) {
  const digits = raw.replace(/[+ ()-]/g, '');
  return /^(?:91|0)?[6-9][0-9]{9}$/.test(digits)
    ? '91' + digits.slice(-10)
    : '';
}

async function request(line: string, body: object) {
  const response = await fetch(endpoint(line), {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.message || 'Could not confirm the request.');
  return data;
}

export function SalesPhoneSettings({ line }: { line: string }) {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [opened, setOpened] = useState(false);
  const [ready, setReady] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    fetch(endpoint(line) + '&settings=1', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const value = await res.json();
        if (!controller.signal.aborted) setSaved(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setMessage(
            'Could not read your business line. Close and reopen to retry.',
          );
      });
    return () => controller.abort();
  }, [line, opened]);
  async function submit(body: object, done: string) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const updated = await request(line, body);
      setSaved(updated);
      setReady(false);
      setMessage(done);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : 'Could not confirm the change.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="wa-sales-phone"
      onToggle={(e) => {
        setOpened(e.currentTarget.open);
        if (!e.currentTarget.open) {
          form.current?.reset();
          setMessage('');
          setSaved(null);
          setReady(false);
        }
      }}
    >
      <summary>Cloud telephone · Exotel</summary>
      <p>
        Use one business number for incoming and outgoing sales calls. Employees
        answer on their mobile. Personal SIM calls stay private.
      </p>
      {opened && !saved && !message && <p>Checking connection…</p>}
      {opened && saved && !saved.phone && (
        <>
          <p>
            Not linked. You need an Exotel account and assigned virtual number.
            This step checks your account without placing a call.
          </p>
          <form
            autoComplete="off"
            ref={form}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const value = (name: string) => String(f.get(name) || '').trim();
              const account = {
                region: value('region'),
                sid: value('sid'),
                key: value('key'),
                token: value('token'),
              };
              const phone = value('phone');
              e.currentTarget.reset();
              void submit(
                { op: 'link', account, phone },
                'Account checked. Configure the incoming flow before enabling calls.',
              );
            }}
          >
            <label>
              Account region
              <select name="region">
                <option value="india">India</option>
                <option value="singapore">Singapore</option>
              </select>
            </label>
            <label>
              ExoPhone
              <input
                type="tel"
                name="phone"
                required
                placeholder="+91 business number"
              />
            </label>
            <label>
              Account SID
              <input name="sid" required maxLength={96} />
            </label>
            <label>
              API key
              <input
                name="key"
                type="password"
                required
                autoComplete="new-password"
                maxLength={200}
              />
            </label>
            <label>
              API token
              <input
                name="token"
                type="password"
                required
                autoComplete="new-password"
                maxLength={250}
              />
            </label>
            <button type="submit" disabled={busy}>
              Verify and link account
            </button>
          </form>
        </>
      )}
      {opened && saved?.phone && (
        <>
          <p>
            +{saved.phone} · {saved.enabled ? 'Enabled' : 'Setup pending'}
          </p>
          <p>
            Use a dedicated ExoPhone. In Exotel, assign a Passthru applet using
            POST to this address.
          </p>
          <input
            aria-label="Exotel incoming URL"
            readOnly
            value={saved.callback ?? ''}
            onFocus={(e) => e.currentTarget.select()}
          />
          <ol>
            <li>
              On 200, play “This call will be recorded for quality and training”
              and connect to the sales group with recording on.
            </li>
            <li>
              On 302, errors or timeout, connect with recording off. Turn off
              any account-wide forced recording.
            </li>
            <li>
              Set the same group in both branches. Give the employees below
              permission to make chargeable outbound calls.
            </li>
          </ol>
          <p>
            Incoming routing and recordings are managed in Exotel. Switching off
            here affects new calls. It does not cancel the number or end an
            active call.
          </p>
          <form
            key={saved.route}
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              const agents: Record<string, string> = {};
              for (const member of saved.members) {
                const raw = String(values.get(member.id) ?? '').trim();
                if (!raw) continue;
                const number = mobile(raw);
                if (!number || number === saved.phone)
                  return setMessage(
                    'Enter an Indian employee mobile, or leave it empty.',
                  );
                agents[member.id] = number;
              }
              void submit(
                { op: 'team', agents, route: saved.route, enabled: true },
                'Business line settings saved.',
              );
            }}
          >
            {saved.members.map((m) => (
              <label key={m.id}>
                {m.name || 'Team member'} · mobile
                <input
                  type="tel"
                  name={m.id}
                  defaultValue={m.phone ? '+' + m.phone : ''}
                  placeholder="Leave blank to deny dialing"
                />
              </label>
            ))}
            {!saved.enabled && (
              <label>
                <input
                  type="checkbox"
                  checked={ready}
                  onChange={(e) => setReady(e.target.checked)}
                />{' '}
                I verified the number, both call routes, recording notices and
                required permissions.
              </label>
            )}
            <button type="submit" disabled={busy || (!saved.enabled && !ready)}>
              {saved.enabled ? 'Save team' : 'Enable business calls'}
            </button>
            {saved.enabled && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void submit(
                    {
                      op: 'team',
                      agents: {},
                      route: saved.route,
                      enabled: false,
                    },
                    'Outbound calling and recording requests paused. Update inbound routing in Exotel if needed.',
                  )
                }
              >
                Pause and clear agents
              </button>
            )}
          </form>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Disconnect this line from Business OS and remove the saved credentials? Inbound calls may still route through Exotel.',
                )
              )
                void submit({ op: 'unlink' }, 'Account disconnected.');
            }}
          >
            Disconnect Exotel
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}

export function SalesCall({
  line,
  number,
  disabled,
}: {
  line: string;
  number: string;
  disabled: boolean;
}) {
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint(line), { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        if (
          res.ok &&
          (await res.json()).available === true &&
          !controller.signal.aborted
        )
          setEnabled(true);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [line]);
  if (!enabled) return null;
  const to = mobile(number);
  async function dial() {
    if (!to || lock.current || disabled) return;
    lock.current = true;
    setBusy(true);
    setMessage('Requesting a business call…');
    try {
      const result = await request(line, { op: 'dial', to });
      setMessage(result.message);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Check Exotel before trying again.',
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <div className="wa-sales-action">
      <button
        type="button"
        className="wa-call-new"
        disabled={busy || !to || disabled}
        onClick={() => void dial()}
      >
        Call via business line
      </button>
      <small role="status">
        {message ||
          'For requested sales calls to saved contacts. Your mobile rings first. Provider charges apply.'}
      </small>
    </div>
  );
}
