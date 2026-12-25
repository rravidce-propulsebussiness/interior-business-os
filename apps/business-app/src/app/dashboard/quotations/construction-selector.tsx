'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { hasPhone, readSavedSftDraft } from '../phone-editor';
import { useRouter } from 'next/navigation';
import type { ConstructionRate } from '@business-os/database/construction-rates';
import type { ConstructionPackage } from '@business-os/database/construction-packages';
import { PremiumSftBuilder } from './premium-sft-builder';
import { customPricingDraftForm } from './quotation-draft-forms';
import { useQuotationDraft } from './use-quotation-draft';
import { QuotationDraftControls } from './quotation-draft-controls';
import {
  initialConstructionPackageSelection,
  SAVED_PACKAGE_OPTION,
} from './construction-package-selection';
import type { SftEstimateDetails } from '@business-os/core/sft-quotation';
import type { CustomBrandQuote } from '@business-os/core/custom-brand-quote';
import { QuotationPdfControls } from './quotation-pdf-controls';
import {
  previewConstructionPackage,
  saveCustomBrandQuote,
} from './construction-actions';

const money = (v: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
    v,
  );
const field =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900';

function CustomizedQuote({
  rates,
  revisionId,
  version,
  quoteNumber,
  canSharePdf,
  initialQuote,
  recoverSavedDraft,
  canSubmitCustom,
}: {
  rates: ConstructionRate[];
  revisionId: string;
  version: number;
  quoteNumber: string;
  canSharePdf: boolean;
  initialQuote: CustomBrandQuote | null;
  recoverSavedDraft: boolean;
  canSubmitCustom: boolean;
}) {
  const areaId = useId();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [savedVersion, setSavedVersion] = useState(version);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- This effect synchronizes browser, server, or event state with the component.
    setSavedVersion((v) => Math.max(v, version));
  }, [version]);
  const [area, setArea] = useState(initialQuote?.areaSqft ?? '');
  const [chosen, setChosen] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initialQuote?.selections.map((item) => [item.category, item.id]) ??
        rates
          .filter((rate) => rate.status === 'active' && rate.isDefault)
          .map((rate) => [rate.category, rate.id]),
    ),
  );
  const [dirty, setDirty] = useState(!initialQuote);
  const [message, setMessage] = useState('');
  const [verified, setVerified] = useState<{
    rate: string;
    total: string;
  } | null>(null);
  const draft = useQuotationDraft({
    id: revisionId,
    version,
    section: 'custom-pricing',
    enabled: recoverSavedDraft,
    editable: true,
    form: { area, chosen },
    decode: (value) => customPricingDraftForm.parse(value),
    restore: (value) => {
      setArea(value.area);
      setChosen(value.chosen);
      setDirty(true);
      setVerified(null);
    },
  });
  const canEdit = draft.ready && !draft.blocked && !(draft.local && pending);
  const feedback = draft.blocked ? draft.message : message || draft.message;
  const canSave = canEdit && (!draft.local || canSubmitCustom);
  const active = rates.filter(
    (r) => r.status === 'active' && Number(r.ratePerSqft) >= 0,
  );
  const categories = [...new Set(active.map((r) => r.category))].sort();
  const selected = categories
    .map((category) =>
      active.find((r) => r.category === category && r.id === chosen[category]),
    )
    .filter((value): value is ConstructionRate => Boolean(value));
  const ids = selected.map((r) => r.id);
  const calculatedRate = selected.reduce(
    (total, r) => total + Number(r.ratePerSqft),
    0,
  );
  const estimatedTotal = Number(area) * calculatedRate;
  const valid =
    /^([1-9]\d{0,5}|0)(\.\d{1,2})?$/.test(area) &&
    Number(area) > 0 &&
    Number(area) <= 1000000;
  // Show calculations as guidance, but save always re-prices using tenant DB rows.
  const eligible =
    valid && selected.length > 0 && selected.length <= 20 && calculatedRate > 0;
  const resetPreview = () => {
    setDirty(true);
    setVerified(null);
    setMessage('');
  };

  function submit(save: boolean) {
    if (!canEdit || !eligible || pending || (save && !canSave)) return;
    setMessage('');
    start(async () => {
      try {
        if (save) {
          const phone = draft.submit();
          if (phone) {
            setDirty(true);
            setVerified(null);
            setMessage(await phone);
            return;
          }
        }
        const savedDraft = draft.persist();
        if (savedDraft) await savedDraft;
        if (!save) {
          const result = await previewConstructionPackage(revisionId, {
            ids,
            areaSqft: area,
          });
          setMessage(result.message);
          setVerified(
            result.total && result.ratePerSqft
              ? { total: result.total, rate: result.ratePerSqft }
              : null,
          );
        } else {
          const result = await saveCustomBrandQuote(revisionId, savedVersion, {
            ids,
            areaSqft: area,
          });
          setMessage(result.message);
          if (result.id) {
            setDirty(false);
            setVerified({
              rate: calculatedRate.toFixed(2),
              total: result.total ?? '',
            });
            setSavedVersion(result.version ?? savedVersion + 1);
            router.refresh();
          }
        }
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'The quotation could not be updated. Reload and try again.',
        );
      }
    });
  }
  return (
    <div className="qs-custom-price-workspace">
      <div className="qs-custom-intro">
        <div>
          <span className="qs-custom-eyebrow">CALCULATED PACKAGE</span>
          <h3>Custom Quote · Choose customer brands</h3>
        </div>
        <div className="qs-custom-area">
          <label htmlFor={areaId}>Built-up construction area (SFT)</label>
          <input
            id={areaId}
            type="number"
            className={field}
            min=".01"
            max="1000000"
            step=".01"
            value={area}
            disabled={!canEdit}
            placeholder="e.g. 3200"
            onChange={(event) => {
              setArea(event.target.value);
              resetPreview();
            }}
          />
        </div>
      </div>
      {categories.length === 0 ? (
        <p className="qs-custom-empty">
          No material prices configured for this company. Open Packages → Custom
          Quote → Manage Brand &amp; Unit Prices to add material options.
        </p>
      ) : (
        <div className="qs-custom-brand-grid">
          {categories.map((category) => {
            const options = active.filter((rate) => rate.category === category);
            const selectedRate = options.find(
              (rate) => rate.id === chosen[category],
            );
            return (
              <div className="qs-custom-brand" key={category}>
                <div className="qs-custom-brand-top">
                  <span className="qs-custom-category">{category}</span>
                  <span className="qs-custom-price">
                    {selectedRate
                      ? money(Number(selectedRate.ratePerSqft)) + '/SFT'
                      : 'Not included'}
                  </span>
                </div>
                <label>
                  <span className="sr-only">Select {category} brand</span>
                  <select
                    className={field}
                    value={chosen[category] ?? ''}
                    disabled={!canEdit}
                    onChange={(event) => {
                      setChosen((current) => ({
                        ...current,
                        [category]: event.target.value,
                      }));
                      resetPreview();
                    }}
                  >
                    <option value="">Select brand / exclude</option>
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name} —{' '}
                        {money(Number(option.unitPrice ?? option.ratePerSqft))}/
                        {option.priceUnit ?? 'sqft'}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedRate && (
                  <>
                    <p className="qs-custom-formula">
                      {money(
                        Number(
                          selectedRate.unitPrice ?? selectedRate.ratePerSqft,
                        ),
                      )}
                      /{selectedRate.priceUnit ?? 'sqft'} ×{' '}
                      {selectedRate.consumptionPerSqft ?? '1'}{' '}
                      {selectedRate.priceUnit ?? 'sqft'}/SFT =
                      <strong>
                        {' '}
                        {money(Number(selectedRate.ratePerSqft))}/SFT
                      </strong>
                    </p>
                    {selectedRate.specification && (
                      <p className="qs-custom-spec">
                        {selectedRate.specification}
                      </p>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="qs-custom-totals">
        <div>
          <p>{selected.length} material categories selected</p>
          <strong>
            {money(calculatedRate)} <small>per SFT</small>
          </strong>
          <span>× {Number(area || 0).toLocaleString('en-IN')} SFT</span>
          <h3>{eligible ? money(estimatedTotal) : 'Select area and brands'}</h3>
        </div>
        <div className="qs-custom-actions">
          <button
            type="button"
            disabled={!eligible || pending || !canEdit}
            onClick={() => submit(false)}
            className="qs-custom-verify"
          >
            {pending ? 'Calculating…' : 'Verify unit pricing'}
          </button>
          <button
            data-studio-save="quote"
            type="button"
            disabled={!eligible || pending || !canSave}
            onClick={() => submit(true)}
            className="qs-custom-save"
          >
            {pending ? 'Saving…' : 'Save quotation →'}
          </button>
        </div>
      </div>
      {draft.local && !canSubmitCustom && (
        <p role="status" className="qs-note">
          Saving this custom quote is unavailable with the current quotation
          access. Your unfinished inputs can stay on this phone.
        </p>
      )}
      {verified && (
        <p className="qs-custom-verified" role="status">
          Verified company rate: {money(Number(verified.rate))}/SFT, total{' '}
          {money(Number(verified.total))}.
        </p>
      )}
      {feedback && (
        <p className="qs-custom-message" role="status">
          {feedback}
        </p>
      )}
      <QuotationDraftControls draft={draft} />
      <section className="qs-work-card qs-work-preview-card">
        <div className="qs-work-heading">
          <div className="qs-work-heading-icon">▤</div>
          <div>
            <h3>Premium Quotation PDF</h3>
          </div>
        </div>
        <QuotationPdfControls
          revisionId={revisionId}
          version={savedVersion}
          quoteNumber={quoteNumber}
          dirty={dirty || pending}
          canShare={canSharePdf}
        />
      </section>
    </div>
  );
}

export function ConstructionSelector({
  rates,
  packages,
  initialSchedule,
  initialCustomQuote,
  revisionId,
  version,
  initialMode = 'sft',
  initialPackageId,
  initialFloorCount = null,
  quoteNumber,
  canSharePdf = false,
  recoverSavedDraft = false,
  canSubmitCustom = false,
}: {
  rates: ConstructionRate[];
  packages: ConstructionPackage[];
  initialSchedule: SftEstimateDetails | null;
  initialCustomQuote?: CustomBrandQuote | null;
  revisionId: string;
  version: number;
  initialMode?: 'sft' | 'custom';
  initialPackageId?: string;
  initialFloorCount?: number | null;
  quoteNumber?: string;
  canSharePdf?: boolean;
  recoverSavedDraft?: boolean;
  canSubmitCustom?: boolean;
}) {
  const activePackages = packages.filter((pkg) => pkg.status === 'active');
  const [selected, setSelected] = useState(() =>
    initialConstructionPackageSelection(
      activePackages,
      initialSchedule,
      Boolean(initialCustomQuote),
      initialMode,
      initialPackageId,
    ),
  );
  const choiceTouched = useRef(false);
  const [phoneDraft, setPhoneDraft] = useState<{
    ready: boolean;
    input: Record<string, unknown> | null;
    error: string;
  }>({ ready: false, input: null, error: '' });
  useEffect(() => {
    if (!recoverSavedDraft || !hasPhone()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Synchronize optional native storage availability.
      setPhoneDraft({ ready: true, input: null, error: '' });
      return;
    }
    let live = true;
    void readSavedSftDraft(revisionId, version)
      .then((input) => {
        if (!live) return;
        if (input && !choiceTouched.current && initialMode !== 'custom') {
          const packageId =
            typeof input.packageId === 'string' ? input.packageId : '';
          const active = packages.find(
            (pkg) => pkg.status === 'active' && pkg.id === packageId,
          );
          if (active) setSelected(active.id);
          else if (
            initialSchedule &&
            packageId === (initialSchedule.package?.id ?? '')
          )
            setSelected(SAVED_PACKAGE_OPTION);
          else
            throw Error(
              'This unfinished quotation uses a package that is no longer available. Review Phone saves before continuing.',
            );
        }
        setPhoneDraft({ ready: true, input, error: '' });
      })
      .catch((error) => {
        if (live)
          setPhoneDraft({
            ready: true,
            input: null,
            error:
              error instanceof Error
                ? error.message
                : 'Unable to review the unfinished quotation. Reopen Phone saves before continuing.',
          });
      });
    return () => {
      live = false;
    };
  }, [
    recoverSavedDraft,
    revisionId,
    version,
    packages,
    initialSchedule,
    initialMode,
  ]);
  const chosen = activePackages.find((pkg) => pkg.id === selected);
  const savedPackageUnavailable = Boolean(
    initialSchedule &&
    !activePackages.some((pkg) =>
      initialSchedule.package?.id
        ? pkg.id === initialSchedule.package.id
        : pkg.code === initialSchedule.package?.code,
    ),
  );
  const editingSavedPackage =
    selected === SAVED_PACKAGE_OPTION && savedPackageUnavailable;
  return (
    <div className="qs-build-workspace">
      <section className="qs-build-panel qs-build-package">
        <div className="qs-build-title">
          <span className="qs-build-number">01</span>
          <div>
            <h3>Choose package</h3>
            <p>Select your company package.</p>
          </div>
        </div>
        <div className="qs-build-package-choice">
          <label className="qs-build-package-field">
            <span className="sr-only">Construction package</span>
            <select
              aria-label="Select construction quotation package"
              value={selected}
              onChange={(event) => {
                choiceTouched.current = true;
                setSelected(event.target.value);
              }}
            >
              <option value="">Select a package</option>
              {savedPackageUnavailable && initialSchedule && (
                <option value={SAVED_PACKAGE_OPTION}>
                  {initialSchedule.package
                    ? 'Saved: ' + initialSchedule.package.name + ' (archived)'
                    : 'Saved quotation (no current package)'}
                </option>
              )}
              {activePackages.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>
                  {pkg.name}
                </option>
              ))}
              <option value="custom">Custom Quote</option>
            </select>
          </label>
          {chosen && (
            <div className="qs-build-package-rate">
              <strong>{money(Number(chosen.ratePerSqft))}</strong>
              <small>per SFT</small>
            </div>
          )}
        </div>
        {chosen && (
          <p className="qs-build-package-desc">
            {chosen.description || 'Company package specifications included.'}
          </p>
        )}
        {editingSavedPackage && (
          <p className="qs-build-package-desc" role="status">
            This quotation keeps its original saved floor measurements, rates
            and specifications. Its source package is no longer available;
            select a current package only if you want to replace those defaults.
          </p>
        )}
      </section>
      {phoneDraft.error && (
        <p role="status" className="qs-note">
          {phoneDraft.error}
        </p>
      )}
      {selected === 'custom' ? (
        <section className="qs-build-custom-wrap">
          <CustomizedQuote
            rates={rates}
            revisionId={revisionId}
            version={version}
            quoteNumber={quoteNumber || 'Quotation'}
            canSharePdf={canSharePdf}
            initialQuote={initialCustomQuote ?? null}
            recoverSavedDraft={recoverSavedDraft}
            canSubmitCustom={canSubmitCustom}
          />
        </section>
      ) : chosen || editingSavedPackage ? (
        <PremiumSftBuilder
          key={selected}
          selectedPackageId={chosen?.id ?? initialSchedule?.package?.id ?? ''}
          rates={rates}
          packages={packages}
          initialSchedule={initialSchedule}
          initialFloorCount={initialFloorCount}
          revisionId={revisionId}
          version={version}
          quoteNumber={quoteNumber || 'Quotation'}
          canSharePdf={canSharePdf}
          recoverSavedDraft={recoverSavedDraft}
          recoveredDraft={phoneDraft.input}
          recoveryReady={phoneDraft.ready}
          recoveryBlocked={Boolean(phoneDraft.error)}
        />
      ) : (
        <p className="qs-build-empty">
          Choose a package above to enter floor areas, optional works and
          material brands.
        </p>
      )}
    </div>
  );
}
