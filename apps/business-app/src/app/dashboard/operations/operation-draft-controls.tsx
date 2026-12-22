'use client';

import { useState, useTransition } from 'react';
import type { OperationDraftCodec } from './operation-draft-codecs';
import type { useOperationDraft } from './use-operation-draft';

type Draft = ReturnType<typeof useOperationDraft>;
type Copy = Awaited<ReturnType<Draft['history']>>['items'][number];

function EarlierValues({
  values,
  codec,
}: {
  values: Record<string, unknown>;
  codec: OperationDraftCodec;
}) {
  const form = codec.decode(values.form);
  return (
    <dl className="bos-facts">
      {codec.fields.map((field) => (
        <div key={field.key}>
          <dt>{field.label}</dt>
          <dd className="whitespace-pre-wrap break-words">
            {(field.humanize
              ? form[field.key]?.replaceAll('_', ' ')
              : form[field.key]) || 'Empty'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Earlier raw values remain readable after either explicit restart path. */
export function OperationDraftControls({ draft }: { draft: Draft }) {
  const [copies, setCopies] = useState<Copy[]>([]);
  const [next, setNext] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const codec = draft.codec;
  if (!draft.local || !codec) return null;
  const load = (cursor = '') =>
    start(async () => {
      try {
        const page = await draft.history(cursor);
        page.items.forEach((copy) => {
          if (copy.status !== 'draft' && copy.status !== 'done')
            throw Error('An earlier copy could not be confirmed for review.');
          codec.decode(copy.values.form);
        });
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
    <div
      className="col-span-full space-y-3"
      data-operation-draft-review={codec.action}
    >
      {draft.canReviewCurrent && (
        <button
          type="button"
          className="bos-btn bos-btn-secondary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              try {
                await draft.reviewCurrent();
              } catch (error) {
                setMessage(
                  error instanceof Error
                    ? error.message
                    : 'The current form could not be reopened.',
                );
              }
            })
          }
        >
          Review current version
        </button>
      )}
      {draft.canStartFresh && (
        <div className="space-y-2">
          <p>
            This unsent copy belongs to an earlier {codec.sourceLabel} version.
            It will remain in Earlier saved copies. The new form starts with the
            current {codec.sourceLabel} values.
          </p>
          <button
            type="button"
            className="bos-btn bos-btn-secondary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                try {
                  await draft.startFresh();
                  setMessage('');
                  setLoaded(false);
                  setCopies([]);
                  setNext('');
                } catch (error) {
                  setMessage(
                    error instanceof Error
                      ? error.message
                      : 'The unsent copy remains held for review.',
                  );
                }
              })
            }
          >
            {pending ? 'Starting…' : 'Archive unsent copy and start fresh'}
          </button>
        </div>
      )}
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
                    : `The current ${codec.sourceLabel} could not be opened.`,
                );
              }
            })
          }
        >
          {pending ? 'Starting…' : codec.startLabel}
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
            <p>No earlier copies are saved on this phone.</p>
          )}
          {copies.map((copy) => (
            <article
              key={copy.id}
              aria-label={codec.savedLabel + ' version ' + copy.version}
            >
              <h3>
                {codec.savedLabel} · Version {copy.version}
              </h3>
              <p>
                {copy.status === 'draft'
                  ? 'Unsent saved copy'
                  : 'Acknowledged copy'}
              </p>
              <EarlierValues values={copy.values} codec={codec} />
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
