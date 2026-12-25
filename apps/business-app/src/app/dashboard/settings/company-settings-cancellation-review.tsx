'use client';

import { useEffect, useRef, useState } from 'react';
import type { PhoneRow } from '../phone-editor';
import { CompanySettingsFields } from './company-settings-fields';
import { CompanySettingsImages } from './company-settings-images';
import { companySettingsLink } from './company-settings-saved';
import type { CompanySettingsBrandingForm } from './company-settings-types';
import {
  companySettingsCancellationIdentity,
  openCompanySettingsCancellation,
  openCompanySettingsCancellationHistory,
  type CompanySettingsCancellationReview,
  type CompanySettingsCancellationSession,
} from './company-settings-cancellation';

const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The original settings remain retained. Reopen their saved review.';
function Original({ review }: { review: CompanySettingsCancellationReview }) {
  return (
    <>
      <h4>{review.target.title}</h4>
      <p>Original settings version {review.target.version}</p>
      <CompanySettingsFields
        target={review.target}
        values={review.values}
        readOnly
      />
      {review.target.section === 'branding' && (
        <CompanySettingsImages
          organizationId={review.organizationId}
          values={review.values as CompanySettingsBrandingForm}
          attachments={review.attachments}
          {...(review.archive ? { archive: review.archive } : {})}
          readOnly
        />
      )}
    </>
  );
}
export function CompanySettingsCancellationPanel({
  review,
  busy,
  unconfirmed,
  cancel,
}: {
  review: CompanySettingsCancellationReview;
  busy: boolean;
  unconfirmed: boolean;
  cancel: () => Promise<void>;
}) {
  const cancelled = review.status === 'cancelled';
  return (
    <section aria-label="Settings cancellation review">
      <Original review={review} />
      <p>
        {cancelled
          ? 'Cancelled before dispatch. The original settings and images remain on this phone; this change was not sent.'
          : review.status === 'done'
            ? 'The original settings already have a server acknowledgment.'
            : review.status === 'sending'
              ? 'The original settings are waiting for confirmation. Review their server receipt.'
              : 'The original settings remain saved while you review this change.'}
      </p>
      {review.reason && <p>{review.reason}</p>}
      {review.canCancel && !cancelled && (
        <>
          <p>
            Phone storage confirms this exact settings change has never been
            sent. Cancellation keeps its original values and images.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void cancel();
            }}
          >
            {unconfirmed
              ? 'Retry same settings cancellation'
              : 'Cancel unsent settings change and keep copy'}
          </button>
        </>
      )}
    </section>
  );
}
export function CompanySettingsCancellationControl({ row }: { row: PhoneRow }) {
  const identity = companySettingsCancellationIdentity(row);
  const live = useRef(true),
    working = useRef(false),
    session = useRef<CompanySettingsCancellationSession | null>(null);
  const [review, setReview] =
    useState<CompanySettingsCancellationReview | null>(null);
  const [busy, setBusy] = useState(false),
    [unconfirmed, setUnconfirmed] = useState(false),
    [message, setMessage] = useState('');
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const run = async (task: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      if (live.current) setMessage(explain(error));
    } finally {
      working.current = false;
      if (live.current) {
        setBusy(false);
        setUnconfirmed(session.current?.unconfirmed ?? false);
      }
    }
  };
  if (!identity)
    return <p>The saved settings change needs its original section review.</p>;
  return (
    <div>
      {!review ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void run(async () => {
              const opened = await openCompanySettingsCancellation(identity);
              if (live.current) {
                session.current = opened;
                setReview(opened.view);
              }
            });
          }}
        >
          Review settings cancellation
        </button>
      ) : (
        <>
          <CompanySettingsCancellationPanel
            review={review}
            busy={busy}
            unconfirmed={unconfirmed}
            cancel={() =>
              run(async () => {
                const original = session.current;
                if (!original)
                  throw Error('Reopen the original settings review.');
                await original.cancel();
                if (live.current) {
                  setReview(original.view);
                  setMessage(
                    'Cancelled before dispatch. The original settings remain retained.',
                  );
                }
              })
            }
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void run(async () => {
                const original = session.current;
                if (!original)
                  throw Error('Reopen the original settings review.');
                await original.reinspect();
                if (live.current) {
                  setReview(original.view);
                  setMessage(
                    original.view.status === 'cancelled'
                      ? 'The original cancellation is confirmed.'
                      : 'Current cancellation eligibility reviewed. Cancellation still requires your explicit choice.',
                  );
                }
              });
            }}
          >
            Review current settings cancellation state
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              session.current = null;
              setReview(null);
              setUnconfirmed(false);
              setMessage('');
            }}
          >
            Close settings cancellation review
          </button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
export function CompanySettingsCancellationHistory() {
  const reader = useRef<ReturnType<
      typeof openCompanySettingsCancellationHistory
    > | null>(null),
    working = useRef(false),
    live = useRef(true);
  const [items, setItems] = useState<CompanySettingsCancellationReview[]>([]),
    [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const load = async (cursor?: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage('');
    try {
      reader.current ??= openCompanySettingsCancellationHistory();
      const page = await reader.current.read(cursor);
      if (!live.current) return;
      setItems((prior) =>
        cursor === undefined
          ? page.items
          : [
              ...new Map(
                [...prior, ...page.items].map((item) => [item.key, item]),
              ).values(),
            ],
      );
      setNext(page.next);
      setLoaded(true);
    } catch (error) {
      if (live.current) {
        reader.current = null;
        setItems([]);
        setNext(null);
        setLoaded(false);
        setMessage(explain(error));
      }
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <details>
      <summary>Cancelled settings changes</summary>
      <p>
        Original values and images cancelled before dispatch stay available
        under current section access.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void load();
        }}
      >
        Review cancelled settings changes
      </button>
      {loaded && !items.length && (
        <p>
          No cancelled settings changes are available under current section
          access.
        </p>
      )}
      {items.map((item) => (
        <article key={item.key}>
          <Original review={item} />
          <p>Cancelled before dispatch</p>
          <a href={companySettingsLink(item.target.section)}>
            Review current settings
          </a>
        </article>
      ))}
      {next && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void load(next);
          }}
        >
          Review more cancelled settings
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
