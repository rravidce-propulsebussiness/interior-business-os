'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  DEFAULT_CONFIRMATION_TEMPLATE,
  DEFAULT_QUOTE_MESSAGE,
} from '@/lib/meta-lead-fields';
import {
  checkMetaLeadPage,
  connectMetaLeadForm,
  createMetaLeadTemplate,
  disconnectMetaAccount,
  disconnectMetaLeadForm,
  importRecentMetaLeads,
  listMetaLeadForms,
  listMetaLeadTemplates,
  saveMetaLeadFollowUp,
  type MetaFormOption,
  type MetaPageHealth,
  type MetaTemplateOption,
} from './meta-lead-actions';
import type { MetaLeadFormView, MetaLeadView } from './meta-lead-view';
import { META_LEAD_SERVICES } from '@/lib/meta-lead-service';

type Run = (
  task: () => Promise<{ ok: boolean; message: string }>,
  reload?: boolean,
) => Promise<boolean>;

const templateRequests = new Map<
  string,
  ReturnType<typeof listMetaLeadTemplates>
>();

function requestTemplates(connectionId: string) {
  const existing = templateRequests.get(connectionId);
  if (existing) return existing;
  const request = listMetaLeadTemplates(connectionId).catch((error) => {
    templateRequests.delete(connectionId);
    throw error;
  });
  templateRequests.set(connectionId, request);
  return request;
}

function LeadServiceField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label>
      <span>Lead service</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        <option value="">From form answers or ask on WhatsApp</option>
        {META_LEAD_SERVICES.map((service) => (
          <option key={service.value} value={service.value}>
            {service.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function FollowUp({
  form,
  view,
  busy,
  run,
}: {
  form: MetaLeadFormView;
  view: MetaLeadView;
  busy: boolean;
  run: Run;
}) {
  const [connectionId, setConnectionId] = useState(
    form.connectionId || view.numbers[0]?.id || '',
  );
  const [confirm, setConfirm] = useState(form.confirmEnabled);
  const [leadService, setLeadService] = useState(form.leadService);
  const [template, setTemplate] = useState(
    form.templateName ? `${form.templateName}|${form.templateLanguage}` : '',
  );
  const [quote, setQuote] = useState(form.quoteEnabled);
  const [message, setMessage] = useState(
    form.quoteMessage || DEFAULT_QUOTE_MESSAGE,
  );
  const [shareBrochuresAndAskForCall, setShareBrochuresAndAskForCall] =
    useState(form.confirmEnabled && form.brochureEnabled);
  const [constructionBrochureUrl, setConstructionBrochureUrl] = useState(
    form.constructionBrochureUrl,
  );
  const [interiorsBrochureUrl, setInteriorsBrochureUrl] = useState(
    form.interiorsBrochureUrl,
  );
  const [countryCode, setCountryCode] = useState(form.countryCode);
  const [templates, setTemplates] = useState<MetaTemplateOption[] | null>(null);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [starterStatus, setStarterStatus] = useState('');
  const [note, setNote] = useState('');
  const [uploadingBrochure, setUploadingBrochure] = useState(false);

  async function uploadBrochure(
    kind: 'construction' | 'interiors',
    file: File,
  ) {
    setUploadingBrochure(true);
    setNote('');
    try {
      const response = await fetch(`/api/whatsapp/lead-brochure?kind=${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf' },
        body: file,
      });
      const result = (await response.json()) as { message?: string };
      setNote(result.message ?? 'Could not upload the brochure.');
    } catch {
      setNote('Could not upload the brochure.');
    } finally {
      setUploadingBrochure(false);
    }
  }

  async function loadTemplates(id = connectionId) {
    if (!id) return;
    setTemplatesLoading(true);
    try {
      const result = await requestTemplates(id);
      setTemplates(result.templates);
      setStarterStatus(result.starterStatus);
      setNote(result.ok ? '' : result.message);
    } catch (error) {
      setTemplates([]);
      setStarterStatus('');
      setNote(
        error instanceof Error
          ? error.message
          : 'Could not load WhatsApp templates.',
      );
    } finally {
      setTemplatesLoading(false);
    }
  }

  useEffect(() => {
    if (!confirm || !connectionId || templates !== null) return;
    let active = true;
    void requestTemplates(connectionId)
      .then((result) => {
        if (!active) return;
        setTemplates(result.templates);
        setStarterStatus(result.starterStatus);
        setNote(result.ok ? '' : result.message);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setTemplates([]);
        setStarterStatus('');
        setNote(
          error instanceof Error
            ? error.message
            : 'Could not load WhatsApp templates.',
        );
      });
    return () => {
      active = false;
    };
  }, [confirm, connectionId, templates]);
  const chosen = templates?.find(
    (item) => `${item.name}|${item.language}` === template,
  );

  if (!view.numbers.length)
    return (
      <p className="crm-integration-caption">
        To message new leads automatically, first connect a WhatsApp number in{' '}
        <Link href="/dashboard/whatsapp">WhatsApp</Link>.
      </p>
    );
  return (
    <fieldset
      className="crm-meta-followup"
      disabled={busy || !view.canAutomate}
    >
      <legend>WhatsApp follow-up</legend>
      <LeadServiceField value={leadService} onChange={setLeadService} />
      <label className="crm-meta-check">
        <input
          type="checkbox"
          checked={confirm}
          onChange={(event) => {
            setConfirm(event.target.checked);
            if (event.target.checked && !templates) void loadTemplates();
          }}
        />
        <span>
          Message each new lead on WhatsApp and ask them to confirm their
          details
        </span>
      </label>
      {confirm && (
        <>
          <label>
            <span>Send from</span>
            <select
              value={connectionId}
              onChange={(event) => {
                setConnectionId(event.target.value);
                setTemplate('');
                void loadTemplates(event.target.value);
              }}
            >
              {view.numbers.map((number) => (
                <option key={number.id} value={number.id}>
                  {number.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Approved message template</span>
            <select
              value={template}
              onFocus={() => {
                if (!templates) void loadTemplates();
              }}
              onChange={(event) => setTemplate(event.target.value)}
            >
              <option value="">
                {templatesLoading ? 'Loading templates…' : 'Choose a template'}
              </option>
              {template && !chosen && (
                <option value={template}>{template.split('|')[0]}</option>
              )}
              {templates?.map((item) => (
                <option
                  key={`${item.name}|${item.language}`}
                  value={`${item.name}|${item.language}`}
                >
                  {item.name} ({item.language})
                </option>
              ))}
            </select>
          </label>
          {chosen && <p className="crm-meta-preview">{chosen.body}</p>}
          <p className="crm-integration-caption">
            WhatsApp only allows a first message from a Meta-approved template.
            Variables are filled in this order: {'{{1}}'} lead name, {'{{2}}'}{' '}
            the details they submitted, {'{{3}}'} your company name. The
            ready-made template includes Confirm details, Change details and
            Talk to team buttons so leads give an exact answer.
          </p>
          {templates &&
            !templates.some(
              (item) => item.name === DEFAULT_CONFIRMATION_TEMPLATE.name,
            ) &&
            (starterStatus ? (
              <p className="crm-integration-caption">
                The ready-made template is with Meta (
                {starterStatus.toLowerCase()}
                ).{' '}
                <button
                  type="button"
                  className="crm-meta-link"
                  onClick={() => void loadTemplates()}
                >
                  Check again
                </button>
              </p>
            ) : (
              <div className="crm-meta-starter">
                <p className="crm-meta-preview">
                  {DEFAULT_CONFIRMATION_TEMPLATE.body}
                </p>
                <button
                  type="button"
                  className="crm-outline"
                  onClick={async () => {
                    if (await run(() => createMetaLeadTemplate(connectionId)))
                      await loadTemplates();
                  }}
                >
                  Use this ready-made template (send to Meta for approval)
                </button>
              </div>
            ))}
          <label className="crm-meta-check">
            <input
              type="checkbox"
              checked={quote}
              onChange={(event) => setQuote(event.target.checked)}
            />
            <span>After confirmation, share the quotation message and PDF</span>
          </label>
          {quote && (
            <label>
              <span>Quotation message</span>
              <textarea
                rows={7}
                maxLength={1500}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
              <small>
                {'{{name}}'} = lead name, {'{{company}}'} = your company,{' '}
                {'{{packages}}'} = your active packages with rate per sq ft (and
                an estimate when the form asked for the area). Manage packages
                in <Link href="/dashboard/quotations/packages">Packages</Link>.
              </small>
            </label>
          )}
          {quote && (
            <>
              <label className="crm-meta-check">
                <input
                  type="checkbox"
                  checked={shareBrochuresAndAskForCall}
                  onChange={(event) =>
                    setShareBrochuresAndAskForCall(event.target.checked)
                  }
                />
                <span>
                  Share brochures and ask when to call with the quotation
                </span>
              </label>
              {shareBrochuresAndAskForCall && (
                <>
                  {(['construction', 'interiors'] as const).map((kind) => (
                    <label key={kind}>
                      <span>
                        {kind === 'construction'
                          ? 'Upload construction brochure PDF'
                          : 'Upload interiors brochure PDF'}
                      </span>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        disabled={uploadingBrochure}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          if (file) void uploadBrochure(kind, file);
                          event.currentTarget.value = '';
                        }}
                      />
                    </label>
                  ))}
                  <label>
                    <span>Construction PDF URL (optional)</span>
                    <input
                      type="url"
                      value={constructionBrochureUrl}
                      onChange={(event) =>
                        setConstructionBrochureUrl(event.target.value)
                      }
                    />
                  </label>
                  <label>
                    <span>Interiors PDF URL (optional)</span>
                    <input
                      type="url"
                      value={interiorsBrochureUrl}
                      onChange={(event) =>
                        setInteriorsBrochureUrl(event.target.value)
                      }
                    />
                  </label>
                  <p className="crm-integration-caption">
                    Add public HTTPS brochure links. Call preferences appear in
                    the WhatsApp chat.
                  </p>
                </>
              )}
            </>
          )}
          <label className="crm-meta-code">
            <span>Country code for numbers entered without one</span>
            <input
              value={countryCode}
              inputMode="numeric"
              maxLength={4}
              onChange={(event) =>
                setCountryCode(event.target.value.replace(/\D/g, ''))
              }
            />
          </label>
        </>
      )}
      {note && (
        <p className="crm-integration-caption" role="status">
          {note}
        </p>
      )}
      {view.canAutomate ? (
        <button
          type="button"
          className="crm-primary"
          disabled={confirm && !template}
          onClick={() => {
            const [templateName = '', templateLanguage = ''] =
              template.split('|');
            void run(
              () =>
                saveMetaLeadFollowUp({
                  id: form.id,
                  connectionId,
                  confirmEnabled: confirm,
                  templateName,
                  templateLanguage,
                  quoteEnabled: confirm && quote,
                  leadService,
                  quoteMessage: message,
                  shareBrochuresAndAskForCall,
                  constructionBrochureUrl,
                  interiorsBrochureUrl,
                  countryCode: countryCode || '91',
                }),
              true,
            );
          }}
        >
          Save follow-up
        </button>
      ) : (
        <p className="crm-integration-caption">
          Ask someone who manages WhatsApp automations to change this.
        </p>
      )}
    </fieldset>
  );
}

export function MetaLeadPanel({
  view,
  onClose,
}: {
  view: MetaLeadView;
  /** Optional: a Server Component page cannot pass a function here. */
  onClose?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(view.notice);
  const [pageId, setPageId] = useState(view.pages[0]?.id ?? '');
  const [forms, setForms] = useState<MetaFormOption[] | null>(null);
  const [formId, setFormId] = useState('');
  const [newLeadService, setNewLeadService] = useState('');
  const [pageHealth, setPageHealth] = useState<MetaPageHealth | null>(null);
  const [expandedFollowUp, setExpandedFollowUp] = useState<string | null>(null);

  const run: Run = async (task, reload = false) => {
    if (busy) return false;
    setBusy(true);
    try {
      const result = await task();
      setFeedback(result.message);
      if (result.ok && reload) {
        router.replace('/dashboard/meta-leads');
        router.refresh();
      }
      return result.ok;
    } catch {
      setFeedback('Could not complete the request. Please retry.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="crm-integrations-panel crm-meta-panel"
      aria-label="Facebook and Instagram lead forms"
    >
      <div className="crm-integrations-top">
        <div>
          <h2>Connected lead forms</h2>
          <p>
            New submissions are added to this company&apos;s CRM. Configure an
            optional WhatsApp confirmation and quotation for each form.
          </p>
        </div>
        {onClose && (
          <button type="button" className="crm-outline" onClick={onClose}>
            Close
          </button>
        )}
      </div>
      {feedback && (
        <p className="crm-integration-message" role="status">
          {feedback}
        </p>
      )}
      {!view.configured ? (
        <div className="crm-integrations-details">
          <p role="alert" className="crm-integration-message">
            Meta Lead Ads is not set up on the Business OS server yet.
          </p>
          {view.missing.length > 0 && (
            <p className="crm-integration-caption">
              Missing server settings: {view.missing.join(', ')}. See
              docs/META-LEAD-ADS.md.
            </p>
          )}
          {view.canManage && view.missing.length === 0 && (
            <p className="crm-integration-caption">
              The database update for Meta lead forms has not been applied.
            </p>
          )}
        </div>
      ) : !view.canManage ? (
        <p className="crm-integration-message">
          Ask your company owner or CRM manager to connect Facebook lead forms.
        </p>
      ) : (
        <div className="crm-integrations-details">
          {view.forms.map((form) => (
            <article key={form.id} className="crm-meta-form">
              <header>
                <div>
                  <h3>{form.formName || 'Lead form'}</h3>
                  <p>
                    {form.pageName} · {form.created} added to CRM
                    {form.duplicate ? ` · ${form.duplicate} repeat` : ''}
                    {form.failed ? ` · ${form.failed} not added` : ''}
                    {form.lastLeadAt
                      ? ` · last lead ${new Date(form.lastLeadAt).toLocaleString('en-IN')}`
                      : ' · waiting for the first lead'}
                  </p>
                  {form.lastError && (
                    <p className="crm-meta-error">
                      Last problem: {form.lastError}
                    </p>
                  )}
                </div>
                <div className="crm-integrations-actions">
                  <button
                    type="button"
                    className="crm-outline"
                    disabled={busy}
                    onClick={() =>
                      void run(() => importRecentMetaLeads(form.id))
                    }
                  >
                    Import last 30 days
                  </button>
                  {view.canAutomate &&
                    (form.confirmEnabled || form.brochureEnabled) && (
                      <button
                        type="button"
                        className="crm-outline"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              'Import leads from the last 30 days and message newly added contacts on WhatsApp?',
                            )
                          ) {
                            void run(
                              () => importRecentMetaLeads(form.id, true),
                              true,
                            );
                          }
                        }}
                      >
                        Import and send follow-up
                      </button>
                    )}
                  <button
                    type="button"
                    className="crm-outline"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm('Stop receiving leads from this form?')
                      )
                        void run(() => disconnectMetaLeadForm(form.id), true);
                    }}
                  >
                    Disconnect
                  </button>
                </div>
              </header>
              <button
                type="button"
                className="crm-meta-followup-toggle"
                aria-expanded={expandedFollowUp === form.id}
                aria-controls={`meta-followup-${form.id}`}
                onClick={() =>
                  setExpandedFollowUp((current) =>
                    current === form.id ? null : form.id,
                  )
                }
              >
                <span>WhatsApp follow-up</span>
                <span className="crm-meta-followup-state">
                  {form.confirmEnabled ? 'Enabled' : 'Not configured'}
                </span>
                <span aria-hidden="true" className="crm-meta-followup-chevron">
                  {expandedFollowUp === form.id ? '−' : '+'}
                </span>
              </button>
              {expandedFollowUp === form.id && (
                <div id={`meta-followup-${form.id}`}>
                  <FollowUp form={form} view={view} busy={busy} run={run} />
                </div>
              )}
            </article>
          ))}

          {view.pages.length === 0 ? (
            <>
              <p>
                <strong>Step 1.</strong> Log in with the Facebook account that
                manages your business Page and share the Pages that run lead
                ads.
              </p>
              {/* Full-document navigation: the OAuth start route redirects to
                  Facebook, which client-side <Link> routing would break. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a className="crm-primary" href="/api/meta-leads/oauth/start">
                Connect Facebook
              </a>
            </>
          ) : (
            <div className="crm-meta-add">
              <h3>Connect a lead form</h3>
              <div className="crm-meta-row">
                <label>
                  <span>Facebook Page</span>
                  <select
                    value={pageId}
                    disabled={busy}
                    onChange={(event) => {
                      setPageId(event.target.value);
                      setForms(null);
                      setFormId('');
                      setPageHealth(null);
                    }}
                  >
                    {view.pages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="crm-outline"
                  disabled={busy || !pageId}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const result = await checkMetaLeadPage(pageId);
                      setPageHealth(result.health);
                      setFeedback(result.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Check connection
                </button>
                <button
                  type="button"
                  className="crm-outline"
                  disabled={busy || !pageId}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const result = await listMetaLeadForms(pageId);
                      setForms(result.ok ? result.forms : null);
                      setFormId(result.forms[0]?.formId ?? '');
                      setFeedback(
                        result.ok
                          ? result.forms.length
                            ? ''
                            : 'No unconnected lead forms on this Page. Create a lead form in Meta Ads Manager first.'
                          : result.message,
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy ? 'Loading…' : 'Show lead forms'}
                </button>
              </div>
              {pageHealth && (
                <div className="crm-meta-health" role="status">
                  <strong>{pageHealth.pageName}</strong>
                  <span>Page access: Ready</span>
                  <span>Lead forms visible: {pageHealth.forms}</span>
                  <span>
                    Lead webhook:{' '}
                    {pageHealth.webhookSubscribed
                      ? 'Subscribed'
                      : 'Connect a form to subscribe'}
                  </span>
                </div>
              )}
              {forms && forms.length > 0 && (
                <div className="crm-meta-row">
                  <label>
                    <span>Lead form</span>
                    <select
                      value={formId}
                      disabled={busy}
                      onChange={(event) => {
                        setFormId(event.target.value);
                        setNewLeadService('');
                      }}
                    >
                      {forms.map((form) => (
                        <option key={form.formId} value={form.formId}>
                          {form.name} ({form.leadsCount} leads
                          {form.status && form.status !== 'ACTIVE'
                            ? `, ${form.status.toLowerCase()}`
                            : ''}
                          )
                        </option>
                      ))}
                    </select>
                  </label>
                  <LeadServiceField
                    value={newLeadService}
                    onChange={setNewLeadService}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="crm-primary"
                    disabled={busy || !formId}
                    onClick={() =>
                      void run(
                        () =>
                          connectMetaLeadForm(pageId, formId, newLeadService),
                        true,
                      )
                    }
                  >
                    Connect this form
                  </button>
                </div>
              )}
              <div className="crm-integrations-actions">
                {/* Full-document navigation to the OAuth start redirect. */}
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                <a className="crm-outline" href="/api/meta-leads/oauth/start">
                  Reconnect / add Pages
                </a>
                <button
                  type="button"
                  className="crm-outline"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        'Disconnect Facebook and stop all lead forms? Existing CRM leads are kept.',
                      )
                    )
                      void run(disconnectMetaAccount, true);
                  }}
                >
                  Disconnect Facebook
                </button>
              </div>
            </div>
          )}
          <p className="crm-integration-caption">
            Your lead form&apos;s privacy text should tell people you may
            contact them on WhatsApp. Anyone who replies STOP is never messaged
            again.
          </p>
          <details className="crm-meta-review">
            <summary>Meta setup and App Review checklist</summary>
            <ol>
              <li>Connect Facebook and select only Pages you manage.</li>
              <li>
                Choose a Page, show its lead forms, then connect one form.
              </li>
              <li>
                In Meta Webhooks, subscribe the Page object to the leadgen field
                using this callback URL:
                <code>{view.webhookUrl}</code>
              </li>
              <li>
                Use Check connection to prove Page access, form access and the
                webhook subscription before recording the App Review video.
              </li>
            </ol>
            <p>
              Permissions used here: pages_show_list, pages_read_engagement,
              pages_manage_ads, pages_manage_metadata and leads_retrieval.
            </p>
          </details>
        </div>
      )}
    </section>
  );
}
