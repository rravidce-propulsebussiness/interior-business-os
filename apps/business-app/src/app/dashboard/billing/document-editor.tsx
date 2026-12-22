'use client';
import { useBillDraft } from './use-bill-draft';
import { useState } from 'react';
import { saveGstDocument } from './actions';
import type { GstInvoiceAppearance } from '@business-os/database/gst-templates';
import type {
  GstDocument,
  GstBusinessProfile,
  GstLine,
} from '@business-os/database/gst';
import type { GstTaxTreatment } from '@business-os/database/gst-compliance';

type Props = {
  bundledDraft?: string;
  existing?: GstDocument | null;
  profile: GstBusinessProfile | null;
  standard: GstInvoiceAppearance;
  existingLayout?: GstInvoiceAppearance | null;
  requestedKind?: 'sales_invoice' | 'purchase_bill';
  order?: {
    id: string;
    productName: string;
    buyerName: string;
    quantity: number;
    unitPrice: number;
  } | null;
};
const input =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-950';
const empty: GstLine = {
  description: '',
  hsnSac: '',
  unit: 'each',
  quantity: 1,
  unitPrice: 0,
  discount: 0,
  gstRate: 18,
};
const n = (x: number) => (Number.isFinite(x) ? x : 0);
export function DocumentEditor({
  existing,
  profile,
  bundledDraft,
  order,
  standard,
  existingLayout,
  requestedKind,
}: Props) {
  const initialKind =
    existing?.kind ??
    (order ? 'sales_invoice' : (requestedKind ?? 'sales_invoice'));
  const [kind, setKind] = useState<'sales_invoice' | 'purchase_bill'>(
    initialKind,
  );
  // The platform standard is enforced again by the server when saving.
  const appearance = existing
    ? (existingLayout?.config ?? standard.config)
    : standard.config;

  const [type, setType] = useState<GstDocument['documentType']>(
    existing?.documentType ?? 'tax_invoice',
  );
  const [taxTreatment, setTaxTreatment] = useState<GstTaxTreatment>(
    existing?.taxTreatment ??
      (initialKind === 'purchase_bill' ? 'registered_purchase' : 'taxable'),
  );
  const [reverseCharge, setReverseCharge] = useState(
    existing?.reverseCharge ?? false,
  );
  const [itcBlocked, setItcBlocked] = useState(
    existing?.itcEligibility === 'blocked',
  );
  const [partyState, setPartyState] = useState(
    existing?.partyState ?? profile?.stateCode ?? '36',
  );
  const [place, setPlace] = useState(
    existing?.placeOfSupply ?? profile?.stateCode ?? '36',
  );
  const [lines, setLines] = useState<GstLine[]>(
    existing?.lines?.length
      ? existing.lines.map((l) => ({ ...l }))
      : order
        ? [
            {
              description: order.productName,
              hsnSac: '',
              unit: 'each',
              quantity: order.quantity,
              unitPrice: order.unitPrice,
              discount: 0,
              gstRate: 18,
            },
          ]
        : Array.from(
            {
              length: Math.min(10, Math.max(1, appearance.blankRows ?? 1)),
            },
            () => ({ ...empty }),
          ),
  );
  const update = (i: number, key: keyof GstLine, value: string) => {
    setLines((prev) =>
      prev.map((line, j) =>
        j === i
          ? {
              ...line,
              [key]: ['quantity', 'unitPrice', 'discount', 'gstRate'].includes(
                key,
              )
                ? Number(value)
                : value,
            }
          : line,
      ),
    );
  };
  const total = lines.reduce((s, l) => {
    const base = Math.max(0, n(l.quantity) * n(l.unitPrice) - n(l.discount));
    return (
      s + base + (type === 'tax_invoice' ? (base * n(l.gstRate)) / 100 : 0)
    );
  }, 0);
  const currency = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  });
  const {
    form: billForm,
    submit: submitDraft,
    offline: draftOffline,
    message: draftMessage,
    loading: draftLoading,
  } = useBillDraft(
    'purchase_bill',
    !existing && !order && kind === 'purchase_bill',
    { type, taxTreatment, reverseCharge, itcBlocked, partyState, place, lines },
    (v) => {
      setType(v.type);
      setTaxTreatment(v.taxTreatment);
      setReverseCharge(v.reverseCharge);
      setItcBlocked(v.itcBlocked);
      setPartyState(v.partyState);
      setPlace(v.place);
      setLines(v.lines);
    },
    bundledDraft,
  );
  return (
    <form
      ref={billForm}
      onSubmit={submitDraft}
      action={bundledDraft === undefined ? saveGstDocument : undefined}
      className="space-y-6"
    >
      {draftMessage && <p role="status">{draftMessage}</p>}
      {existing && (
        <>
          <input type="hidden" name="id" value={existing.id} />
          <input type="hidden" name="version" value={existing.version} />
        </>
      )}
      <input
        type="hidden"
        name="linesJson"
        value={JSON.stringify(
          lines.map((l) => ({
            description: l.description,
            hsnSac: l.hsnSac,
            unit: l.unit,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            gstRate: type === 'tax_invoice' ? l.gstRate : 0,
          })),
        )}
      />
      <input
        type="hidden"
        name="taxTreatment"
        value={
          kind === 'sales_invoice'
            ? type === 'tax_invoice'
              ? 'taxable'
              : type === 'bill_of_supply'
                ? 'exempt'
                : 'non_gst'
            : taxTreatment
        }
      />
      <input
        type="hidden"
        name="itcEligibility"
        value={
          kind === 'purchase_bill' &&
          ['registered_purchase', 'reverse_charge'].includes(taxTreatment)
            ? itcBlocked
              ? 'blocked'
              : 'pending'
            : 'not_applicable'
        }
      />
      {(order || existing?.marketplaceOrderId) && (
        <input
          type="hidden"
          name="marketplaceOrderId"
          value={order?.id ?? existing?.marketplaceOrderId ?? ''}
        />
      )}
      <section className="rounded-2xl border border-blue-200 bg-gradient-to-br from-blue-50 to-white p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-blue-700">
              GST billing · Uniform format
            </p>
            <h2 className="mt-1 text-lg font-extrabold text-slate-950">
              {existing
                ? (existingLayout?.name ?? 'Original invoice layout')
                : standard.name}
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-600">
              Every new invoice follows the platform administrator&apos;s
              standard. Each business supplies its own legal GST identity and
              customer or supplier details. The format cannot change tax
              calculations.
            </p>
          </div>
          <span className="rounded-xl bg-blue-100 px-3 py-2 text-xs font-bold text-blue-700">
            {appearance.layout} · GST-ready register
          </span>
        </div>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <h2 className="mb-5 text-xl font-semibold">Document information</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="grid gap-2 text-sm font-medium">
            Document
            <select
              className={input}
              name="kind"
              value={kind}
              onChange={(e) => {
                const next = e.target.value as typeof kind;
                setKind(next);
                setType('tax_invoice');
                setTaxTreatment(
                  next === 'purchase_bill' ? 'registered_purchase' : 'taxable',
                );
                setReverseCharge(false);
                setItcBlocked(false);
              }}
              disabled={bundledDraft !== undefined || !!existing || !!order}
            >
              <option value="sales_invoice">Sales invoice (outgoing)</option>
              <option value="purchase_bill">Supplier bill (received)</option>
            </select>
            {!!existing && <input type="hidden" name="kind" value={kind} />}
            {!!order && <input type="hidden" name="kind" value={kind} />}
          </label>
          {kind === 'sales_invoice' ? (
            <label className="grid gap-2 text-sm font-medium">
              Tax document type
              <select
                className={input}
                name="documentType"
                value={type}
                onChange={(e) => setType(e.target.value as typeof type)}
              >
                <option value="tax_invoice">Tax invoice</option>
                <option value="bill_of_supply">Bill of supply (no tax)</option>
                <option value="commercial_invoice">
                  Commercial invoice (no tax)
                </option>
              </select>
            </label>
          ) : (
            <input type="hidden" name="documentType" value={type} />
          )}
          {kind === 'purchase_bill' && (
            <label className="grid gap-2 text-sm font-medium">
              GST treatment
              <select
                className={input}
                value={taxTreatment}
                onChange={(event) => {
                  const next = event.target.value as GstTaxTreatment;
                  setTaxTreatment(next);
                  setReverseCharge(next === 'reverse_charge');
                  if (
                    next === 'registered_purchase' ||
                    next === 'reverse_charge'
                  )
                    setType('tax_invoice');
                  else if (next === 'composition_purchase')
                    setType('bill_of_supply');
                  else setType('commercial_invoice');
                }}
              >
                <option value="registered_purchase">
                  Registered supplier · GST/ITC after GSTR-2B match
                </option>
                <option value="unregistered_purchase">
                  Unregistered supplier · no GST credit
                </option>
                <option value="composition_purchase">
                  Composition supplier · no GST credit
                </option>
                <option value="exempt_purchase">
                  Exempt purchase · no GST
                </option>
                <option value="non_gst">Non-GST expense · no GST</option>
                <option value="reverse_charge">
                  Reverse charge · tax paid in cash
                </option>
              </select>
            </label>
          )}
          {kind === 'purchase_bill' && (
            <label className="grid gap-2 text-sm font-medium">
              Supplier bill number
              <input
                className={input}
                required
                name="number"
                maxLength={40}
                defaultValue={existing?.number ?? ''}
                placeholder="Original supplier number"
              />
            </label>
          )}
          <label className="grid gap-2 text-sm font-medium">
            Document date
            <input
              className={input}
              required
              name="date"
              type="date"
              defaultValue={
                existing?.date ?? new Date().toISOString().slice(0, 10)
              }
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Due date (optional)
            <input
              className={input}
              name="dueDate"
              type="date"
              defaultValue={existing?.dueDate ?? ''}
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Place-of-supply state code
            <input
              className={input}
              required
              name="placeOfSupply"
              pattern="[0-9]{2}"
              maxLength={2}
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            />
          </label>
        </div>
        {kind === 'purchase_bill' && (
          <p className="mt-4 text-xs leading-5 text-slate-600">
            Salaries and employee wages belong in Payroll, not here. Use an
            unregistered purchase for a genuine outside carpenter/vendor bill;
            it records the cost but never creates GST input credit.
          </p>
        )}
        {kind === 'purchase_bill' &&
          ['registered_purchase', 'reverse_charge'].includes(taxTreatment) && (
            <label className="mt-4 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={itcBlocked}
                onChange={(event) => setItcBlocked(event.target.checked)}
              />
              Do not claim ITC (blocked, personal, or non-business expense)
            </label>
          )}
        {kind === 'sales_invoice' ? (
          <label className="mt-5 flex items-center gap-2 text-sm">
            <input
              name="reverseCharge"
              type="checkbox"
              value="true"
              checked={reverseCharge}
              onChange={(event) => setReverseCharge(event.target.checked)}
            />
            Reverse charge applies (requires accountant review)
          </label>
        ) : reverseCharge ? (
          <input type="hidden" name="reverseCharge" value="true" />
        ) : null}
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <h2 className="mb-5 text-xl font-semibold">
          {kind === 'sales_invoice' ? 'Invoice recipient' : 'Bill supplier'}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-medium">
            Party name
            <input
              className={input}
              required
              name="partyName"
              minLength={2}
              maxLength={200}
              defaultValue={existing?.partyName ?? order?.buyerName ?? ''}
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            GSTIN (optional for unregistered party)
            <input
              className={input}
              name="partyGstin"
              maxLength={15}
              pattern="[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]"
              defaultValue={existing?.partyGstin ?? ''}
              placeholder="36ABCDE1234F1Z5"
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Party state code
            <input
              className={input}
              required
              name="partyState"
              pattern="[0-9]{2}"
              maxLength={2}
              value={partyState}
              onChange={(e) => setPartyState(e.target.value)}
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Party address
            <textarea
              className={input}
              name="partyAddress"
              rows={2}
              maxLength={1000}
              defaultValue={existing?.partyAddress ?? ''}
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Delivery address (if different)
            <textarea
              className={input}
              name="deliveryAddress"
              rows={2}
              maxLength={1000}
              defaultValue={existing?.deliveryAddress ?? ''}
            />
          </label>
        </div>
      </section>
      {kind === 'purchase_bill' && (
        <section className="rounded-2xl border border-orange-100 bg-orange-50/30 p-5 sm:p-7">
          <h2 className="mb-2 text-xl font-semibold">
            Supplier bill attachment
          </h2>
          <p className="mb-4 text-sm text-slate-600">
            Upload the original outside supplier invoice as evidence. Enter the
            bill items and amount below; the file remains private.
          </p>
          <label className="grid gap-2 text-sm font-medium">
            PDF or photo (optional, maximum 8 MB)
            <input
              type="file"
              name="supplierBillFile"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="block w-full rounded-xl border border-orange-200 bg-white p-3 text-sm"
            />
          </label>
        </section>
      )}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <div className="mb-4 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-xl font-semibold">Goods &amp; services</h2>
          <button
            type="button"
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold"
            onClick={() =>
              setLines((prev) =>
                prev.length >= 50 ? prev : [...prev, { ...empty }],
              )
            }
          >
            + Add row
          </button>
        </div>
        <div className="space-y-4">
          {lines.map((line, i) => (
            <div
              key={i}
              className="rounded-xl border border-slate-200 bg-slate-50 p-4"
            >
              <div className="mb-3 flex justify-between">
                <strong className="text-sm">Item {i + 1}</strong>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={lines.length >= 50}
                    className="text-sm font-semibold text-blue-700 disabled:opacity-40"
                    onClick={() =>
                      setLines((prev) =>
                        prev.length >= 50
                          ? prev
                          : [
                              ...prev.slice(0, i + 1),
                              { ...line },
                              ...prev.slice(i + 1),
                            ],
                      )
                    }
                  >
                    Duplicate row
                  </button>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      className="text-sm text-rose-700"
                      onClick={() =>
                        setLines((prev) => prev.filter((_, j) => j !== i))
                      }
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="grid gap-1 text-xs font-semibold sm:col-span-2">
                  Description
                  <input
                    className={input}
                    required
                    maxLength={500}
                    value={line.description}
                    onChange={(e) => update(i, 'description', e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold">
                  HSN / SAC
                  <input
                    className={input}
                    required
                    maxLength={12}
                    value={line.hsnSac}
                    onChange={(e) => update(i, 'hsnSac', e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold">
                  Unit
                  <input
                    className={input}
                    required
                    maxLength={24}
                    value={line.unit}
                    onChange={(e) => update(i, 'unit', e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold">
                  Quantity
                  <input
                    className={input}
                    type="number"
                    required
                    min="0.001"
                    step="0.001"
                    value={line.quantity}
                    onChange={(e) => update(i, 'quantity', e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold">
                  Unit rate (₹)
                  <input
                    className={input}
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={line.unitPrice}
                    onChange={(e) => update(i, 'unitPrice', e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold">
                  Discount amount (₹)
                  <input
                    className={input}
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.discount}
                    onChange={(e) => update(i, 'discount', e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold">
                  GST rate (%)
                  <input
                    className={input}
                    type="number"
                    required
                    disabled={type !== 'tax_invoice'}
                    min="0"
                    max="40"
                    step="0.01"
                    value={type === 'tax_invoice' ? line.gstRate : 0}
                    onChange={(e) => update(i, 'gstRate', e.target.value)}
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Up to 50 goods or services rows. Duplicated rows remain editable;
          discounts and GST are recalculated when saved.
        </p>
        <p className="mt-4 text-right text-lg font-bold">
          Estimated total: {currency.format(total)}
        </p>
        <p className="mt-1 text-right text-xs text-slate-500">
          Server calculations and tax component rounding are authoritative.
          Choose HSN/SAC and rates based on your actual supply.
        </p>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <label className="grid gap-2 text-sm font-semibold">
          Internal notes
          <textarea
            name="notes"
            className={input}
            rows={3}
            maxLength={2000}
            defaultValue={existing?.notes ?? ''}
          />
        </label>
        {order && (
          <p className="mt-4 text-sm text-teal-800">
            Linked to accepted marketplace request. The quantity and base rate
            must match that request.
          </p>
        )}
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <button
            type="submit"
            disabled={draftLoading}
            formNoValidate={draftOffline}
            className="rounded-xl bg-slate-900 px-6 py-3 font-semibold text-white hover:bg-slate-800"
          >
            {draftOffline ? 'Save on phone' : 'Save draft'}
          </button>
          <p className="text-xs text-slate-500">
            Documents receive a final number only on issuance. GST filing and
            IRN generation are not included.
          </p>
        </div>
      </section>
    </form>
  );
}
