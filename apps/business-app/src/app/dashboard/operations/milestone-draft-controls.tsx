'use client';

import { useState, useTransition } from 'react';
import { decodeMilestoneDraft } from './milestone-draft-form';
import type { useMilestoneDraft } from './use-milestone-draft';

type Draft = ReturnType<typeof useMilestoneDraft>;
type Copy = Awaited<ReturnType<Draft['history']>>['items'][number];

function EarlierValues({ values }: { values: Record<string, unknown> }) {
  const form = decodeMilestoneDraft(values.form);
  return (
    <dl className="bos-facts">
      <div>
        <dt>Status</dt>
        <dd>{form.status.replaceAll('_', ' ') || 'Empty'}</dd>
      </div>
      <div>
        <dt>Progress %</dt>
        <dd>{form.completion_percentage || 'Empty'}</dd>
      </div>
      <div>
        <dt>Block reason</dt>
        <dd className="whitespace-pre-wrap break-words">
          {form.reason || 'Empty'}
        </dd>
      </div>
    </dl>
  );
}

/** A confirmed copy is retained before an explicit new update is started. */
export function MilestoneDraftControls({ draft }: { draft: Draft }) {
  const [copies, setCopies] = useState<Copy[]>([]);
  const [next, setNext] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  if (!draft.local) return null;
  const load = (cursor = '') =>
    start(async () => {
      try {
        const page = await draft.history(cursor);
        page.items.forEach((copy) => decodeMilestoneDraft(copy.values.form));
        setCopies((current) =>
          cursor ? [...current, ...page.items] : page.items,
        );
        setNext(page.next ?? '');
        setLoaded(true);
        setMessage('');
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Earlier copies could not be opened.',
        );
      }
    });
  return (
    <div className="col-span-full space-y-3" data-milestone-draft-review>
      {draft.canStartCurrent && (
        <button
          type="button"
          className="bos-btn bos-btn-secondary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              try {
                await draft.startCurrent();
                setMessage('');
                setLoaded(false);
                setCopies([]);
                setNext('');
              } catch (error) {
                setMessage(
                  error instanceof Error
                    ? error.message
                    : 'The current milestone could not be opened.',
                );
              }
            })
          }
        >
          {pending ? 'Starting…' : 'Start from current milestone'}
        </button>
      )}
      <details>
        <summary>Earlier saved copies</summary>
        <div className="space-y-3 pt-3">
          {!loaded && (
            <button
              type="button"
              className="bos-btn bos-btn-secondary"
              disabled={pending || !draft.ready}
              onClick={() => load()}
            >
              Review earlier copies
            </button>
          )}
          {loaded && copies.length === 0 && (
            <p>No earlier confirmed copies are saved on this phone.</p>
          )}
          {copies.map((copy) => (
            <article
              key={copy.id}
              aria-label={'Saved milestone version ' + copy.version}
            >
              <h3>Saved milestone · Version {copy.version}</h3>
              <EarlierValues values={copy.values} />
            </article>
          ))}
          {loaded && next && (
            <button
              type="button"
              className="bos-btn bos-btn-secondary"
              disabled={pending}
              onClick={() => load(next)}
            >
              Load earlier copies
            </button>
          )}
        </div>
      </details>
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </div>
  );
}
