'use client';
import { interiorAreaSqft } from '@business-os/core/interior-quotation';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { QuotationPackage } from '@business-os/database/quotation-packages';
import { applyIndustryQuotationPackage } from './industry-package-actions';
import { addInteriorStudioLine } from './interior-actions';
import { interiorDraftForm } from './quotation-draft-forms';
import { useQuotationDraft } from './use-quotation-draft';
import { QuotationDraftControls } from './quotation-draft-controls';

const furniture = [
  'Wardrobe',
  'Modular Kitchen Base Unit',
  'Kitchen Overhead Unit',
  'TV Unit',
  'Loft',
  'Pooja Unit',
  'Crockery Unit',
  'Study Table',
  'Wall Panelling',
  'Custom Work',
];
const roomPresets = [
  'Living Room',
  'Kitchen',
  'Master Bedroom',
  'Children Bedroom',
  'Guest Bedroom',
  'Pooja Room',
  'Utility',
  'Other',
];
export function InteriorRoomBuilder({
  revisionId,
  version,
  packages,
  currency,
  initialPackageId,
  canSubmitLine = false,
  canSubmitPackage = false,
}: {
  revisionId: string;
  version: number;
  packages: QuotationPackage[];
  currency: string;
  initialPackageId?: string;
  canSubmitLine?: boolean;
  canSubmitPackage?: boolean;
}) {
  const fieldId = useId();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const [packageId, setPackageId] = useState(
    initialPackageId === 'custom'
      ? 'custom'
      : (packages.find((item) => item.id === initialPackageId)?.id ??
          (packages.length ? '' : 'custom')),
  );
  const [packageQuantity, setPackageQuantity] = useState('1');
  const selectedPackage = packages.find((item) => item.id === packageId);
  const packageTotal = selectedPackage
    ? Number(selectedPackage.basePrice) * Number(packageQuantity)
    : 0;
  const displayPrice = (amount: number) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  const currencyLabel =
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
    })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value ?? currency;
  const priceUnit =
    selectedPackage?.pricingBasis === 'per_sqft'
      ? 'sq ft'
      : selectedPackage?.pricingBasis === 'per_bhk'
        ? 'BHK'
        : selectedPackage?.pricingBasis === 'per_unit'
          ? 'unit'
          : 'package';
  const [entry, setEntry] = useState({
    room: 'Living Room',
    item: 'TV Unit',
    length: '',
    width: '',
    rate: '',
    plywood: '',
    finish: '',
    hardware: '',
    door: '',
    remarks: '',
  });
  const draft = useQuotationDraft({
    id: revisionId,
    version,
    section: 'interior',
    editable: true,
    form: { packageId, packageQuantity, entry },
    decode: (value) => interiorDraftForm.parse(value),
    restore: (value) => {
      setPackageId(value.packageId);
      setPackageQuantity(value.packageQuantity);
      setEntry(value.entry);
    },
  });
  const canEdit = draft.ready && !draft.blocked && !(draft.local && pending);
  const feedback = draft.blocked ? draft.message : message || draft.message;
  const canSaveLine = canEdit && (!draft.local || canSubmitLine);
  const canSavePackage = canEdit && (!draft.local || canSubmitPackage);
  const change = (key: keyof typeof entry, value: string) => {
    setEntry((previous) => ({ ...previous, [key]: value }));
    setMessage('');
  };
  let area = 0;
  try {
    area = Number(interiorAreaSqft(entry.length, entry.width));
  } catch {
    // Incomplete measurements stay editable and do not invent a price.
  }
  const total = Math.round(area * Number(entry.rate || 0) * 100) / 100;
  const inputClass =
    'w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

  return (
    <section className="qs-card" aria-label="Interior BOQ editor">
      <div className="qs-heading" style={{ marginBottom: 12 }}>
        <div>
          <h2>Room-wise Interior BOQ</h2>
        </div>
        <span className="qs-selected-pill">L × B × {currencyLabel} / SFT</span>
      </div>
      <div className="mb-5 rounded-2xl border border-blue-200 bg-blue-50 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <strong className="text-sm font-extrabold text-slate-950">
              Select Quotation Package
            </strong>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="qs-field">
            Company package
            <select
              className={inputClass}
              value={packageId}
              disabled={!canEdit}
              onChange={(event) => {
                setPackageId(event.target.value);
                setPackageQuantity('1');
                setMessage('');
              }}
            >
              <option value="">Select a package</option>
              {packages.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {displayPrice(Number(item.basePrice))}
                </option>
              ))}
              <option value="custom">Custom Quote</option>
            </select>
          </label>
          {selectedPackage && (
            <label className="qs-field">
              Quantity ({priceUnit})
              <input
                className={inputClass}
                type="number"
                inputMode="decimal"
                min="0.01"
                max={
                  selectedPackage?.pricingBasis === 'per_bhk'
                    ? 20
                    : selectedPackage?.pricingBasis === 'per_unit'
                      ? 1000
                      : 1000000
                }
                step={
                  selectedPackage?.pricingBasis === 'per_unit' ||
                  selectedPackage?.pricingBasis === 'per_bhk' ||
                  selectedPackage?.pricingBasis === 'fixed'
                    ? '1'
                    : '.01'
                }
                disabled={
                  !canEdit ||
                  !selectedPackage ||
                  selectedPackage.pricingBasis === 'fixed'
                }
                value={packageQuantity}
                onChange={(event) => setPackageQuantity(event.target.value)}
              />
            </label>
          )}
          {selectedPackage && (
            <div className="sm:col-span-2 rounded-xl border border-blue-100 bg-white p-4">
              <p className="text-xs font-semibold text-slate-700">
                {selectedPackage.description ||
                  'Company package specifications'}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <strong className="text-xl font-black text-blue-700">
                  {Number.isFinite(packageTotal)
                    ? displayPrice(packageTotal)
                    : '—'}
                </strong>
                <button
                  type="button"
                  className="qs-btn primary"
                  disabled={
                    !canSavePackage ||
                    pending ||
                    !Number.isFinite(packageTotal) ||
                    Number(packageQuantity) <= 0
                  }
                  data-studio-save={selectedPackage ? 'quote' : undefined}
                  onClick={() => {
                    setMessage('');
                    if (!canSavePackage || pending) return;
                    start(async () => {
                      try {
                        const phone = draft.submit();
                        if (phone) {
                          setMessage(await phone);
                          return;
                        }
                        const savedDraft = draft.persist();
                        if (savedDraft) await savedDraft;
                        const result = await applyIndustryQuotationPackage({
                          revisionId,
                          version,
                          packageId,
                          quantity: packageQuantity,
                        });
                        setMessage(result.message);
                        if (result.ok) {
                          setPackageId('');
                          setPackageQuantity('1');
                          router.refresh();
                        }
                      } catch (error) {
                        setMessage(
                          error instanceof Error
                            ? error.message
                            : 'Could not apply the quotation package. Your inputs remain here.',
                        );
                      }
                    });
                  }}
                >
                  {pending ? 'Applying…' : '+ Add company package'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      {packageId === 'custom' && (
        <>
          <div className="mb-3">
            <h3 className="text-sm font-extrabold text-slate-950">
              Editable custom quotation items
            </h3>
          </div>
          <form
            className="qs-fields"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSaveLine || pending) return;
              start(async () => {
                try {
                  const phone = draft.submit();
                  if (phone) {
                    setMessage(await phone);
                    return;
                  }
                  const savedDraft = draft.persist();
                  if (savedDraft) await savedDraft;
                  const result = await addInteriorStudioLine({
                    revisionId,
                    version,
                    ...entry,
                  });
                  setMessage(result.message);
                  if (result.ok) {
                    setEntry((prev) => ({
                      ...prev,
                      length: '',
                      width: '',
                      remarks: '',
                    }));
                    router.refresh();
                  }
                } catch (error) {
                  setMessage(
                    error instanceof Error
                      ? error.message
                      : 'Could not add the quotation item. Your inputs remain here.',
                  );
                }
              });
            }}
          >
            <label className="qs-field">
              Room / Area *
              <input
                className={inputClass}
                disabled={!canEdit}
                list={fieldId + '-rooms'}
                value={entry.room}
                maxLength={80}
                minLength={2}
                required
                onChange={(e) => change('room', e.target.value)}
              />
              <datalist id={fieldId + '-rooms'}>
                {roomPresets.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <label className="qs-field qs-field-wide">
              Work description *
              <input
                className={inputClass}
                disabled={!canEdit}
                list={fieldId + '-items'}
                value={entry.item}
                maxLength={150}
                required
                onChange={(e) => change('item', e.target.value)}
              />
              <datalist id={fieldId + '-items'}>
                {furniture.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>

            <label className="qs-field">
              Length (feet) *
              <input
                className={inputClass}
                disabled={!canEdit}
                type="number"
                inputMode="decimal"
                min=".01"
                max="9999.99"
                step=".01"
                required
                value={entry.length}
                onChange={(e) => change('length', e.target.value)}
                placeholder="8"
              />
            </label>
            <label className="qs-field">
              Breadth / height (feet) *
              <input
                className={inputClass}
                disabled={!canEdit}
                type="number"
                inputMode="decimal"
                min=".01"
                max="9999.99"
                step=".01"
                required
                value={entry.width}
                onChange={(e) => change('width', e.target.value)}
                placeholder="7"
              />
            </label>
            <label className="qs-field">
              Selling rate ({currencyLabel} / sq ft) *
              <input
                className={inputClass}
                disabled={!canEdit}
                type="number"
                inputMode="decimal"
                min=".01"
                max="999999.99"
                step=".01"
                required
                value={entry.rate}
                onChange={(e) => change('rate', e.target.value)}
                placeholder="Enter company rate"
              />
            </label>
            <label className="qs-field">
              Plywood / core
              <input
                className={inputClass}
                disabled={!canEdit}
                value={entry.plywood}
                maxLength={120}
                onChange={(e) => change('plywood', e.target.value)}
                placeholder="e.g. BWP plywood, 18 mm"
              />
            </label>
            <label className="qs-field">
              Finish / laminate
              <input
                className={inputClass}
                disabled={!canEdit}
                value={entry.finish}
                maxLength={120}
                onChange={(e) => change('finish', e.target.value)}
                placeholder="e.g. 1 mm laminate / PU"
              />
            </label>
            <label className="qs-field">
              Hardware brand
              <input
                className={inputClass}
                disabled={!canEdit}
                value={entry.hardware}
                maxLength={120}
                onChange={(e) => change('hardware', e.target.value)}
                placeholder="e.g. Hettich / Hafele"
              />
            </label>
            <label className="qs-field">
              Door / shutter type
              <input
                className={inputClass}
                disabled={!canEdit}
                value={entry.door}
                maxLength={120}
                onChange={(e) => change('door', e.target.value)}
                placeholder="e.g. Glass / PU / laminate"
              />
            </label>
            <label className="qs-field qs-field-wide">
              Item specification / additional notes
              <input
                className={inputClass}
                disabled={!canEdit}
                value={entry.remarks}
                maxLength={350}
                onChange={(e) => change('remarks', e.target.value)}
                placeholder="Soft-close hinges, profile glass, accessories…"
              />
            </label>
            <div className="qs-field-full qs-totals-bar" role="status">
              <span>
                <span className="qs-muted">Calculated quantity</span>
                <strong
                  style={{ display: 'block', color: '#172842', fontSize: 16 }}
                >
                  {Number.isFinite(area)
                    ? area.toLocaleString('en-IN', { maximumFractionDigits: 2 })
                    : '0'}{' '}
                  sq ft
                </strong>
              </span>
              <span style={{ textAlign: 'right' }}>
                <span className="qs-muted">Line amount (before discounts)</span>
                <strong style={{ display: 'block' }}>
                  {Number.isFinite(total) ? displayPrice(total) : '—'}
                </strong>
              </span>
            </div>
            <div
              className="qs-field-full qs-toolbar"
              style={{ justifyContent: 'flex-end' }}
            >
              <button
                className="qs-btn primary"
                type="submit"
                disabled={pending || !canSaveLine}
                data-studio-save={!selectedPackage ? 'quote' : undefined}
              >
                {pending ? 'Saving item…' : '＋ Add item to quotation'}
              </button>
            </div>
          </form>
        </>
      )}
      {packageId === '' && (
        <p className="qs-info-box">Select a saved package or Custom Quote.</p>
      )}
      {draft.local &&
        ((packageId === 'custom' && !canSubmitLine) ||
          (selectedPackage && !canSubmitPackage)) && (
          <p role="status" className="qs-note">
            Saving this item is unavailable with the current quotation access.
            Your unfinished inputs can stay on this phone.
          </p>
        )}
      {feedback && (
        <p role="status" className="qs-message" style={{ marginTop: 12 }}>
          {feedback}
        </p>
      )}
      <QuotationDraftControls draft={draft} />
    </section>
  );
}
