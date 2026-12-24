'use client';
import { useSitePreparation } from './use-site-preparation';
import { phoneSite } from '../phone-site';
import { useRef, useState, useTransition } from 'react';
import { requestWorkItemMaterials } from './[id]/site/work-item-actions';
import type { BoqItem } from './project-v2-data';

const UNITS = [
  'bags',
  'kg',
  'tonnes',
  'litres',
  'nos',
  'sqft',
  'sqm',
  'cft',
  'cum',
  'yards',
  'metres',
  'feet',
] as const;
const COMMON = [
  'Cement (OPC 53)',
  'River sand',
  'M-sand',
  '20 mm aggregate',
  '12 mm aggregate',
  'TMT steel',
  'Bricks',
  'Binding wire',
  'Cover blocks',
  'Shuttering plywood',
];
type Line = {
  source: 'boq' | 'manual';
  boq_item_id: string;
  item: string;
  quantity: string;
  unit: string;
  required_date: string;
};
function restoreLines(raw: string): Line[] | null {
  try {
    const lines: unknown = JSON.parse(raw);
    if (!Array.isArray(lines) || !lines.length || lines.length > 12)
      return null;
    return lines.every(
      (line) =>
        line &&
        (line.source === 'manual' || line.source === 'boq') &&
        UNITS.includes(line.unit) &&
        ['boq_item_id', 'item', 'quantity', 'required_date'].every(
          (key) => typeof line[key] === 'string',
        ),
    )
      ? lines
      : null;
  } catch {
    return null;
  }
}
const guessUnit = (label: string) =>
  UNITS.find((u) => label.toLowerCase().startsWith(u.slice(0, 3))) ?? 'nos';

/** One Request Material action: pick BOQ lines where available, or type a
 * material. Requests go to approval/procurement; nothing is ordered here. */
export function MaterialRequestSheet({
  projectId,
  stageId,
  index,
  workTitle,
  boq,
  tomorrow,
  onDone,
}: {
  projectId: string;
  stageId: string;
  index: number;
  workTitle: string;
  boq: BoqItem[];
  tomorrow: string;
  onDone: () => void;
}) {
  const fresh = (): Line => ({
    source: boq.length ? 'boq' : 'manual',
    boq_item_id: '',
    item: '',
    quantity: '',
    unit: 'bags',
    required_date: tomorrow,
  });
  const draft = useSitePreparation({
    operation: 'materials',
    projectId,
    stageId,
    index,
    workTitle,
  });
  const [edited, setLines] = useState<Line[] | null>(null);
  const restored = draft.initial
    ? restoreLines(draft.initial.lines ?? '')
    : undefined;
  const lines = edited ?? restored ?? [fresh()];
  const invalid = restored === null;
  const missing = lines.some(
    (line) =>
      line.source === 'boq' &&
      (!boq.length ||
        (line.boq_item_id &&
          !boq.some((item) => item.id === line.boq_item_id))),
  );
  const change = (next: Line[]) => {
    setLines(next);
    draft.save({ lines: JSON.stringify(next) });
  };
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  // Reuse one submission ID for exact retries; reset whenever input changes or commits.
  const submissionRef = useRef<string | null>(null);
  const resetSubmission = () => {
    submissionRef.current = null;
  };
  const currentSubmission = () => {
    submissionRef.current ??= crypto.randomUUID();
    return submissionRef.current;
  };
  const update = (i: number, patch: Partial<Line>) => {
    resetSubmission();
    change(lines.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const form = new FormData();
    form.set(
      'items',
      JSON.stringify(
        lines.map((l) =>
          l.source === 'boq'
            ? {
                boq_item_id: l.boq_item_id || undefined,
                quantity: l.quantity,
                unit: l.unit,
                required_date: l.required_date,
              }
            : {
                item: l.item,
                quantity: l.quantity,
                unit: l.unit,
                required_date: l.required_date,
              },
        ),
      ),
    );
    setMessage(null);
    if (draft.bundled) {
      if (!invalid && !missing) start(() => draft.submit(form));
      return;
    }
    const submissionId = currentSubmission();
    start(async () => {
      const result = await (phoneSite('materials', projectId, form, {
        stageId,
        index,
      }) ??
        requestWorkItemMaterials(
          { projectId, stageId, index },
          form,
          submissionId,
        ));
      setMessage({ ok: result.saved, text: result.message });
      if (result.saved) {
        resetSubmission();
        setLines([fresh()]);
        onDone();
      }
    });
  };
  return (
    <form className="pf-material" onSubmit={submit}>
      <h4>
        Request material <small>for {workTitle}</small>
      </h4>
      {lines.map((line, i) => (
        <fieldset
          key={i}
          className="pf-material-line"
          disabled={pending || draft.disabled || invalid}
        >
          <legend className="pf-sr">Material {i + 1}</legend>
          {(boq.length > 0 || line.source === 'boq') && (
            <div className="pf-seg" role="radiogroup" aria-label="Source">
              <button
                type="button"
                role="radio"
                aria-checked={line.source === 'boq'}
                onClick={() => update(i, { source: 'boq' })}
              >
                From BOQ
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={line.source === 'manual'}
                onClick={() => update(i, { source: 'manual' })}
              >
                Other
              </button>
            </div>
          )}
          {line.source === 'boq' ? (
            <select
              required
              value={line.boq_item_id}
              aria-label="BOQ item"
              onChange={(e) => {
                const b = boq.find((x) => x.id === e.target.value);
                update(i, {
                  boq_item_id: e.target.value,
                  unit: b ? guessUnit(b.unit) : line.unit,
                });
              }}
            >
              <option value="">Choose BOQ item…</option>
              {boq.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.quantity ? ' · ' + b.quantity + ' ' + b.unit : ''}
                </option>
              ))}
            </select>
          ) : (
            <>
              <input
                required
                list={'pf-common-' + stageId}
                value={line.item}
                onChange={(e) => update(i, { item: e.target.value })}
                placeholder="Cement, sand, steel, bricks…"
                maxLength={200}
                aria-label="Material"
              />
              <datalist id={'pf-common-' + stageId}>
                {COMMON.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </>
          )}
          <div className="pf-row">
            <input
              required
              inputMode="decimal"
              value={line.quantity}
              onChange={(e) => update(i, { quantity: e.target.value })}
              placeholder="Qty"
              aria-label="Quantity"
            />
            <select
              value={line.unit}
              onChange={(e) => update(i, { unit: e.target.value })}
              aria-label="Unit"
            >
              {UNITS.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
            <input
              required
              type="date"
              value={line.required_date}
              onChange={(e) => update(i, { required_date: e.target.value })}
              aria-label="Required on"
            />
          </div>
          {lines.length > 1 && (
            <button
              type="button"
              className="pf-link"
              onClick={() => {
                resetSubmission();
                change(lines.filter((_, j) => j !== i));
              }}
            >
              Remove
            </button>
          )}
        </fieldset>
      ))}
      <div className="pf-row">
        {lines.length < 12 && (
          <button
            type="button"
            className="pf-btn"
            disabled={pending || draft.disabled || invalid}
            onClick={() => {
              resetSubmission();
              change([...lines, fresh()]);
            }}
          >
            ＋ Another item
          </button>
        )}
        <button
          className="pf-btn pf-btn-primary"
          disabled={pending || draft.disabled || invalid || missing}
        >
          {pending ? 'Sending…' : 'Send request'}
        </button>
      </div>
      {invalid && (
        <p role="alert">
          Saved lines could not be read. Review the original phone copy.
        </p>
      )}
      {missing && (
        <p role="alert">
          A saved BOQ item is unavailable. Review the material source before
          submitting.
        </p>
      )}
      {draft.notice && <p role="status">{draft.notice}</p>}
      {message && (
        <p role="status" className={'pf-msg ' + (message.ok ? 'ok' : 'bad')}>
          {message.text}
        </p>
      )}
    </form>
  );
}
