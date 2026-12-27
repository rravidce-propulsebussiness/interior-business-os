'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { paymentDraftForm } from './quotation-draft-forms';
import { useQuotationDraft } from './use-quotation-draft';
import { QuotationDraftControls } from './quotation-draft-controls';
import {
  savedStagePaymentPlan,
  savedStagePaymentLinks,
} from '@business-os/core/quotation-payment-plan';
import { ConstructionProgramEditor } from './construction-program-editor';

type Milestone = { name: string; percent: string; stageCodes: string[] };
type Props = {
  industry: string;
  floorNames?: string[];
  companyDefaults?: unknown;
  total: string;
  currency: string;
  editable: boolean;
  initial: {
    revision_id: string;
    version: number;
    terms: string;
    valid_until: string;
    customer_notes: string;
    internal_notes: string;
    discount: unknown;
  };
};

const defaultInteriorStages: Milestone[] = [
  { name: 'Agreement & advance', percent: '20', stageCodes: [] },
  { name: 'Design approval', percent: '20', stageCodes: [] },
  { name: 'Material procurement', percent: '30', stageCodes: [] },
  { name: 'Installation', percent: '20', stageCodes: [] },
  { name: 'Handover', percent: '10', stageCodes: [] },
];

function GenericPaymentSchedule({ total, currency, editable, initial }: Props) {
  const saved = savedStagePaymentPlan(initial.terms);
  const links = savedStagePaymentLinks(initial.terms);
  const [rows, setRows] = useState<Milestone[]>(
    saved
      ? saved.map((row, index) => ({
          name: row.name,
          percent: String(row.percent),
          stageCodes: links?.[index] ?? [],
        }))
      : editable
        ? defaultInteriorStages
        : [],
  );
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const router = useRouter();
  const conditions = {
    kind: 'payments',
    stages: rows,
    stageRequirements: {},
    milestoneFlow: {},
  };
  const draft = useQuotationDraft({
    id: initial.revision_id,
    version: initial.version,
    section: 'payments',
    enabled: editable,
    editable,
    form: { mode: 'generic' as const, rows },
    conditions,
    decode: (value) => paymentDraftForm.parse(value),
    restore: (value) => setRows(value.rows),
  });
  const canEdit =
    editable && draft.ready && !draft.blocked && !(draft.local && pending);
  const feedback = draft.blocked ? draft.message : message || draft.message;
  const amount = Number(total) || 0;
  const percentTotal = rows.reduce(
    (sum, row) => sum + (Number(row.percent) || 0),
    0,
  );
  const valid =
    rows.length > 0 &&
    rows.every(
      (row) => row.name.trim().length >= 2 && Number(row.percent) > 0,
    ) &&
    Math.abs(percentTotal - 100) < 0.001;
  const amounts = useMemo(
    () => rows.map((row) => (amount * Number(row.percent)) / 100),
    [amount, rows],
  );
  const money = (value: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(value);
  const save = () => {
    if (!canEdit || pending || !valid) return;
    start(async () => {
      try {
        const phone = draft.submit();
        if (phone) {
          setMessage(await phone);
          return;
        }
        const response = await fetch(
          `/dashboard/quotations/${initial.revision_id}/conditions`,
          {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(conditions),
          },
        );
        const result = (await response.json().catch(() => null)) as {
          id?: string;
          message?: string;
        } | null;
        if (!response.ok || !result?.id) {
          setMessage(
            result?.message ?? 'Could not save this payment schedule.',
          );
          return;
        }
        setMessage('Payment schedule saved to this quotation.');
        router.refresh();
      } catch {
        setMessage('Network error saving this payment schedule.');
      }
    });
  };

  return (
    <section className="qs-card qs-payment-panel">
      <header className="qs-payment-heading">
        <div>
          <h2>Payment schedule</h2>
          <p>Payment milestones and amounts for this quotation.</p>
        </div>
      </header>
      <div className="qs-payment-stages">
        <div className="qs-payment-table-head">
          <span>Milestone</span>
          <span>Share</span>
          <span>Amount</span>
        </div>
        {rows.map((row, index) => (
          <div className="qs-payment-row" key={index}>
            <label className="qs-payment-stage-name">
              <input
                aria-label="Milestone name"
                value={row.name}
                disabled={!canEdit}
                onChange={(event) =>
                  setRows((all) =>
                    all.map((item, i) =>
                      i === index
                        ? { ...item, name: event.target.value }
                        : item,
                    ),
                  )
                }
              />
            </label>
            <label className="qs-payment-percent">
              <input
                aria-label="Payment percentage"
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                value={row.percent}
                disabled={!canEdit}
                onChange={(event) =>
                  setRows((all) =>
                    all.map((item, i) =>
                      i === index
                        ? { ...item, percent: event.target.value }
                        : item,
                    ),
                  )
                }
              />
              <span>%</span>
            </label>
            <div className="qs-payment-amount">
              <output>{money(amounts[index] ?? 0)}</output>
            </div>
            {editable && (
              <button
                className="qs-payment-remove"
                type="button"
                aria-label="Remove milestone"
                disabled={!canEdit}
                onClick={() =>
                  setRows((all) => all.filter((_, i) => i !== index))
                }
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      {editable && (
        <div className="qs-payment-actions">
          <button
            type="button"
            disabled={!canEdit}
            onClick={() =>
              setRows((all) => [
                ...all,
                { name: '', percent: '', stageCodes: [] },
              ])
            }
          >
            + Add payment stage
          </button>
          <button
            className="qs-payment-save"
            type="button"
            disabled={pending || !valid || !canEdit}
            onClick={save}
          >
            {pending ? 'Saving…' : 'Save payment schedule'}
          </button>
        </div>
      )}
      <div className="qs-payment-summary">
        <strong>Total: {percentTotal.toFixed(2)}%</strong>
        <strong>Quoted amount: {money(amount)}</strong>
      </div>
      {feedback && (
        <p className="qs-payment-feedback" role="status">
          {feedback}
        </p>
      )}
      <QuotationDraftControls draft={draft} />
    </section>
  );
}

export function PaymentScheduleEditor(props: Props) {
  const hasCompanyWorkflow =
    Array.isArray(props.companyDefaults) && props.companyDefaults.length > 0;
  if (
    props.industry === 'construction' ||
    props.industry === 'interior' ||
    hasCompanyWorkflow
  )
    return (
      <ConstructionProgramEditor
        total={props.total}
        currency={props.currency}
        editable={props.editable}
        floorNames={
          props.floorNames?.length
            ? props.floorNames
            : props.industry === 'construction'
              ? []
              : ['Project']
        }
        industry={props.industry}
        companyDefaults={props.companyDefaults}
        initial={{
          revision_id: props.initial.revision_id,
          version: props.initial.version,
          terms: props.initial.terms,
        }}
      />
    );
  return <GenericPaymentSchedule {...props} />;
}
