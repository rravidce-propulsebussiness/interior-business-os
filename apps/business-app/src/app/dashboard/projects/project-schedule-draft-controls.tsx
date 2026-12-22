'use client';

import { useState, useTransition } from 'react';
import { decodeProjectScheduleForm } from './project-schedule-draft-model';
import type { useProjectScheduleDraft } from './use-project-schedule-draft';

type Draft = ReturnType<typeof useProjectScheduleDraft>;
type Copy = Awaited<ReturnType<Draft['history']>>['items'][number];

function EarlierDates({ copy }: { copy: Copy }) {
  const form = decodeProjectScheduleForm(copy.values.form);
  return (
    <article aria-label={'Saved planning copy version ' + copy.version}>
      <h4>
        {copy.target.title} · Version {copy.version}
      </h4>
      <p>
        {copy.status === 'draft' ? 'Unsent saved copy' : 'Acknowledged copy'}
      </p>
      <dl className="bos-facts">
        <div>
          <dt>Planned start</dt>
          <dd>{form.planned_start || 'Empty'}</dd>
        </div>
        <div>
          <dt>Planned finish</dt>
          <dd>{form.planned_finish || 'Empty'}</dd>
        </div>
        <div>
          <dt>Planning note</dt>
          <dd className="whitespace-pre-wrap break-words">
            {form.note || 'Empty'}
          </dd>
        </div>
      </dl>
    </article>
  );
}

/** Review never submits a retained copy or refreshes another item's token. */
export function ProjectScheduleDraftControls({
  draft,
  title,
}: {
  draft: Draft;
  title: string;
}) {
  const [copies, setCopies] = useState<Copy[]>([]);
  const [next, setNext] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const perform = (action: () => Promise<void>, resetHistory = false) =>
    start(async () => {
      try {
        await action();
        setMessage('');
        if (resetHistory) {
          setLoaded(false);
          setCopies([]);
          setNext('');
        }
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'This saved planning copy remains held for review.',
        );
      }
    });
  const load = (cursor = '') =>
    start(async () => {
      try {
        const page = await draft.history(cursor);
        page.items.forEach((copy) => {
          if (copy.status !== 'draft' && copy.status !== 'done')
            throw Error('An earlier planning copy could not be confirmed.');
          decodeProjectScheduleForm(copy.values.form);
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
            : 'Earlier saved dates could not be opened.',
        );
      }
    });
  return (
    <div className="space-y-3" data-project-schedule-review>
      {draft.storedTitle && draft.storedTitle !== title && (
        <p>
          These retained inputs belong to “{draft.storedTitle}”. The current
          item name is “{title}”. Review them without relabeling or resubmitting
          the saved copy.
        </p>
      )}
      {draft.canReview && (
        <button
          type="button"
          className="pv2-button"
          disabled={pending}
          onClick={() => perform(draft.review)}
        >
          Review saved dates
        </button>
      )}
      {draft.canStartFresh && (
        <div className="space-y-2">
          <p>
            This unsent copy will remain in Earlier saved copies. The new form
            starts with the current saved dates and note.
          </p>
          <button
            type="button"
            className="pv2-button"
            disabled={pending}
            onClick={() => perform(draft.startFresh, true)}
          >
            {pending ? 'Starting…' : 'Archive unsent copy and start fresh'}
          </button>
        </div>
      )}
      {draft.canStartCurrent && (
        <button
          type="button"
          className="pv2-button"
          disabled={pending}
          onClick={() => perform(draft.startCurrent, true)}
        >
          {pending ? 'Starting…' : 'Start from current saved dates'}
        </button>
      )}
      <details>
        <summary>Earlier saved copies</summary>
        <div className="space-y-3 pt-3">
          {!loaded && (
            <button
              type="button"
              className="pv2-button"
              disabled={pending || !draft.ready}
              onClick={() => load()}
            >
              Review earlier copies
            </button>
          )}
          {loaded && copies.length === 0 && (
            <p>No earlier planning copies are saved on this phone.</p>
          )}
          {copies.map((copy) => (
            <EarlierDates key={copy.id} copy={copy} />
          ))}
          {loaded && next && (
            <button
              type="button"
              className="pv2-button"
              disabled={pending}
              onClick={() => load(next)}
            >
              Load earlier copies
            </button>
          )}
        </div>
      </details>
      {message && (
        <p role="status" className="pv2-form-feedback bad">
          {message}
        </p>
      )}
    </div>
  );
}
