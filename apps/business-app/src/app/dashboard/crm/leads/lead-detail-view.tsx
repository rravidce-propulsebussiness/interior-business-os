import Link from 'next/link';
import { MasterForm } from '../../commercial/master-form';
import { saveCrm } from '../actions';
import { Pagination } from '../pagination';
import { LeadHistoryTimeline } from './lead-history-timeline';
import { LeadUpdateComposer } from './lead-update-composer';
import { LeadActivityScheduler } from './lead-activity-scheduler';
import {
  LeadStageSelect,
  LeadAssigneeSelect,
  LeadFollowUpSetter,
} from './lead-inline-controls';
import { LeadQuotePreview } from './lead-quote-preview';
import { LeadCategoryEditor } from './[id]/lead-category-editor';
import { leadCategoryLabel, leadRequirementLabel } from './lead-category';
import type { LeadDetailProps } from './lead-detail-types';
import '../../owner-dashboard.css';
import './leads.css';
import './[id]/lead-history.css';
import './lead-category.css';
import './leads-activity.css';

/** One lead screen shared by the server route and the authorized phone runtime. */
export function LeadDetailView({
  lead: l,
  permissions,
  state,
  stages,
  team,
  reasons,
  category,
  serviceOptions,
  quotes,
  editing,
  fields,
  history,
  historyTotal,
  historyPage,
  historyParams,
  timezone,
  phoneCategoryState,
}: LeadDetailProps) {
  if (!permissions.view) return null;
  const id = l.id;
  const {
    manage: canManage,
    followUp: canFollowUp,
    visit: canVisit,
    note: canNote,
    quote: canQuote,
  } = permissions;
  const latest = history.find((entry) => !entry.system);
  const call = 'tel:' + (l.phone_normalized || l.phone);
  const wa = (l.phone_normalized || l.phone).replace(/[^0-9]/g, '');
  return (
    <main
      id="main-content"
      className="crm-lead-detail-root crm-lead-history-page"
      data-phone-lead={
        canManage && l.lifecycle !== 'archived'
          ? encodeURIComponent(
              JSON.stringify({
                id,
                version: l.version,
                fields: {
                  name: l.name,
                  phone: l.phone,
                  location: l.location ?? '',
                  notes: l.notes ?? '',
                },
              }),
            )
          : undefined
      }
    >
      <div className="crm-history-topline">
        <Link href="/dashboard/crm/leads">← Back to Leads</Link>
        <span>{l.lead_number}</span>
      </div>
      <section className="crm-history-profile">
        <div className="crm-history-profile-top">
          <span className="crm-history-avatar">
            {l.name.charAt(0).toUpperCase()}
          </span>
          <div className="crm-history-person">
            <h1>{l.name}</h1>
            <p>
              {l.lead_number} · {l.location || 'Location not set'}
            </p>
            <div className="crm-history-badges">
              <span>{leadCategoryLabel(category)}</span>
              <span>{l.lifecycle.replaceAll('_', ' ')}</span>
              <span>{leadRequirementLabel(l) || 'Requirements pending'}</span>
            </div>
          </div>
          <div className="crm-history-contact-actions">
            <a className="primary" href={call}>
              Call
            </a>
            {wa && (
              <a
                href={'https://wa.me/' + wa}
                target="_blank"
                rel="noopener noreferrer"
              >
                WhatsApp
              </a>
            )}
          </div>
        </div>
        <div className="crm-history-contact-summary">
          <span>
            <strong>Phone</strong>
            <a href={call}>{l.phone}</a>
          </span>
          {l.email && (
            <span>
              <strong>Email</strong>
              <a href={'mailto:' + l.email}>{l.email}</a>
            </span>
          )}
          <span>
            <strong>Service</strong>
            {leadCategoryLabel(category)}
          </span>
          <span>
            <strong>Project</strong>
            {leadRequirementLabel(l) || 'Not specified'}
          </span>
        </div>
        <div className="crm-history-inline-grid">
          <div>
            <strong>Stage</strong>
            <LeadStageSelect
              lead={state}
              stages={stages}
              lostReasons={reasons}
              canManage={canManage}
              canWin={permissions.win}
              canConvert={permissions.convert}
              canViewProject={permissions.viewProject}
            />
          </div>
          <div>
            <strong>Assigned to</strong>
            <LeadAssigneeSelect
              lead={state}
              assignees={team}
              canAssign={permissions.assign}
            />
          </div>
          <div>
            <strong>Next follow-up</strong>
            <LeadFollowUpSetter lead={state} canFollowUp={canFollowUp} />
          </div>
        </div>
        <div className="crm-history-last-update">
          <span>Latest update</span>
          <strong>{latest?.title || 'No conversation logged yet'}</strong>
          <p>
            {latest?.body ||
              'Record a call or message below. It will appear here and on All Leads.'}
          </p>
        </div>
      </section>

      <div className="crm-history-main-grid">
        <div className="crm-history-main-left">
          <LeadActivityScheduler
            leadId={id}
            leadName={l.name}
            assignedTo={l.assigned_to || ''}
            assignees={team}
            defaultLocation={l.location || ''}
            canFollowUp={canFollowUp && l.lifecycle === 'open'}
            canVisit={canVisit && l.lifecycle === 'open'}
          />
          {canNote && l.lifecycle !== 'archived' && (
            <LeadUpdateComposer
              leadId={id}
              leadName={l.name}
              canFollowUp={canFollowUp}
              inline
            />
          )}
          <section id="lead-quotations" className="crm-history-quotes">
            <div className="crm-history-quotes-head">
              <h2>Quotations</h2>
              {canQuote && l.lifecycle !== 'archived' && (
                <Link href={'/dashboard/quotations/new?lead=' + id}>
                  + Prepare quotation
                </Link>
              )}
            </div>
            {quotes.length ? (
              <div className="crm-history-quote-grid">
                {quotes.map((q) => (
                  <LeadQuotePreview
                    key={q.revisionId}
                    revisionId={q.revisionId}
                    number={q.number}
                    status={q.status}
                    amount={q.amount}
                    shared={q.shared}
                  />
                ))}
              </div>
            ) : (
              <p className="crm-history-empty">
                No active quotation linked to this lead.
              </p>
            )}
          </section>
          {canManage && l.lifecycle !== 'archived' && (
            <details className="crm-history-edit">
              <summary>Edit customer details</summary>
              <MasterForm
                title="Save customer details"
                submitAction={saveCrm.bind(null, 'leads')}
                offlineKind={{ kind: 'leads', id, version: l.version }}
                initial={editing}
                fields={fields}
              />
              {serviceOptions.length > 1 && (
                <LeadCategoryEditor
                  key={id + ':' + l.version}
                  leadId={id}
                  version={l.version}
                  currentCategory={category}
                  categories={serviceOptions}
                  phoneState={phoneCategoryState}
                />
              )}
            </details>
          )}
        </div>
        <div className="crm-history-main-right">
          <LeadHistoryTimeline items={history} timezone={timezone} />
          {historyTotal > 25 && (
            <Pagination
              path={'/dashboard/crm/leads/' + id}
              params={historyParams}
              page={historyPage}
              total={historyTotal}
            />
          )}
        </div>
      </div>
    </main>
  );
}
