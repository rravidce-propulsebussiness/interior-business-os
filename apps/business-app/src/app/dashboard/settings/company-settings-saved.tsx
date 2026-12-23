'use client';
import { useEffect, useRef, useState } from 'react';
import { companySettingsTargetSchema } from './company-settings-schema';
import { companySettingsSectionTab } from './company-settings-review';
import {
  openCompanySettingsSaved,
  type CompanySettingsSaved,
} from './company-settings-session';
import type { PhoneRow } from '../phone-editor';
import type { CompanySettingsSection } from './company-settings-types';
export function companySettingsLink(section: CompanySettingsSection): string {
  return (
    '/dashboard/settings?tab=' +
    companySettingsSectionTab(section) +
    (section === 'branding'
      ? '#brand-identity'
      : section === 'draft_branding'
        ? '#quotation-template-settings'
        : section === 'workflow'
          ? '#company-payment-stages'
          : '')
  );
}
export function CompanySettingsRetainedRow({ row }: { row: PhoneRow }) {
  const target = companySettingsTargetSchema.safeParse(row.input.target);
  return (
    <p>
      {target.success ? (
        <a href={companySettingsLink(target.data.section)}>
          Review saved {target.data.title.toLowerCase()} and its original
          receipt
        </a>
      ) : (
        'Earlier settings remain retained. Review their exact original values in Settings before any new change.'
      )}
    </p>
  );
}
export function CompanySettingsSavedChoices({
  organizationId,
  readSections,
  open,
}: {
  organizationId?: string;
  readSections?: readonly CompanySettingsSection[];
  open?: (key: string) => void;
} = {}) {
  const [items, setItems] = useState<CompanySettingsSaved['items']>([]),
    [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const live = useRef(true),
    channel = useRef<ReturnType<typeof openCompanySettingsSaved> | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const load = async (cursor?: string) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      channel.current ??= openCompanySettingsSaved();
      const page = await channel.current.read(cursor);
      if (!live.current) return;
      setItems((prior) =>
        cursor
          ? [
              ...prior,
              ...page.items.filter(
                (item) =>
                  !prior.some(
                    (row) =>
                      row.organizationId === item.organizationId &&
                      row.key === item.key,
                  ),
              ),
            ]
          : page.items,
      );
      setNext(page.next);
      setLoaded(true);
    } catch (error) {
      if (live.current)
        setMessage(
          error instanceof Error
            ? error.message
            : 'Saved settings remain retained on this phone.',
        );
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const shown = items.filter(
    (item) =>
      (!organizationId || item.organizationId === organizationId) &&
      (!readSections || readSections.includes(item.section)),
  );
  return (
    <section aria-label="Find saved company settings">
      <h4>Saved settings on this phone</h4>
      <p>
        Find originals and earlier copies even when their editable source is no
        longer available.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Find saved settings
      </button>
      {message && <p role="status">{message}</p>}
      {loaded && !shown.length && (
        <p>No saved settings are available under the current section access.</p>
      )}
      {shown.map((item) => (
        <p key={item.organizationId + ':' + item.key}>
          {open ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => open(item.key)}
            >
              {item.title}
            </button>
          ) : (
            <a href={companySettingsLink(item.section)}>
              {item.title} · review in Settings
            </a>
          )}
        </p>
      ))}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void load(next);
          }}
        >
          Find more saved settings
        </button>
      )}
    </section>
  );
}
