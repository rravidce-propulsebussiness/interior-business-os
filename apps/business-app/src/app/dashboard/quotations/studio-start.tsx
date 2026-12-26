'use client';

import {
  phoneOffline,
  phoneRows,
  storeQuote,
  registerContactEditor,
  type ContactDraft,
  type PhoneRow,
} from '../phone-editor';
import { ConstructionSelector } from './construction-selector';
import type { ConstructionRate } from '@business-os/database/construction-rates';
import type { ConstructionPackage } from '@business-os/database/construction-packages';
import {
  useState,
  useTransition,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { createStudioQuotation } from './studio-actions';

export type { ContactDraft } from '../phone-editor';
type Industry = { key: string; name: string };
type QuoteLead = {
  id: string;
  lead_number: string;
  name: string;
  phone: string;
  email: string;
  location: string;
  project_size: string;
  service_type: string;
  industryKey: string;
  floorCount: number | null;
};
type ExistingCustomer = {
  id: string;
  name: string;
  phone: string;
  email: string;
  location: string;
};

export function QuotationStudioStart({
  pricing,
  leads,
  industries,
  defaultCurrency,
  initialLeadId = '',
  initialPackageId = '',
  initialPackageIndustry = '',
  initialCustomizedQuote = false,
  existingCustomer,
  canPrepareWithoutLead = false,
  contactDraft,
  onContactEdit,
  onContactSubmit,
  contactBlocked = false,
}: {
  pricing?: {
    rates: ConstructionRate[];
    packages: ConstructionPackage[];
  } | null;
  leads: QuoteLead[];
  industries: Industry[];
  defaultCurrency: string;
  initialLeadId?: string;
  initialPackageId?: string;
  initialPackageIndustry?: string;
  initialCustomizedQuote?: boolean;
  existingCustomer?: ExistingCustomer | null;
  canPrepareWithoutLead?: boolean;
  contactDraft?: ContactDraft;
  onContactEdit?: (draft: ContactDraft) => Promise<void>;
  onContactSubmit?: (row: PhoneRow) => Promise<void>;
  contactBlocked?: boolean;
}) {
  const router = useRouter();
  const restored =
    contactDraft &&
    (!contactDraft.leadId ||
      leads.some((lead) => lead.id === contactDraft.leadId))
      ? contactDraft
      : undefined;
  const draftKey = useRef(restored?.key ?? '');
  const [savedPhone, setSavedPhone] = useState<PhoneRow | null>(null);

  const initialLead = leads.find(
    (entry) => entry.id === (restored ? restored.leadId : initialLeadId),
  );
  const [leadId, setLeadId] = useState(initialLead?.id ?? '');
  const quoteWithoutLead =
    !existingCustomer && leads.length === 0 && canPrepareWithoutLead;
  const [industryKey, setIndustryKey] = useState(
    restored?.industryKey ??
      (quoteWithoutLead &&
      industries.some((entry) => entry.key === initialPackageIndustry)
        ? initialPackageIndustry
        : ''),
  );
  const selectedLead = leads.find((entry) => entry.id === leadId);
  // A lead supplies its saved industry. Leadless and existing-customer quotes select one explicitly.
  const industry =
    existingCustomer || quoteWithoutLead
      ? industryKey
      : selectedLead?.industryKey &&
          industries.some((entry) => entry.key === selectedLead.industryKey)
        ? selectedLead.industryKey
        : '';
  const industryName =
    industries.find((entry) => entry.key === industry)?.name ?? '';
  const [creating, start] = useTransition();
  const [contactPaused, setContactPaused] = useState(false);
  const paused = useRef(false);
  const pending =
    creating || Boolean(savedPhone) || contactPaused || contactBlocked;
  const [feedback, setFeedback] = useState('');
  const [data, setData] = useState(
    restored?.data ?? {
      clientName: existingCustomer?.name ?? initialLead?.name ?? '',
      phone: existingCustomer?.phone ?? initialLead?.phone ?? '',
      email: existingCustomer?.email ?? initialLead?.email ?? '',
      location: existingCustomer?.location ?? initialLead?.location ?? '',
      plotSize: initialLead?.project_size ?? '',
      projectType: 'Residential',
      notes: '',
    },
  );
  const edited = useRef(false);
  const writing = useRef<Promise<void>>(Promise.resolve());
  const persistContact = useRef<
    (mode?: 'normal' | 'flush' | 'submit') => Promise<void>
  >(async () => {});
  useLayoutEffect(() => {
    persistContact.current = async (mode = 'normal') => {
      if (
        !onContactEdit ||
        savedPhone ||
        contactBlocked ||
        (paused.current && mode === 'normal')
      )
        return writing.current;
      if (!edited.current && mode !== 'submit') return writing.current;
      edited.current = false;
      const save = onContactEdit({
        key: (draftKey.current ||= crypto.randomUUID()),
        leadId,
        industryKey,
        data,
      });
      writing.current = save;
      try {
        await save;
      } catch (error) {
        edited.current = true;
        setFeedback(
          error instanceof Error
            ? error.message
            : 'Draft save unconfirmed. Reopen to check the saved copy.',
        );
        throw error;
      }
    };
  }, [onContactEdit, savedPhone, contactBlocked, leadId, industryKey, data]);
  useEffect(() => {
    if (!onContactEdit) return;
    return registerContactEditor(async () => {
      if (creating)
        throw Error(
          'Wait for the current quotation save before restoring contact text.',
        );
      if (savedPhone) return () => {};
      paused.current = true;
      setContactPaused(true);
      try {
        await persistContact.current('flush');
      } catch (error) {
        paused.current = false;
        setContactPaused(false);
        throw error;
      }
      return () => {
        paused.current = false;
        setContactPaused(false);
      };
    });
  }, [onContactEdit, creating, savedPhone]);
  useEffect(() => {
    if (
      !edited.current ||
      !onContactEdit ||
      savedPhone ||
      creating ||
      contactPaused ||
      contactBlocked
    )
      return;
    const persist = () => {
      void persistContact.current().catch(() => {});
    };
    const hide = () => {
      if (document.hidden) persist();
    };
    const timer = window.setTimeout(persist, 180);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', persist);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', persist);
    };
  }, [
    data,
    leadId,
    industryKey,
    savedPhone,
    creating,
    onContactEdit,
    contactPaused,
    contactBlocked,
  ]);
  const update = (name: keyof typeof data, value: string) => {
    setData((current) => ({ ...current, [name]: value }));
    setFeedback('');
  };
  const chooseLead = (value: string) => {
    const lead = leads.find((entry) => entry.id === value);
    setLeadId(lead?.id ?? '');
    setData((current) => ({
      ...current,
      clientName: lead?.name ?? '',
      phone: lead?.phone ?? '',
      email: lead?.email ?? '',
      location: lead?.location ?? '',
      plotSize: lead?.project_size ?? '',
    }));
    setFeedback('');
  };

  useEffect(() => {
    const url = new URL(window.location.href);
    const requested = url.searchParams.get('lead');
    if (
      requested &&
      !initialLeadId &&
      !restored &&
      !url.hash &&
      phoneOffline() &&
      leads.some((l) => l.id === requested)
    )
      queueMicrotask(() => chooseLead(requested));
    if (!url.hash.startsWith('#phone-')) return;
    const key = url.hash.slice(7);
    void phoneRows()
      .then((rows) => {
        const row = rows.find(
          (item) =>
            item.key === key && item.kind === 'quote' && item.state !== 'done',
        );
        if (row) setSavedPhone(row);
      })
      .catch(() => setFeedback('Could not reopen this phone quotation.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Only apply the initial URL to a saved page once.
  }, []);
  if (
    savedPhone &&
    pricing &&
    (savedPhone.state === 'draft' || savedPhone.estimate)
  )
    return (
      <div className="qs-create-start">
        <h2>{savedPhone.label}</h2>
        <ConstructionSelector
          rates={pricing.rates}
          packages={pricing.packages}
          revisionId={savedPhone.key}
          version={1}
          initialSchedule={null}
          initialMode="sft"
          initialFloorCount={savedPhone.floors ?? null}
          initialPackageId={String(
            savedPhone.estimate?.packageId ??
              savedPhone.pricingDraft?.packageId ??
              initialPackageId,
          )}
          quoteNumber="Phone quotation"
        />
      </div>
    );
  return (
    <div className="qs-create-start">
      <form
        className="qs-create-form"
        onChangeCapture={() => {
          if (!paused.current && !contactBlocked) edited.current = true;
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (paused.current || contactBlocked) return;
          if (
            (!existingCustomer && !quoteWithoutLead && !leadId) ||
            !industry
          ) {
            setFeedback(
              existingCustomer || quoteWithoutLead
                ? 'Choose a service before continuing.'
                : 'Select a classified lead before continuing.',
            );
            return;
          }
          setFeedback('');
          start(async () => {
            const payload = {
              ...data,
              ...(existingCustomer
                ? { customerId: existingCustomer.id, industryKey: industry }
                : quoteWithoutLead
                  ? { industryKey: industry }
                  : { leadId }),
              currency: defaultCurrency,
            };
            if (phoneOffline()) {
              try {
                await persistContact.current('submit');
                const build =
                  industry === 'construction' &&
                  !initialCustomizedQuote &&
                  pricing?.packages.some((p) => p.status === 'active');
                const row: PhoneRow = {
                  key: (draftKey.current ||= crypto.randomUUID()),
                  kind: 'quote',
                  label: data.clientName,
                  input: payload,
                  state: build ? 'draft' : 'pending',
                  ...(selectedLead?.floorCount
                    ? { floors: selectedLead.floorCount }
                    : {}),
                };
                if (onContactSubmit) await onContactSubmit(row);
                else await storeQuote(row);
                setSavedPhone(row);
                if (build)
                  window.history.replaceState(null, '', '#phone-' + row.key);
                else
                  setFeedback(
                    'Quotation details saved on this phone. Finish pricing after sync.',
                  );
              } catch (error) {
                setFeedback(
                  error instanceof Error
                    ? error.message
                    : 'Could not save on this phone.',
                );
              }
              return;
            }
            const result = await createStudioQuotation(payload);
            if (!result.ok || !result.revisionId) {
              setFeedback(result.message);
              return;
            }
            // A lead supplies its saved industry; existing-customer quotes require
            // an explicit service selection before opening the editor.
            const allowedPackage =
              !initialCustomizedQuote &&
              initialPackageIndustry === industry &&
              /^[0-9a-f]{8}-[0-9a-f-]{27,36}$/i.test(initialPackageId);
            const mode =
              industry === 'construction' && !initialCustomizedQuote
                ? 'sft'
                : 'custom';
            const route = new URLSearchParams({ mode, step: 'quote' });
            if (allowedPackage) route.set('package', initialPackageId);
            if (industry === 'construction' && selectedLead?.floorCount)
              route.set('floors', String(selectedLead.floorCount));
            if (initialCustomizedQuote) route.set('package', 'custom');
            router.push(
              '/dashboard/quotations/' +
                result.revisionId +
                '/studio?' +
                route.toString(),
            );
          });
        }}
      >
        <div className="qs-clean-form-title">
          <span className="qs-clean-form-icon" aria-hidden="true">
            ♙
          </span>
          <h2>Client &amp; Quotation Details</h2>
          {(initialCustomizedQuote || initialPackageId) && (
            <p className="qs-muted">
              {initialCustomizedQuote
                ? quoteWithoutLead
                  ? 'Custom Quote · Choose a service to start'
                  : 'Custom Quote · Select a classified lead to start'
                : quoteWithoutLead
                  ? 'Package selected · Choose the service for this quote'
                  : 'Package selected · Your lead determines the quote industry'}
            </p>
          )}
        </div>

        <div className="qs-source-lead">
          {existingCustomer ? (
            <>
              <p className="qs-source-service" role="status">
                <span className="qs-source-indicator" aria-hidden="true" />{' '}
                Existing customer · {existingCustomer.name}
              </p>
              <label className="qs-clean-field qs-source-picker">
                <span className="qs-field-label">
                  Service{' '}
                  <span className="qs-field-required" aria-hidden="true">
                    *
                  </span>
                </span>
                <select
                  required
                  disabled={pending}
                  value={industryKey}
                  onChange={(event) => setIndustryKey(event.target.value)}
                >
                  <option value="">Choose a service</option>
                  {industries.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : leads.length > 0 ? (
            <label className="qs-clean-field qs-source-picker">
              <span className="qs-field-label">
                Select lead{' '}
                <span className="qs-field-required" aria-hidden="true">
                  *
                </span>
              </span>
              <select
                required
                disabled={pending}
                value={leadId}
                onChange={(event) => chooseLead(event.target.value)}
              >
                <option value="">Choose a lead</option>
                {leads.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name} · {entry.lead_number}
                  </option>
                ))}
              </select>
            </label>
          ) : quoteWithoutLead ? (
            <>
              <div className="qs-no-leads-callout" role="status">
                <strong>No CRM leads yet? Prepare a quote now.</strong>
                <Link href="/dashboard/crm/leads">Add a lead instead</Link>
              </div>
              <label className="qs-clean-field qs-source-picker">
                <span className="qs-field-label">
                  Quotation service{' '}
                  <span className="qs-field-required" aria-hidden="true">
                    *
                  </span>
                </span>
                <select
                  required
                  disabled={pending}
                  value={industryKey}
                  onChange={(event) => setIndustryKey(event.target.value)}
                >
                  <option value="">Choose a service</option>
                  {industries.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <p className="qs-source-guidance">
              No leads available.{' '}
              <Link href="/dashboard/crm/leads">Add a lead</Link> before
              creating a quote.
            </p>
          )}
          {industry === 'construction' && selectedLead?.floorCount && (
            <p className="qs-source-service" role="status">
              {selectedLead.floorCount} construction floors will be prefilled in
              the quotation editor. You can edit them for this project.
            </p>
          )}
          {initialPackageId &&
            industry &&
            initialPackageIndustry &&
            initialPackageIndustry !== industry && (
              <p className="qs-source-warning" role="status">
                The selected package belongs to {initialPackageIndustry}, but{' '}
                {quoteWithoutLead ? 'this quote uses' : 'this lead is'}{' '}
                {industryName}. The quotation will use the selected service
                instead.
              </p>
            )}
          {!existingCustomer && selectedLead && industry ? (
            <p className="qs-source-service" role="status">
              <span className="qs-source-indicator" aria-hidden="true" />{' '}
              {industryName} · Auto-detected from lead
            </p>
          ) : quoteWithoutLead && industry ? (
            <p className="qs-source-service" role="status">
              <span className="qs-source-indicator" aria-hidden="true" />{' '}
              {industryName} · Selected for this quote
            </p>
          ) : !existingCustomer && selectedLead ? (
            <p className="qs-source-warning" role="alert">
              This lead needs an industry classification.{' '}
              <Link href={'/dashboard/crm/leads/' + selectedLead.id}>
                Classify the lead
              </Link>{' '}
              to prepare its quote.
            </p>
          ) : null}
        </div>

        <div className="qs-create-field-grid">
          <label className="qs-clean-field qs-field-full">
            <span className="qs-field-label">
              Client Name{' '}
              <span className="qs-field-required" aria-hidden="true">
                *
              </span>
            </span>
            <input
              required
              maxLength={200}
              placeholder="Enter client name"
              autoComplete="name"
              readOnly={Boolean(existingCustomer)}
              disabled={pending}
              value={data.clientName}
              onChange={(event) => update('clientName', event.target.value)}
            />
          </label>
          <label className="qs-clean-field">
            <span className="qs-field-label">
              Phone Number{' '}
              <span className="qs-field-required" aria-hidden="true">
                *
              </span>
            </span>
            <input
              type="tel"
              required
              minLength={3}
              maxLength={40}
              autoComplete="tel"
              placeholder="Enter phone number"
              readOnly={Boolean(existingCustomer)}
              disabled={pending}
              value={data.phone}
              onChange={(event) => update('phone', event.target.value)}
            />
          </label>
          <label className="qs-clean-field">
            <span className="qs-field-label">Email Address</span>
            <input
              type="email"
              maxLength={254}
              autoComplete="email"
              placeholder="Enter email address"
              readOnly={Boolean(existingCustomer)}
              disabled={pending}
              value={data.email}
              onChange={(event) => update('email', event.target.value)}
            />
          </label>
          <label className="qs-clean-field qs-field-full">
            <span className="qs-field-label">Project Location</span>
            <input
              maxLength={200}
              placeholder="Enter project location"
              disabled={pending}
              value={data.location}
              onChange={(event) => update('location', event.target.value)}
            />
          </label>
          <label className="qs-clean-field">
            <span className="qs-field-label">
              Plot Area / Property Configuration
            </span>
            <input
              maxLength={200}
              placeholder={
                industry === 'interior' ? '3BHK' : 'e.g. 200 sq yards'
              }
              disabled={pending}
              value={data.plotSize}
              onChange={(event) => update('plotSize', event.target.value)}
            />
          </label>
          <label className="qs-clean-field">
            <span className="qs-field-label">Project Type</span>
            <select
              disabled={pending}
              value={data.projectType}
              onChange={(event) => update('projectType', event.target.value)}
            >
              <option>Residential</option>
              <option>Commercial</option>
              <option>Renovation</option>
              <option>Extension</option>
            </select>
          </label>
          <label className="qs-clean-field qs-field-full qs-clean-notes">
            <span className="qs-field-label">Additional Notes (optional)</span>
            <textarea
              disabled={pending}
              rows={3}
              maxLength={1000}
              placeholder="Any special requirements, site details or notes…"
              value={data.notes}
              onChange={(event) => update('notes', event.target.value)}
            />
          </label>
        </div>
        {contactBlocked && (
          <p role="alert">
            This saved contact draft needs current access. It remains on this
            phone. Use Earlier phone saves to inspect an authorized copy.
          </p>
        )}
        {contactPaused && (
          <p role="status">
            Contact editing is paused while the saved copies are reviewed.
          </p>
        )}
        {feedback && (
          <p role="alert" className="qs-clean-feedback">
            {feedback}
          </p>
        )}
        <div className="qs-clean-form-actions">
          <button
            className="qs-clean-next"
            type="submit"
            disabled={
              pending ||
              (!existingCustomer && !quoteWithoutLead && !leadId) ||
              !industry
            }
          >
            {savedPhone
              ? 'Saved on this phone'
              : creating
                ? 'Creating quotation…'
                : quoteWithoutLead
                  ? 'Prepare quotation →'
                  : 'Next →'}
          </button>
        </div>
      </form>
    </div>
  );
}
