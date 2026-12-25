'use client';
import { useEffect, useState, useRef } from 'react';
import {
  openSitePreparation,
  type SiteTarget,
  type SiteValues,
} from './project-site-preparation';

type Session = Awaited<ReturnType<typeof openSitePreparation>>;
const failure = (reason: unknown) =>
  reason instanceof Error
    ? reason.message
    : 'Reopen the phone copy before editing.';

export function useSitePreparation(target: SiteTarget) {
  const bundled =
    typeof window !== 'undefined' &&
    (window as Window & { businessBundledWorkspace?: boolean })
      .businessBundledWorkspace === true;
  const identity = JSON.stringify(target);
  const [loaded, setLoaded] = useState<{
    identity: string;
    session?: Session;
    error?: string;
  }>();
  const [notice, setNotice] = useState('');
  const [locked, setLocked] = useState(false);
  const writeNumber = useRef(0);
  const [photo, setPhoto] = useState('');
  useEffect(() => {
    if (!bundled) return;
    let active = true;
    void openSitePreparation(JSON.parse(identity)).then(
      (session) => {
        if (active) setLoaded({ identity, session });
      },
      (error) => {
        if (active) setLoaded({ identity, error: failure(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [identity, bundled]);
  const current = loaded?.identity === identity ? loaded : undefined;
  const session = current?.session;
  const disabled = bundled && (!session || locked);
  const save = (values: SiteValues, file?: File) => {
    if (!session || locked) return;
    const attempt = ++writeNumber.current;
    setNotice('Saving on phone…');
    void session.write(values, false, file).then(
      () => {
        if (file) setPhoto(file.name);
        if (attempt === writeNumber.current) setNotice('Draft saved on phone.');
      },
      (error) => {
        setLocked(true);
        setNotice(failure(error));
      },
    );
  };
  const submit = async (form: FormData) => {
    if (!session || locked) return;
    const values: SiteValues = {};
    for (const [name, value] of form)
      if (typeof value === 'string') values[name] = value;
    setLocked(true);
    try {
      await session.write(values, true);
      setNotice('Saved on phone. Pending sync and server confirmation.');
    } catch (error) {
      setNotice(failure(error));
    }
  };
  return {
    bundled,
    disabled,
    save,
    submit,
    initial: session?.initial,
    key: session?.key ?? identity,
    photo: photo || session?.photoName,
    notice: bundled
      ? (current?.error ?? (session ? notice : 'Reading saved work…'))
      : '',
  };
}
