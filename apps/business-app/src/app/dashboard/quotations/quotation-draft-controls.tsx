'use client';

import { useState, useTransition } from 'react';
import type { useQuotationDraft } from './use-quotation-draft';

type Draft = ReturnType<typeof useQuotationDraft>;
type Copy = Awaited<ReturnType<Draft['history']>>['items'][number];
const names: Record<string, string> = {
  area: 'Built-up construction area (SFT)',
  chosen: 'Material choices',
  packageId: 'Company package selection',
  packageQuantity: 'Package quantity',
  entry: 'Interior item',
  room: 'Room / Area',
  item: 'Work description',
  length: 'Length (feet)',
  width: 'Breadth / height (feet)',
  rate: 'Selling rate per square foot',
  plywood: 'Plywood / core',
  finish: 'Finish / laminate',
  hardware: 'Hardware brand',
  door: 'Door / shutter type',
  remarks: 'Item specification / additional notes',
  validUntil: 'Quotation validity',
  inclusions: 'Inclusions',
  exclusions: 'Exclusions',
  warranty: 'Warranty',
  additional: 'Additional terms',
  workProgramme: 'Work programme & completion',
  termination: 'Termination & indemnification',
  disputeResolution: 'Dispute resolution',
  customerNotes: 'Customer notes',
  internalNotes: 'Internal notes',
  discount: 'Quotation discount',
  startDate: 'Project start date',
  skipSundays: 'Skip Sundays',
  values: 'Payment amounts',
  rows: 'Payment milestones',
  stageCodes: 'Linked work stages',
  percent: 'Percentage',
  expandedStages: 'Expanded stages',
  kind: 'Type',
  value: 'Value',
  name: 'Name',
};
function SavedValues({ value }: { value: unknown }) {
  if (Array.isArray(value))
    return (
      <ol>
        {value.map((item, index) => (
          <li key={index}>
            <SavedValues value={item} />
          </li>
        ))}
      </ol>
    );
  if (value && typeof value === 'object')
    return (
      <dl>
        {Object.entries(value)
          .filter(([key]) => key !== 'mode' && key !== 'expandedStages')
          .map(([key, item]) => (
            <div key={key}>
              <dt>
                <strong>{names[key] ?? key}</strong>
              </dt>
              <dd>
                <SavedValues value={item} />
              </dd>
            </div>
          ))}
      </dl>
    );
  return (
    <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {value === ''
        ? 'Empty'
        : typeof value === 'boolean'
          ? value
            ? 'Yes'
            : 'No'
          : String(value ?? '')}
    </span>
  );
}

/** Earlier copies are read-only. Starting again seeds current server values,
 * never the old submitted payload, and requires a separate explicit action. */
export function QuotationDraftControls({ draft }: { draft: Draft }) {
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
    <div className="qs-draft-review">
      {draft.canStartCurrent && (
        <button
          type="button"
          className="qs-btn"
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
                    : 'The current section could not be opened.',
                );
              }
            })
          }
        >
          {pending ? 'Starting…' : 'Start from current quotation'}
        </button>
      )}
      {draft.hasHistory && (
        <details className="qs-terms-advanced">
          <summary>Earlier saved copies</summary>
          <div className="qs-terms-advanced-content">
            {!loaded && (
              <button
                type="button"
                className="qs-btn"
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
                aria-label={'Saved section version ' + copy.version}
              >
                <h3>Saved section · Version {copy.version}</h3>
                <SavedValues value={copy.values.form} />
              </article>
            ))}
            {loaded && next && (
              <button
                type="button"
                className="qs-btn"
                disabled={pending}
                onClick={() => load(next)}
              >
                Load earlier copies
              </button>
            )}
          </div>
        </details>
      )}
      {message && (
        <p role="status" className="qs-note">
          {message}
        </p>
      )}
    </div>
  );
}
