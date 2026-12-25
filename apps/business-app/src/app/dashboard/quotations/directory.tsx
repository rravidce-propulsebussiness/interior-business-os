import Link from 'next/link';
import { Fragment } from 'react';
import { QuotationRemovalButton } from './quotation-removal-button';
import { QuotationReviseButton } from './quotation-revise-button';
import { QuotationFinalButton } from './quotation-final-button';
import {
  QuotationMobileMore,
  QuotationMobileFooter,
} from './quotation-mobile-disclosures';
import './quotations-list.css';

import type {
  QuotationDirectoryData,
  QuotationDirectoryProps,
} from './quotation-directory-types';
import { currencyValue } from './quote-money';
const initials = (value: string) =>
  value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('') || 'QT';

function niceDate(value: string | null) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(parsed);
}

const statusTabs = [
  { label: 'All', status: '' },
  { label: 'Shared', status: 'shared' },
] as const;

export function QuotationDirectory({
  organization,
  filterDraft,
  props,
}: {
  filterDraft?: { query: string; choice: string };
  organization: QuotationDirectoryData['organization'];
  props: QuotationDirectoryProps;
}) {
  const {
    filter,
    viewStatus,
    cards,
    canCreate,
    canEdit,
    canRemove,
    hasMore,
    mobileCustomers,
    quotes,
    revisionEntries,
    finalEntries,
    finalEligibility,
    finalStatusAvailable,
    manualByCustomer,
    sharingAvailable,
  } = props;
  const revisions = new Map(revisionEntries);
  const finalByCustomer = new Map(finalEntries);
  type VisibleQuote = (typeof mobileCustomers)[number]['quotes'][number];
  const searchUrl = (status = viewStatus, page = 1) => {
    const query = new URLSearchParams();
    if (filter.query) query.set('q', filter.query);
    if (status) query.set('status', status);
    if (page > 1) query.set('page', String(page));
    return '/dashboard/quotations' + (query.size ? '?' + query.toString() : '');
  };
  // One main card per customer. Their older quotations are preserved in the
  // expandable history and keep their own independent preview and editing actions.
  const renderMobileQuote = (
    {
      row,
      revision,
      customerId,
      industry,
      createdAt,
      preview,
      editor,
      shared,
    }: VisibleQuote,
    history = false,
  ) => (
    <article
      className={
        'qs-quotes-mobile-quote' + (history ? ' qs-quotes-past-quote' : '')
      }
      key={row.id}
    >
      <div className="qs-quotes-mobile-top">
        <Link href={editor}>{row.quotation_number || 'Quotation'}</Link>
        {finalStatusAvailable &&
          revision?.quotation_id === finalByCustomer.get(customerId) && (
            <span className="qs-final-label">
              {manualByCustomer[customerId] === revision?.quotation_id
                ? '★ Final'
                : 'Latest'}
            </span>
          )}
        {shared ? (
          <span className="qs-quotes-state qs-state-shared">Shared</span>
        ) : row.status === 'draft' ? (
          <span className="qs-quotes-state">Saved</span>
        ) : !sharingAvailable ? (
          <span className="qs-quotes-state">Sharing unavailable</span>
        ) : null}
      </div>
      <div className="qs-quotes-mobile-meta">
        <span className="qs-quotes-service">{industry}</span>
        <strong className="qs-quotes-amount">
          {currencyValue(
            row.currency || organization.default_currency || 'INR',
            row.amount,
          )}
        </strong>
      </div>
      <div className="qs-quotes-mobile-subline">
        <span>{row.project_name || 'Project'}</span>
        <span>
          {niceDate(createdAt)} · R{row.revision_number ?? 1}
        </span>
      </div>
      {finalStatusAvailable &&
        revision &&
        finalEligibility[revision.quotation_id] === true &&
        manualByCustomer[customerId] !== revision.quotation_id && (
          <QuotationFinalButton
            quotationId={revision.quotation_id}
            number={row.quotation_number || 'Quotation'}
          />
        )}
      <div className="qs-quotes-mobile-actions">
        <Link
          className="qs-quotes-action qs-quotes-action-view"
          href={preview}
          target="_blank"
          rel="noopener noreferrer"
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
            <circle cx="12" cy="12" r="2.8" />
          </svg>
          View
        </Link>
        {row.status === 'draft' && canEdit ? (
          <Link
            className="qs-quotes-action qs-quote-edit"
            href={editor + '?step=quote'}
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m4 17-.8 3.8L7 20l12.5-12.5-3-3L4 17Zm10.7-10.7 3 3" />
            </svg>
            Edit
          </Link>
        ) : row.status === 'issued' && canCreate && revision ? (
          <QuotationReviseButton
            revisionId={row.id}
            version={revision.version}
            number={row.quotation_number || 'Quotation'}
          />
        ) : (
          <Link className="qs-quotes-action" href={editor}>
            Open
          </Link>
        )}
        <QuotationMobileMore>
          <Link href={'/dashboard/quotations/' + row.id + '/pdf'}>
            Download PDF
          </Link>
          {canRemove && row.status === 'draft' && revision && (
            <QuotationRemovalButton
              id={row.id}
              number={row.quotation_number || 'Quotation'}
              version={revision.version}
              issued={false}
            />
          )}
        </QuotationMobileMore>
      </div>
    </article>
  );

  const renderTableRow = ({
    row,
    revision,
    customerId,
    industry,
    createdAt,
    preview,
    editor,
    shared,
  }: VisibleQuote) => (
    <tr key={row.id}>
      <td className="qs-quotes-no">
        <Link href={editor}>{row.quotation_number || 'Quotation'}</Link>
        {finalStatusAvailable &&
          revision?.quotation_id === finalByCustomer.get(customerId) && (
            <span className="qs-final-label">
              {manualByCustomer[customerId] === revision?.quotation_id
                ? '★ Final'
                : 'Latest'}
            </span>
          )}
        <small>Revision {row.revision_number ?? 1}</small>
      </td>
      <td>
        <div className="qs-quotes-client">
          <span className="qs-quotes-initials">
            {initials(row.customer_name || 'Customer')}
          </span>
          <div>
            <strong>{row.customer_name || 'Customer'}</strong>
            <small>{row.project_name || 'Project'}</small>
          </div>
        </div>
      </td>
      <td>
        <span
          className={
            'qs-quotes-service ' +
            (/construction/i.test(industry)
              ? 'qs-service-construction'
              : /interior/i.test(industry)
                ? 'qs-service-interior'
                : 'qs-service-other')
          }
        >
          {industry}
        </span>
      </td>
      <td className="qs-quotes-amount">
        {currencyValue(
          row.currency || organization.default_currency || 'INR',
          row.amount,
        )}
      </td>
      <td>
        {shared ? (
          <span className="qs-quotes-state qs-state-shared">Shared</span>
        ) : row.status === 'draft' ? (
          <span className="qs-quotes-unshared">Saved</span>
        ) : !sharingAvailable ? (
          <span className="qs-quotes-unshared">Sharing unavailable</span>
        ) : (
          <span className="qs-quotes-unshared">Not shared</span>
        )}
      </td>
      <td className="qs-quotes-created">{niceDate(createdAt)}</td>
      <td>
        <div className="qs-quotes-actions">
          <Link
            href={preview}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={'Preview ' + (row.quotation_number || 'quotation')}
            title="Preview quotation"
            className="qs-quote-icon-button"
          >
            ◉
          </Link>
          {row.status === 'draft' && canEdit && (
            <Link
              className="qs-quote-edit"
              href={editor + '?step=quote'}
              aria-label={'Edit ' + (row.quotation_number || 'quotation')}
            >
              ✎ Edit
            </Link>
          )}
          {row.status === 'issued' && canCreate && revision && (
            <QuotationReviseButton
              revisionId={row.id}
              version={revision.version}
              number={row.quotation_number || 'Quotation'}
            />
          )}
          {finalStatusAvailable &&
            revision &&
            finalEligibility[revision.quotation_id] === true &&
            manualByCustomer[customerId] !== revision.quotation_id && (
              <QuotationFinalButton
                quotationId={revision.quotation_id}
                number={row.quotation_number || 'Quotation'}
              />
            )}
          <details className="qs-quotes-more">
            <summary
              aria-label={
                'More options for ' + (row.quotation_number || 'quotation')
              }
            >
              •••
            </summary>
            <div>
              {row.status !== 'draft' && (
                <Link href={editor}>Open quotation</Link>
              )}
              <Link
                href={'/dashboard/quotations/' + row.id + '/pdf?view=1'}
                target="_blank"
                rel="noopener noreferrer"
              >
                View PDF
              </Link>
              {canRemove && row.status === 'draft' && revision && (
                <QuotationRemovalButton
                  id={row.id}
                  number={row.quotation_number || 'Quotation'}
                  version={revision.version}
                  issued={false}
                />
              )}
            </div>
          </details>
        </div>
      </td>
    </tr>
  );

  return (
    <div className="qs-quotes-page">
      <span
        hidden
        data-phone-records={quotes
          .map(
            (row) =>
              row.id +
              ':' +
              (canEdit && row.status === 'draft'
                ? (revisions.get(row.id)?.version ?? 1)
                : 0),
          )
          .join(',')}
        data-phone-more={hasMore ? 'yes' : 'no'}
      />
      <div className="qs-quotes-heading">
        <div className="qs-quotes-identity">
          <span className="qs-quotes-title-icon" aria-hidden="true">
            ▤
          </span>
          <div>
            <h1>Quotations</h1>
            <p>
              Manage your created quotations, preview documents and track
              progress.
            </p>
          </div>
        </div>
        {canCreate && (
          <Link className="qs-quotes-create" href="/dashboard/quotations/new">
            <span aria-hidden="true">＋</span> Create New Quote
          </Link>
        )}
      </div>

      {(!sharingAvailable || !finalStatusAvailable) && (
        <p role="status" className="qs-quotes-lookup-warning">
          Some sharing or Final-selection details are unavailable. Your saved
          quotations remain accessible, and no Final choice has been changed.
        </p>
      )}
      <section className="qs-quotes-kpis" aria-label="Quotation overview">
        {cards.map((card) => (
          <div className="qs-quotes-kpi" key={card.label}>
            <span className={'qs-quotes-kpi-icon qs-quotes-kpi-' + card.tone}>
              {card.icon}
            </span>
            <div>
              <h2>{card.label}</h2>
              <strong>{card.value}</strong>
              <small>{card.note}</small>
            </div>
          </div>
        ))}
      </section>

      <section className="qs-quotes-list" aria-label="Saved quotations">
        <nav className="qs-quotes-tabs" aria-label="Quotation status">
          {statusTabs.map((tab) => (
            <Link
              key={tab.status}
              className={
                viewStatus === tab.status
                  ? 'qs-quotes-tab qs-quotes-tab-active'
                  : 'qs-quotes-tab'
              }
              href={searchUrl(tab.status)}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        <form
          className="qs-quotes-filters"
          method="get"
          action="/dashboard/quotations"
        >
          <label className="qs-quotes-search">
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              name="q"
              defaultValue={filterDraft?.query ?? filter.query}
              placeholder="Search client, project, quote number…"
              aria-label="Search quotations"
            />
          </label>
          <label className="qs-quotes-status-filter">
            <span className="sr-only">Quotation status</span>
            <select
              name="status"
              defaultValue={filterDraft?.choice ?? viewStatus}
            >
              <option value="">All quotations</option>
              <option value="shared">Shared</option>
            </select>
          </label>
          <button type="submit" className="qs-quotes-apply">
            Filter
          </button>
          {(filter.query || viewStatus) && (
            <Link className="qs-quotes-clear" href="/dashboard/quotations">
              Clear
            </Link>
          )}
        </form>

        {mobileCustomers.length > 0 ? (
          <>
            <div className="qs-quotes-table-wrap">
              <table className="qs-quotes-table">
                <thead>
                  <tr>
                    <th>Quote No.</th>
                    <th>Client &amp; Project</th>
                    <th>Service Type</th>
                    <th>Amount</th>
                    <th>Sharing</th>
                    <th>Created</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {mobileCustomers.map((group) => (
                    <Fragment key={group.id}>
                      {renderTableRow(group.quotes[0]!)}
                      {group.quotes.length > 1 && (
                        <tr className="qs-quotes-history-row">
                          <td colSpan={7}>
                            <details className="qs-quotes-history">
                              <summary>
                                View all quotations ({group.quotes.length}){' '}
                                <span aria-hidden="true">⌄</span>
                              </summary>
                              <div className="qs-quotes-history-table-wrap">
                                <table className="qs-quotes-table qs-quotes-history-table">
                                  <tbody>
                                    {group.quotes
                                      .slice(1)
                                      .map((quote) => renderTableRow(quote))}
                                  </tbody>
                                </table>
                              </div>
                            </details>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="qs-quotes-mobile-list">
              {mobileCustomers.map((group) => (
                <section
                  className="qs-quotes-customer-card"
                  key={group.id}
                  aria-label={group.name + ' quotations'}
                >
                  <header className="qs-quotes-customer-header">
                    <span className="qs-quotes-initials">
                      {initials(group.name)}
                    </span>
                    <div className="qs-quotes-customer-name">
                      <strong>{group.name}</strong>
                      <small>
                        {group.quotes.length} quotation
                        {group.quotes.length === 1 ? '' : 's'}
                      </small>
                    </div>
                  </header>
                  {renderMobileQuote(group.quotes[0]!)}
                  <QuotationMobileFooter
                    count={group.quotes.length}
                    pdfHref={
                      '/dashboard/quotations/' +
                      group.quotes[0]!.row.id +
                      '/pdf?view=1'
                    }
                  >
                    {group.quotes
                      .slice(1)
                      .map((quote) => renderMobileQuote(quote, true))}
                  </QuotationMobileFooter>
                </section>
              ))}
            </div>
          </>
        ) : (
          <div className="qs-quotes-empty">
            <span aria-hidden="true">▤</span>
            <h2>
              {filter.query || viewStatus
                ? 'No matching quotations'
                : 'No quotations yet'}
            </h2>
            <p>
              {filter.query || viewStatus
                ? 'Try another search or status.'
                : 'Your saved quotations will appear here after creation.'}
            </p>
            {canCreate && (
              <Link
                className="qs-quotes-create"
                href="/dashboard/quotations/new"
              >
                Create New Quote
              </Link>
            )}
          </div>
        )}

        <footer className="qs-quotes-footer">
          <span>
            {mobileCustomers.length} customer
            {mobileCustomers.length === 1 ? '' : 's'} on this page
            {' · '}Page {filter.page}
          </span>
          <div>
            {filter.page > 1 && (
              <Link
                href={searchUrl(viewStatus, filter.page - 1)}
                aria-label="Previous page"
              >
                ← Previous
              </Link>
            )}
            <span className="qs-quotes-current">{filter.page}</span>
            {hasMore && (
              <Link
                href={searchUrl(viewStatus, filter.page + 1)}
                aria-label="Next page"
              >
                Next →
              </Link>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
