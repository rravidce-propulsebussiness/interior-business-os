'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { androidCommand, hasAndroidBridge } from '../../lib/android-bridge';
import {
  playIncomingTone,
  ringUntil,
  soundReady,
  unlockAudio,
} from './whatsapp/alert-audio';

type Incoming = { id: string; connection: string; remaining: number };
type AlertSetup = {
  issue: string;
  subscribed: boolean;
  settingsLabel: string;
};
function alertSetup(result: Record<string, unknown>): AlertSetup {
  const subscribed = result.subscribed === true;
  return {
    subscribed,
    settingsLabel: String(result.notificationSettingsLabel ?? 'Settings'),
    issue:
      result.configured === false
        ? 'Android alerts are unavailable in this app version.'
        : String(
            result.warning ||
              (subscribed ? '' : 'Android call and message alerts are off.'),
          ),
  };
}
async function prepare(enable: boolean) {
  try {
    const result = await androidCommand(
      enable ? 'notification_enable' : 'notification_prepare',
    );
    if (result.subscribed === true)
      window.dispatchEvent(new Event('android-alerts-ready'));
    return alertSetup(result);
  } catch (error) {
    if (
      !enable &&
      error instanceof Error &&
      error.message === 'Unsupported Android action'
    ) {
      const status = await androidCommand('notification_status').catch(
        () => null,
      );
      return alertSetup(status ?? {});
    }
    return {
      subscribed: false,
      settingsLabel: 'Settings',
      issue:
        error instanceof Error ? error.message : 'Check Android notifications.',
    };
  }
}

export function WhatsAppAlerts() {
  const path = usePathname();
  const inWhatsApp = /\/dashboard\/whatsapp(?:\/|$)/.test(path ?? '');
  const [setup, setSetup] = useState<AlertSetup>({
    issue: '',
    subscribed: false,
    settingsLabel: 'Settings',
  });
  const request = useRef(0);
  const [call, setCall] = useState<Incoming | null>(null);
  const [muted, setMuted] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      if (hasAndroidBridge()) {
        const attempt = ++request.current;
        void prepare(false).then((result) => {
          if (live && attempt === request.current) setSetup(result);
        });
      }
    }, 200);
    const ready = () => {
      if (!hasAndroidBridge()) return;
      const attempt = ++request.current;
      void androidCommand('notification_status')
        .then((result) => {
          if (live && attempt === request.current) setSetup(alertSetup(result));
        })
        .catch(() => undefined);
    };
    const settingsReturned = () => {
      if (!hasAndroidBridge()) return;
      const attempt = ++request.current;
      void androidCommand('notification_capabilities')
        .then((result) => {
          if (!live || attempt !== request.current) return;
          setSetup((current) => ({
            ...current,
            settingsLabel: String(
              result.notificationSettingsLabel ?? 'Settings',
            ),
            issue: String(
              result.warning ||
                (current.subscribed
                  ? ''
                  : 'Android call and message alerts are off.'),
            ),
          }));
        })
        .catch(ready);
    };
    window.addEventListener('android-enabled', ready);
    window.addEventListener(
      'android-notification-settings-returned',
      settingsReturned,
    );
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
    return () => {
      live = false;
      request.current += 1;
      window.clearTimeout(timer);
      window.removeEventListener('android-enabled', ready);
      window.removeEventListener(
        'android-notification-settings-returned',
        settingsReturned,
      );
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);
  useEffect(() => {
    if (inWhatsApp) return;
    const reset = window.setTimeout(() => setCall(null), 0);
    let stopped = false;
    let timer = 0,
      expiry = 0;
    let current: Incoming | null = null;
    let cancel: (() => void) | undefined;
    let controller: AbortController | undefined;
    const clear = () => {
      window.clearTimeout(expiry);
      cancel?.();
      if (current && hasAndroidBridge())
        void androidCommand('ring_stop').catch(() => undefined);
      current = null;
      if (!stopped) setCall(null);
    };
    const check = async () => {
      window.clearTimeout(timer);
      if (stopped || controller || document.hidden) return;
      controller = new AbortController();
      const active = controller;
      const timeout = window.setTimeout(() => active.abort(), 8000);
      const start = Date.now();
      let delay = 12000;
      try {
        const response = await fetch('/api/whatsapp/calling/incoming', {
          cache: 'no-store',
          signal: active.signal,
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) clear();
          return;
        }
        const { call: next } = (await response.json()) as {
          call: Incoming | null;
        };
        if (stopped || document.hidden || active.signal.aborted) return;
        if (!next) {
          clear();
          delay = 6500;
          return;
        }
        delay = 2000;
        if (current?.id === next.id) return;
        clear();
        window.clearTimeout(reset);
        const end = start + next.remaining;
        if (end <= Date.now()) return;
        current = next;
        setCall(next);
        expiry = window.setTimeout(clear, end - Date.now());
        cancel = ringUntil(end, () => {
          const web = () => {
            if (current === next) {
              setMuted(!soundReady());
              playIncomingTone(true);
            }
          };
          if (hasAndroidBridge())
            void androidCommand('ring_start', { callId: next.id }).catch(web);
          else web();
        });
      } catch {
        /* Keep the current call bounded during network interruptions. */
      } finally {
        window.clearTimeout(timeout);
        if (controller === active) {
          controller = undefined;
          if (!stopped && !document.hidden)
            timer = window.setTimeout(check, delay);
        }
      }
    };
    const visibility = () => {
      if (document.hidden) {
        controller?.abort();
        controller = undefined;
        clear();
        window.clearTimeout(timer);
      } else void check();
    };
    const push = (event: MessageEvent) => {
      if (event.data?.type === 'whatsapp-call-check') void check();
    };
    document.addEventListener('visibilitychange', visibility);
    navigator.serviceWorker?.addEventListener('message', push);
    void check();
    return () => {
      stopped = true;
      window.clearTimeout(reset);
      controller?.abort();
      window.clearTimeout(timer);
      clear();
      document.removeEventListener('visibilitychange', visibility);
      navigator.serviceWorker?.removeEventListener('message', push);
    };
  }, [inWhatsApp]);
  async function retry() {
    const attempt = ++request.current;
    setPending(true);
    const result = await prepare(true);
    if (attempt === request.current) setSetup(result);
    setPending(false);
  }
  if (!inWhatsApp && call)
    return (
      <div
        role="alert"
        className="fixed inset-x-3 top-4 z-[9999] mx-auto flex max-w-md flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-900 p-4 text-sm text-white shadow-xl"
      >
        Incoming WhatsApp call
        {muted && <button onClick={unlockAudio}>Turn on sound</button>}
        <a
          className="rounded-lg bg-white px-3 py-2 text-emerald-900"
          href={
            '/dashboard/whatsapp?' +
            new URLSearchParams({
              tab: 'calling',
              connectionId: call.connection,
              call: call.id,
            })
          }
        >
          Open call
        </a>
      </div>
    );
  if (!setup.issue) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-24 z-[9998] mx-auto flex max-w-md flex-wrap items-center gap-3 rounded-xl bg-stone-900 p-4 text-sm text-white shadow-xl"
    >
      {setup.issue}
      {!setup.subscribed && (
        <button disabled={pending} onClick={retry}>
          {pending ? 'Connecting…' : 'Enable alerts'}
        </button>
      )}
      <button
        onClick={() =>
          void androidCommand('notification_settings').catch(() =>
            setSetup((current) => ({
              ...current,
              issue:
                'Open Business OS call notification settings on your phone.',
            })),
          )
        }
      >
        {setup.settingsLabel}
      </button>
      <button
        onClick={() => setSetup((current) => ({ ...current, issue: '' }))}
      >
        Dismiss
      </button>
    </div>
  );
}
