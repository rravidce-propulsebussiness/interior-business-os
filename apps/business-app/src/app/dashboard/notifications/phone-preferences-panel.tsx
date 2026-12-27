'use client';
import { useEffect, useState } from 'react';
import { Preferences } from './panels';
import { openPreferences, type Snapshot } from './phone-preferences';

export function PhonePreferencesPanel({ source }: { source: Snapshot }) {
  const [session, setSession] =
    useState<Awaited<ReturnType<typeof openPreferences>>>();
  const [status, setStatus] = useState('Opening phone preferences…');
  const [revision, reload] = useState(0);
  useEffect(() => {
    let active = true;
    openPreferences(source).then(
      (s) => {
        if (active) {
          setSession(s);
          setStatus(
            s.conflict
              ? 'Preferences changed on another device. Your phone copy is shown below.'
              : '',
          );
        }
      },
      () => {
        if (active)
          setStatus('Reopen Settings to check phone storage and access.');
      },
    );
    return () => {
      active = false;
    };
  }, [source, revision]);
  const failed = () =>
    setStatus(
      'Phone copy not saved. Reopen Settings to check the current version.',
    );
  return (
    <>
      <p role="status">{status}</p>
      {session && (
        <>
          <fieldset className="bos-plain-fieldset" disabled={session.conflict}>
            <Preferences
              key={revision}
              initial={session.initial}
              version={session.version}
              retain={(value) => {
                setStatus('Saving on this phone…');
                void session
                  .retain(value)
                  .then(
                    () =>
                      setStatus(
                        'Phone copy saved. Use Save preferences to sync.',
                      ),
                    failed,
                  );
              }}
              submitPreferences={async (value, version) => {
                const result = await session.submit(value, version);
                setStatus('');
                return result;
              }}
            />
          </fieldset>
          {session.conflict && (
            <button
              type="button"
              onClick={() => {
                if (
                  window.confirm(
                    'Discard this phone copy and use the refreshed settings?',
                  )
                )
                  void session.discard().then(() => {
                    setSession(undefined);
                    reload((x) => x + 1);
                  }, failed);
              }}
            >
              Use refreshed preferences
            </button>
          )}
        </>
      )}
    </>
  );
}
