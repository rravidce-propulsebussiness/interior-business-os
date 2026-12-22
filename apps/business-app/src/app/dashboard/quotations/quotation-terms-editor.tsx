'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { termsDraftForm } from './quotation-draft-forms';
import { useQuotationDraft } from './use-quotation-draft';
import { QuotationDraftControls } from './quotation-draft-controls';
import {
  joinQuotationTerms,
  splitQuotationTerms,
} from './quotation-terms-format';

type Discount = { kind: 'none' | 'fixed' | 'percentage'; value: string };
type TermsInitial = {
  revision_id: string;
  version: number;
  terms: string;
  valid_until: string;
  customer_notes: string;
  internal_notes: string;
  discount: unknown;
};

export function QuotationTermsEditor({
  initial,
  editable,
  canDiscount,
}: {
  initial: TermsInitial;
  editable: boolean;
  canDiscount: boolean;
}) {
  const fieldId = useId();
  const fields = splitQuotationTerms(initial.terms);
  const [validUntil, setValidUntil] = useState(initial.valid_until);
  const [inclusions, setInclusions] = useState(fields.inclusions);
  const [exclusions, setExclusions] = useState(fields.exclusions);
  const [warranty, setWarranty] = useState(fields.warranty);
  const [additional, setAdditional] = useState(fields.additional);
  const [workProgramme, setWorkProgramme] = useState(fields.workProgramme);
  const [termination, setTermination] = useState(fields.termination);
  const [disputeResolution, setDisputeResolution] = useState(
    fields.disputeResolution,
  );
  const [customerNotes, setCustomerNotes] = useState(initial.customer_notes);
  const [internalNotes, setInternalNotes] = useState(initial.internal_notes);
  const savedDiscount: Discount = (() => {
    const value = initial.discount;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const input = value as Record<string, unknown>;
      if (
        ['none', 'fixed', 'percentage'].includes(String(input.kind)) &&
        typeof input.value === 'string'
      )
        return { kind: input.kind as Discount['kind'], value: input.value };
    }
    return { kind: 'none', value: '0' };
  })();
  const [discount, setDiscount] = useState<Discount>(savedDiscount);
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const form = {
    validUntil,
    inclusions,
    exclusions,
    warranty,
    additional,
    workProgramme,
    termination,
    disputeResolution,
    customerNotes,
    internalNotes,
    discount,
  };
  const conditions = {
    ...form,
    kind: 'terms',
    discount: canDiscount ? discount : savedDiscount,
  };
  const draft = useQuotationDraft({
    id: initial.revision_id,
    version: initial.version,
    section: 'terms',
    enabled: editable,
    editable,
    form,
    conditions,
    decode: (value) => termsDraftForm.parse(value),
    restore: (value) => {
      setValidUntil(value.validUntil);
      setInclusions(value.inclusions);
      setExclusions(value.exclusions);
      setWarranty(value.warranty);
      setAdditional(value.additional);
      setWorkProgramme(value.workProgramme);
      setTermination(value.termination);
      setDisputeResolution(value.disputeResolution);
      setCustomerNotes(value.customerNotes);
      setInternalNotes(value.internalNotes);
      setDiscount(value.discount);
    },
  });
  const canEdit =
    editable && draft.ready && !draft.blocked && !(draft.local && pending);
  const feedback = draft.blocked ? draft.message : message || draft.message;

  const save = () => {
    if (!canEdit || pending) return;
    if (
      !/^\d{4}-\d\d-\d\d$/.test(validUntil) ||
      !Number.isFinite(Date.parse(validUntil))
    ) {
      setMessage('Enter a valid quotation expiry date.');
      return;
    }
    if (customerNotes.length > 10000 || internalNotes.length > 10000) {
      setMessage('Notes exceed the 10,000-character limit.');
      return;
    }
    try {
      joinQuotationTerms({
        inclusions,
        exclusions,
        warranty,
        additional,
        workProgramme,
        termination,
        disputeResolution,
        paymentPlan: fields.paymentPlan,
      });
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Please review the terms.',
      );
      return;
    }
    setMessage('');
    startTransition(async () => {
      try {
        const phone = draft.submit();
        if (phone) {
          setMessage(await phone);
          return;
        }
        const response = await fetch(
          '/dashboard/quotations/' + initial.revision_id + '/conditions',
          {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(conditions),
          },
        );
        const result: unknown = await response.json().catch(() => null);
        const data =
          result && typeof result === 'object'
            ? (result as { id?: string; message?: string; reference?: string })
            : null;
        if (!response.ok || !data?.id) {
          setMessage(
            (data?.message ||
              'Could not save quotation terms (HTTP ' +
                response.status +
                ').') + (data?.reference ? ' Reference ' + data.reference : ''),
          );
          return;
        }
        setMessage(
          data.message || 'Terms & Inclusions saved to this quotation.',
        );
        router.refresh();
      } catch {
        setMessage(
          'Network error saving quotation conditions. Please try again.',
        );
      }
    });
  };

  const textField = (
    key: string,
    label: string,
    helper: string,
    value: string,
    onChange: (value: string) => void,
    symbol: string,
    rows: number,
  ) => (
    <label className="qs-terms-field" htmlFor={fieldId + '-terms-' + key}>
      <span className="qs-terms-field-heading">
        <span className="qs-terms-field-icon" aria-hidden="true">
          {symbol}
        </span>
        <span>
          <strong>{label}</strong>
          <small>{helper}</small>
        </span>
      </span>
      <textarea
        id={fieldId + '-terms-' + key}
        value={value}
        rows={rows}
        maxLength={key === 'additional' ? 9000 : 7000}
        disabled={!canEdit}
        placeholder={'Enter ' + label.toLowerCase() + '…'}
        onChange={(e) => onChange(e.target.value)}
        className="qs-terms-input qs-terms-textarea"
      />
    </label>
  );

  return (
    <section
      className="qs-terms-workspace"
      aria-label="Quotation terms and inclusions"
    >
      <header className="qs-terms-heading">
        <div>
          <span className="qs-terms-eyebrow">02 · Quotation conditions</span>
          <h2>Terms &amp; Inclusions</h2>
        </div>
        <span className="qs-terms-saved">Quote-specific</span>
      </header>

      <div className="qs-terms-grid">
        <label
          className="qs-terms-field qs-terms-date-card"
          htmlFor={fieldId + '-validity'}
        >
          <span className="qs-terms-field-heading">
            <span className="qs-terms-field-icon" aria-hidden="true">
              ◷
            </span>
            <span>
              <strong>Quotation validity</strong>
              <small>The last date the quoted prices remain valid</small>
            </span>
          </span>
          <input
            id={fieldId + '-validity'}
            type="date"
            required
            className="qs-terms-input"
            value={validUntil}
            disabled={!canEdit}
            onChange={(event) => setValidUntil(event.target.value)}
          />
        </label>
        {textField(
          'inclusions',
          'Inclusions',
          'What is covered in this quotation',
          inclusions,
          setInclusions,
          '✓',
          4,
        )}
        {textField(
          'exclusions',
          'Exclusions',
          'Work and materials not included',
          exclusions,
          setExclusions,
          '−',
          4,
        )}
        {textField(
          'warranty',
          'Warranty',
          'Applicable coverage, duration and conditions',
          warranty,
          setWarranty,
          '◇',
          4,
        )}
        <div className="qs-terms-wide">
          {textField(
            'additional',
            'Additional terms',
            'Site conditions, owner responsibilities and special agreements',
            additional,
            setAdditional,
            '☷',
            4,
          )}
        </div>
        <div className="qs-terms-wide">
          {textField(
            'notes',
            'Customer notes',
            'Optional message printed for the client',
            customerNotes,
            setCustomerNotes,
            '✎',
            3,
          )}
        </div>
      </div>

      <details className="qs-terms-advanced qs-agreement-clauses">
        <summary>
          Agreement clauses <span aria-hidden="true">⌄</span>
        </summary>
        <div className="qs-terms-advanced-content">
          {textField(
            'work-programme',
            'Work programme & completion',
            'Agreed start conditions, duration and completion milestones',
            workProgramme,
            setWorkProgramme,
            '◷',
            4,
          )}
          {textField(
            'termination',
            'Termination & indemnification',
            'Agreed notice, settlement, liability and indemnity conditions',
            termination,
            setTermination,
            '§',
            5,
          )}
          {textField(
            'dispute-resolution',
            'Dispute resolution',
            'Agreed escalation, mediation or jurisdiction terms',
            disputeResolution,
            setDisputeResolution,
            '◇',
            4,
          )}
        </div>
      </details>

      <details className="qs-terms-advanced">
        <summary>
          More quotation options <span aria-hidden="true">⌄</span>
        </summary>
        <div className="qs-terms-advanced-content">
          {textField(
            'internal',
            'Internal notes',
            'Visible to your team only; not printed in customer PDF',
            internalNotes,
            setInternalNotes,
            '▤',
            3,
          )}
          {canDiscount && (
            <div className="qs-terms-discount">
              <label htmlFor={fieldId + '-discount'}>Quotation discount</label>
              <div className="qs-terms-discount-row">
                <select
                  id={fieldId + '-discount'}
                  value={discount.kind}
                  disabled={!canEdit}
                  onChange={(event) =>
                    setDiscount((old) => ({
                      ...old,
                      kind: event.target.value as Discount['kind'],
                    }))
                  }
                >
                  <option value="none">No discount</option>
                  <option value="fixed">Fixed amount</option>
                  <option value="percentage">Percentage</option>
                </select>
                {discount.kind !== 'none' && (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label="Discount value"
                    disabled={!canEdit}
                    value={discount.value}
                    onChange={(event) =>
                      setDiscount((old) => ({
                        ...old,
                        value: event.target.value,
                      }))
                    }
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </details>

      <div className="qs-terms-footer">
        <p>
          <strong>Payment stages stay in one schedule.</strong> Edit groups in
          the Payment Schedule tab. Saving terms keeps that schedule unchanged.
          Quote PDFs show pricing and scope; Agreement PDFs include payment
          terms and any saved agreement clauses.
        </p>
        {editable && (
          <button
            type="button"
            data-studio-save="files"
            onClick={save}
            disabled={pending || !canEdit}
            className="qs-terms-save"
          >
            {pending ? 'Saving conditions…' : 'Save Terms & Inclusions →'}
          </button>
        )}
      </div>
      {feedback && (
        <p className="qs-terms-message" role="status">
          {feedback}
        </p>
      )}
      <QuotationDraftControls draft={draft} />
    </section>
  );
}
