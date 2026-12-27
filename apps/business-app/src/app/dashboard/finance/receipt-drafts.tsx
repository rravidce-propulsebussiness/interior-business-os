'use client';

import { useEffect, useState } from 'react';
import { phoneDraftWriter, phoneRows, type PhoneRow } from '../phone-editor';
import { FinanceForm } from './form';
import { receiptFields, type ReceiptMethod } from './receipt-fields';

function drafts(rows: PhoneRow[], contract: string) {
  return rows.filter(
    (row) =>
      row.kind === 'finance' &&
      row.state === 'draft' &&
      !row.recovery &&
      row.input.action === 'receipt_draft' &&
      row.input.contract_id === contract,
  );
}

export function ReceiptDrafts({
  selected,
  methods,
}: {
  selected: string;
  methods: ReceiptMethod[];
}) {
  const [saved, setSaved] = useState<PhoneRow[]>();
  const [failed, setFailed] = useState(false);
  const [write] = useState(() => phoneDraftWriter());
  const [fresh, setFresh] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let active = true;
    void phoneRows().then(
      (rows) => {
        if (active) setSaved(drafts(rows, selected));
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [selected]);
  if (failed) return <p role="alert">Unable to open saved receipt drafts.</p>;
  if (!saved) return <p role="status">Checking saved receipts…</p>;
  return (
    <section className="fw-payment-workspace">
      <p className="fw-footnote">
        Drafts stay on this phone. Confirm the milestone balance and record the
        receipt online before treating it as paid.
      </p>
      {[...saved, null].map((row) => {
        const key = row?.key ?? fresh;
        const values = row?.input.values as Record<string, unknown> | undefined;
        const validMethod = methods.some((m) => m.id === values?.method_id);
        return (
          <details key={key} className="fw-payment-inline">
            <summary>{row?.label ?? 'Prepare received payment'}</summary>
            <FinanceForm
              title="Save receipt draft"
              initial={{
                action: 'receipt_draft',
                input: {
                  ...values,
                  method_id: validMethod ? values?.method_id : '',
                },
              }}
              fields={receiptFields([
                { id: '', name: 'Select payment method' },
                ...methods,
              ])}
              saveDraft={async (input) => {
                const amount = String(input.amount).trim();
                if (
                  !/^\d{1,12}(\.\d{1,2})?$/.test(amount) ||
                  Number(amount) <= 0 ||
                  !methods.some((m) => m.id === input.method_id)
                )
                  throw Error('Invalid receipt');
                const rows = await write((current) => {
                  const old = current.find((r) => r.key === key);
                  if (
                    row
                      ? !old ||
                        !drafts([old], selected).length ||
                        old.input.token !== row.input.token
                      : old
                  )
                    throw Error('Receipt changed');
                  const next: PhoneRow = {
                    key,
                    kind: 'finance',
                    state: 'draft',
                    label: `Receipt draft · ₹${amount} · ${input.payment_date}`,
                    created: Date.now(),
                    input: {
                      action: 'receipt_draft',
                      contract_id: selected,
                      token: crypto.randomUUID(),
                      values: input,
                    },
                  };
                  if (old) current[current.indexOf(old)] = next;
                  else current.push(next);
                });
                setSaved(drafts(rows, selected));
                if (!row) setFresh(crypto.randomUUID());
              }}
            />
          </details>
        );
      })}
    </section>
  );
}
