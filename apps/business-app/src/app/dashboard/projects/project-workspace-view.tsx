import { usesPhoneDraft } from '../phone-draft-mode';
import { ProjectProcurementProvider } from './project-procurement-context';
import type { ProjectProcurementProviderProps } from './project-procurement-model';
import {
  Status,
  Title,
  Blank,
  DataTable,
  FieldDate,
  Execution as SiteExecution,
  Checks,
} from './site-panels';
import Link from 'next/link';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { OwnerIcon, type OwnerIconName } from '../owner-shell';
import { OwnerMobileNav, type MobileNavItem } from '../owner-mobile-nav';
import {
  MaterialOrderingAccess,
  MaterialDeliveryActions,
  MaterialOrderAmountForm,
} from './project-material-delivery';
import { forecastWork } from './project-work-forecast';
import { ProjectQuotationLinker } from './project-quotation-linker';
import { ProjectFlow } from './project-flow-view';
import { flowRole } from './project-flow';
import { ProjectRemovalControl } from './project-removal-control';
import { ProjectAgreementUpload } from './project-agreement-upload';
import { ProjectMaterialMarketplaceEntry } from './project-material-marketplace-entry';
import { displayProjectCode, displayReference } from './project-display';
import { projectTimelineStages } from './project-visible-stages';
import { ProjectScheduleDraftProvider } from './project-schedule-draft-context';
import { ProjectStageLifecycleProvider } from './project-stage-lifecycle-context';
import { ProjectMarketplaceRequestProvider } from './project-marketplace-request-context';
import { ProjectWorkspaceAccessNotice } from './project-workspace-access-notice';
import { ProjectStageQcProvider } from './project-stage-qc-context';
import { ProjectMaterialTransitionProvider } from './project-material-transition-context';
import { ProjectMaterialTransitionEntry } from './project-material-transition-entry';
import type {
  ProjectMaterialTransitionAccess,
  ProjectMaterialTransitionSource,
  ProjectMaterialTransitionPolicy,
} from './project-material-transition-types';
import { ProjectStageFieldProvider } from './project-stage-field-context';
import type {
  ProjectStageFieldAccess,
  ProjectStageFieldSource,
  ProjectStageFieldPhoto,
} from './project-stage-field-types';
import { ProjectDailyReportProvider } from './project-daily-report-context';
import type {
  ProjectDailyReportAccess,
  ProjectDailyReportPolicy,
  ProjectDailyReportTarget,
} from './project-daily-report-types';
import type {
  ProjectStageQcAccess,
  ProjectStageQcPhoto,
  ProjectStageQcSource,
} from './project-stage-qc-types';
import type {
  ProjectMarketplaceRequestAccess,
  ProjectMarketplaceRequestOffer,
  ProjectMarketplaceRequestSource,
} from './project-marketplace-request-types';
import type {
  ProjectStageLifecycleAccess,
  ProjectStageLifecycleSource,
} from './project-stage-lifecycle-types';
import type {
  ProjectScheduleAccess,
  ProjectScheduleSource,
} from './project-schedule-types';
import type { ProjectGateAccess } from './project-gate-types';
import { MasterForm } from '../commercial/master-form';
import { formatMoney, pretty, shortDate, stringValue } from './project-format';
import type { WorkspaceData, SiteRow } from './project-v2-data';
import {
  MaterialRequestForm,
  MaterialUpdateForm,
  DirectSupplierCashPaymentForm,
  GateForm,
  AssignRole,
  RemoveProjectRole,
  ProjectContractActivation,
} from './project-v2-forms';
import '../owner-dashboard.css';
import { ProjectMaterialBudgetPanel } from './project-material-budget-panel';
import './project-v2.css';
import './project-daily-command.css';
import './project-stage-review-actions.css';
import './project-rcc-substage-groups.css';

/** Milestones is the single project workflow. Older timeline and overview
 * addresses remain valid aliases, not separate project sections. */
export const projectPages = [
  {
    slug: 'milestones',
    title: 'Milestones',
    icon: 'calendar' as OwnerIconName,
    tab: true,
  },
  {
    slug: 'timeline',
    title: 'Milestones',
    icon: 'check' as OwnerIconName,
    tab: false,
  },
  {
    slug: 'procurement',
    title: 'Materials',
    icon: 'purchases' as OwnerIconName,
    tab: true,
  },
  {
    slug: 'designs',
    title: 'Designs',
    icon: 'quotations' as OwnerIconName,
    tab: true,
  },
  {
    slug: 'documents',
    title: 'Agreement',
    icon: 'quotations' as OwnerIconName,
    tab: true,
  },
  {
    slug: 'payments',
    title: 'Payments & Expenses',
    icon: 'billing' as OwnerIconName,
    tab: true,
  },
  { slug: 'labour', title: 'Labour', icon: 'team' as OwnerIconName, tab: true },
  {
    slug: 'execution',
    title: 'Site reports',
    icon: 'reports' as OwnerIconName,
    tab: true,
  },
  { slug: 'team', title: 'Team', icon: 'team' as OwnerIconName, tab: true },
  {
    slug: 'overview',
    title: 'Milestones',
    icon: 'calendar' as OwnerIconName,
    tab: false,
  },
  {
    slug: 'checks',
    title: 'Checks',
    icon: 'check' as OwnerIconName,
    tab: false,
  },
] as const;
export type ProjectPageSlug = (typeof projectPages)[number]['slug'];
const cur = (id: string, view: string) =>
  '/dashboard/projects/' +
  id +
  (['overview', 'timeline', 'milestones'].includes(view) ? '' : '/' + view);
function NextLink({ href, label }: { href: string; label: string }) {
  return (
    <Link className="pv2-action-link" href={href}>
      {label} <OwnerIcon name="arrow" size={14} />
    </Link>
  );
}
function PhotoStrip({
  projectId,
  rows,
}: {
  projectId: string;
  rows: SiteRow[];
}) {
  const media = rows
    .filter((row) => stringValue(row.mime).startsWith('image/'))
    .slice(0, 4);
  if (!media.length) return null;
  return (
    <div className="pv2-photo-strip">
      {media.map((m) => (
        <a
          key={m.id}
          href={'/dashboard/projects/' + projectId + '/site/media/' + m.id}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={stringValue(m.caption) || 'View photo'}
        >
          <Image
            unoptimized
            src={'/dashboard/projects/' + projectId + '/site/media/' + m.id}
            width={152}
            height={92}
            alt={stringValue(m.caption) || 'Project site photo'}
          />
        </a>
      ))}
    </div>
  );
}
function LinkTabs({
  data,
  active,
}: {
  data: WorkspaceData;
  active: ProjectPageSlug;
}) {
  const id = data.project.id;
  // Watchmen work only on their curing and security screen.
  if (viewerRole(data) === 'watchman') return null;
  const current =
    active === 'overview' || active === 'timeline' || active === 'checks'
      ? 'milestones'
      : active;
  const tabs = projectPages.filter(
    (item) =>
      item.tab && (item.slug !== 'payments' || data.permissions.payments),
  );
  return (
    <nav
      className="pv2-project-tabs pv2-premium-tabs pv2-flow-tabs"
      aria-label="Project sections"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.slug}
          href={cur(id, tab.slug)}
          aria-current={current === tab.slug ? 'page' : undefined}
          className={
            (current === tab.slug ? 'selected ' : '') +
            (tab.slug === 'milestones' ? 'pv2-tab-main' : '')
          }
        >
          <OwnerIcon name={tab.icon} size={16} />
          {tab.title}
        </Link>
      ))}
    </nav>
  );
}
function ProjectHeader({
  data,
  active,
  clientAccess,
  clientAccessAvailable,
}: {
  data: WorkspaceData;
  active: ProjectPageSlug;
  clientAccess?: ReactNode;
  clientAccessAvailable: boolean;
}) {
  const p = data.project;
  // The header reflects the exact physical work/checklist in the project, not
  // an unrelated task counter or a paid milestone. No stage/QC is auto-passed.
  const realWork = forecastWork(
    // Agreement and plan sub-stages complete through their own workflows,
    // not recorded work items, so they are not counted here.
    projectTimelineStages(data.stages).filter(
      (stage) =>
        !['PRECONSTRUCTION', 'DESIGN'].includes(
          stage.template_code.split('/')[0] ?? '',
        ),
    ),
    [],
    data.stageProgress.work,
    '',
  );
  const usesWork =
    realWork.total > 0 &&
    (data.site?.stage === 'execution' || realWork.completed > 0);
  const displayedProgress = usesWork ? realWork.progressPct : p.progress;
  return (
    <div className="pv2-project-header">
      <div className="pv2-project-identity">
        <div className="pv2-project-thumb">
          {data.site?.media.find((row) =>
            stringValue(row.mime).startsWith('image/'),
          ) ? (
            <Image
              unoptimized
              width={95}
              height={65}
              alt="Project site"
              src={
                '/dashboard/projects/' +
                p.id +
                '/site/media/' +
                data.site.media.find((row) =>
                  stringValue(row.mime).startsWith('image/'),
                )!.id
              }
            />
          ) : (
            <OwnerIcon name="projects" size={27} />
          )}
        </div>
        <div>
          <h1>{p.name}</h1>
          <div className="pv2-project-meta">
            <span>
              <OwnerIcon name="quotations" size={13} />
              {displayProjectCode(p.code) || 'Project'}
            </span>
            <span>
              <OwnerIcon name="projects" size={13} />
              {p.industry}
            </span>
            <span>
              <OwnerIcon name="globe" size={13} />
              {p.address}
            </span>
          </div>
        </div>
        <Status
          value={
            p.status === 'active' && data.site?.stage === 'handover'
              ? 'handed_over'
              : p.status
          }
        />
      </div>
      {displayedProgress !== null && (
        <div className="pv2-header-progress">
          <span>
            {usesWork ? 'Recorded physical work' : 'Operations task progress'}{' '}
            <strong>{displayedProgress}%</strong>
          </span>
          <div className="pv2-bar">
            <span style={{ width: displayedProgress + '%' }} />
          </div>
          {usesWork && realWork.forecastFinish && (
            <small>
              Indicative finish at current recorded pace ·{' '}
              {shortDate(realWork.forecastFinish)}
            </small>
          )}
        </div>
      )}
      <div className="pv2-project-header-actions">
        {data.permissions.manage && data.projectRaw && (
          <ProjectRemovalControl
            projectId={p.id}
            version={Number(data.projectRaw.version) || 1}
          />
        )}
        {data.permissions.manage && data.projectRaw && (
          <details className="pv2-header-drawer">
            <summary className="pv2-button pv2-outline">✎ Edit project</summary>
            <div className="pv2-header-drawer-body">
              <MasterForm
                entity="projects"
                title="Save project"
                initial={data.projectRaw}
                fields={[
                  { key: 'name', label: 'Project name', required: true },
                  { key: 'site_address.line1', label: 'Site address' },
                  { key: 'site_address.city', label: 'City' },
                  { key: 'site_address.region', label: 'State' },
                  {
                    key: 'notes',
                    label: 'Internal notes',
                    type: 'textarea' as const,
                  },
                ]}
              />
            </div>
          </details>
        )}
        {p.customerId && clientAccessAvailable && clientAccess && (
          <details className="pv2-header-drawer">
            <summary className="pv2-button pv2-outline">
              Share with client
            </summary>
            <div className="pv2-header-drawer-body">{clientAccess}</div>
          </details>
        )}
      </div>
      <LinkTabs data={data} active={active} />
    </div>
  );
}
function MaterialSupplierCashSettlement({
  d,
  material,
}: {
  d: WorkspaceData;
  material: SiteRow;
}) {
  const m = material;
  const status = stringValue(m.status);
  return (
    <>
      {stringValue(m.homeowner_paid_amount) && (
        <p className="pv2-hint pv2-material-homeowner-paid">
          Homeowner paid supplier directly · cash ·{' '}
          {formatMoney(Number(m.homeowner_paid_amount))}
          {stringValue(m.homeowner_paid_to)
            ? ' · ' + stringValue(m.homeowner_paid_to)
            : ''}
          {stringValue(m.homeowner_paid_date)
            ? ' · ' + shortDate(m.homeowner_paid_date)
            : ''}
        </p>
      )}
      {(usesPhoneDraft() ||
        (['ordered', 'received'].includes(status) &&
          !stringValue(m.homeowner_paid_amount) &&
          d.materialAccess.canOrder)) && (
        <DirectSupplierCashPaymentForm id={d.project.id} materialId={m.id} />
      )}
    </>
  );
}
const viewerRole = (d: WorkspaceData) =>
  flowRole({
    canManage: d.site?.canManage === true,
    siteRole: d.site?.role ?? '',
    qcReviewer: d.stageQc.canReview && !d.site?.canManage,
  });
/** The primary project screen: one role-first flow on top of the same records.
 * Stage-level planning, agreement steps and records stay one tap below. */
function Milestones({ d }: { d: WorkspaceData }) {
  return <ProjectFlow d={d} milestoneMode />;
}
function Documents({ d }: { d: WorkspaceData }) {
  const canSeeCommercial = d.permissions.quotation || d.permissions.finance;
  const photos = d.site?.media ?? [],
    agreement = photos.filter((r) => stringValue(r.category) === 'agreement');
  const signedRecorded =
    d.agreement?.clearanceType === 'signed_copy_recorded' &&
    d.agreement.currentScope !== false;
  const ownerQuoteChoice =
    d.agreement?.clearanceType === 'owner_exception' &&
    d.agreement.currentScope !== false;
  const plans = photos.filter((r) =>
    ['plan', 'design'].includes(stringValue(r.category)),
  );
  const other = photos.filter(
    (r) => !['agreement', 'plan', 'design'].includes(stringValue(r.category)),
  );
  const group = (title: string, list: SiteRow[]) => (
    <section className="pv2-panel" key={title}>
      <Title
        title={title}
        detail={
          title === 'Agreement'
            ? 'Signed project contract and supporting PDFs'
            : title === 'Plans & Drawings'
              ? 'Approved drawings and revisions'
              : 'Photographs and attached project documents'
        }
      />
      {list.length ? (
        <div className="pv2-file-list">
          {list.map((row) => (
            <a
              key={row.id}
              href={
                '/dashboard/projects/' + d.project.id + '/site/media/' + row.id
              }
              className="pv2-file"
            >
              <span className="pv2-file-icon">
                <OwnerIcon name="quotations" size={23} />
              </span>
              <span>
                <strong>{stringValue(row.filename)}</strong>
                <small>
                  {shortDate(row.created_at)} ·{' '}
                  {stringValue(row.caption) || pretty(row.category)}
                </small>
              </span>
              <b>View / Download</b>
            </a>
          ))}
        </div>
      ) : (
        <Blank
          title="No files in this category"
          detail="Evidence uploaded through project milestones appears here."
        />
      )}
    </section>
  );
  return (
    <div className="pv2-content">
      {canSeeCommercial && (
        <>
          <section className="pv2-section-intro">
            <h2>Quotation & Agreement</h2>
          </section>
          <section className="pv2-panel pv2-quote-links">
            <Title
              title="Final Quotation"
              detail="The quotation linked to this project's agreed scope."
            />
            {d.quotations.length ? (
              <div className="pv2-file-list">
                {d.quotations.map((q) => (
                  <div className="pv2-commercial-row" key={q.id}>
                    <div className="pv2-commercial-details">
                      <strong>{q.number}</strong>
                      <span>
                        <Status
                          value={q.status === 'draft' ? 'Saved' : q.status}
                        />
                        <small>{shortDate(q.createdAt)}</small>
                      </span>
                    </div>
                    <div className="pv2-commercial-actions">
                      <NextLink
                        href={
                          '/dashboard/quotations/' + q.revisionId + '/preview'
                        }
                        label="Preview PDF"
                      />
                      <NextLink
                        href={
                          '/dashboard/quotations/' +
                          q.revisionId +
                          '/studio?step=quote'
                        }
                        label={
                          q.status === 'draft'
                            ? 'Edit saved quote'
                            : 'Quote & payment plan'
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Blank
                title="No saved final quotation found"
                detail="No active quotation was found for this project or its converted Won lead."
                action={
                  d.permissions.quotation ? (
                    <NextLink
                      href="/dashboard/quotations"
                      label="Open Quotations"
                    />
                  ) : undefined
                }
              />
            )}
            {d.permissions.linkQuotation && d.linkableQuotations.length > 0 && (
              <ProjectQuotationLinker
                projectId={d.project.id}
                quotes={d.linkableQuotations}
              />
            )}
            {d.permissions.quotation && (
              <details className="pv2-secondary-more">
                <summary>Quotation history / change Final</summary>
                <NextLink
                  href="/dashboard/quotations"
                  label="Manage quotation history"
                />
              </details>
            )}
          </section>
          <section
            className="pv2-panel pv2-agreement-status"
            id="project-agreement"
          >
            <Title
              title="Agreement"
              detail="Recorded contract and signed-document history"
            />
            {d.agreement ? (
              <div>
                <div className="pv2-between">
                  <strong>{d.agreement.contractNumber}</strong>
                  <Status
                    value={
                      signedRecorded
                        ? 'signed'
                        : ownerQuoteChoice
                          ? 'owner-recorded offline approval'
                          : d.agreement.authorized
                            ? 'approved'
                            : d.agreement.status || 'pending'
                    }
                  />
                </div>
                {!signedRecorded &&
                d.quotations[0] &&
                d.agreement.revisionId &&
                d.quotations[0].revisionId !== d.agreement.revisionId ? (
                  <p role="alert" className="pv2-form-feedback bad">
                    The unsigned agreement references a different quotation.
                    Confirm the agreed version before signing.
                  </p>
                ) : null}
                {ownerQuoteChoice && (
                  <p className="pv2-muted">
                    The owner recorded that the homeowner approved the Final
                    quotation offline. A separate signed agreement upload or
                    digital signature is not required.
                  </p>
                )}
                {(signedRecorded || ownerQuoteChoice) &&
                  d.agreement.status === 'pending' &&
                  d.permissions.contractManage &&
                  typeof d.agreement.version === 'number' && (
                    <ProjectContractActivation
                      contractId={d.agreement.contractId}
                      version={d.agreement.version}
                      offlineAgreement={ownerQuoteChoice}
                    />
                  )}

                {signedRecorded && (
                  <p className="pv2-form-feedback good">
                    Signed agreement recorded. No second upload or confirmation
                    is needed.
                  </p>
                )}
                <ProjectAgreementUpload data={d} />
                {agreement.length > 0 && (
                  <div className="pv2-file-list" aria-label="Agreement PDFs">
                    {agreement.map((row) => (
                      <a
                        key={row.id}
                        className="pv2-file"
                        href={
                          '/dashboard/projects/' +
                          d.project.id +
                          '/site/media/' +
                          row.id
                        }
                      >
                        <span className="pv2-file-icon">
                          <OwnerIcon name="quotations" size={23} />
                        </span>
                        <span>
                          <strong>{stringValue(row.filename)}</strong>
                          <small>{shortDate(row.created_at)}</small>
                        </span>
                        <b>View / Download</b>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="pv2-muted">
                Prepare an agreement from the issued final quotation before
                uploading or recording a signed copy.
              </p>
            )}
          </section>
        </>
      )}
      <div className="pv2-section-intro">
        <h2>Project Documents</h2>
        <p>Approved drawings, site photos and supporting records.</p>
      </div>
      {!canSeeCommercial && group('Agreement', agreement)}
      {group('Plans & Drawings', plans)}
      {group('Site Photos & Documents', other)}
    </div>
  );
}
function Payments({ d }: { d: WorkspaceData }) {
  if (!d.permissions.payments)
    return (
      <Blank
        title="Finance permission required"
        detail="Only authorized finance users can view client receipts."
      />
    );
  const paymentRows = d.transactions;
  const total =
    paymentRows
      ?.filter((x) => x.status === 'recorded')
      .reduce((sum, x) => sum + x.amount, 0) ?? null;
  return (
    <div className="pv2-content">
      <section className="pv2-stat-grid pv2-finance-metrics">
        <article className="pv2-stat">
          <small>Contract Value</small>
          <strong>{formatMoney(d.contractValue)}</strong>
        </article>
        <article className="pv2-stat">
          <small>Received</small>
          <strong>{formatMoney(total)}</strong>
        </article>
        <article className="pv2-stat">
          <small>Pending</small>
          <strong>
            {formatMoney(
              d.contractValue !== null && total !== null
                ? Math.max(0, d.contractValue - total)
                : null,
            )}
          </strong>
        </article>
      </section>
      <section className="pv2-panel">
        <Title
          title="Payment Schedule"
          detail="Milestones from active contract schedules. Requests are not receipts."
          action={
            <NextLink
              href={
                '/dashboard/finance?tab=payments' +
                (d.agreement ? '&contract_id=' + d.agreement.contractId : '')
              }
              label="Finance payments"
            />
          }
        />
        {d.milestones.length ? (
          <DataTable head={['Milestone', 'Amount', 'Contract', 'Actions']}>
            {d.milestones.map((m) => (
              <tr key={m.id}>
                <td>
                  <strong>{m.label}</strong>
                </td>
                <td>{formatMoney(Number(m.amount))}</td>
                <td>{m.contract_number}</td>
                <td>
                  <NextLink
                    href={
                      '/dashboard/finance?tab=payments&contract_id=' +
                      m.contract_id
                    }
                    label="Finance ledger"
                  />
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <Blank
            title="No payment milestones"
            detail="Payment stages are copied from the signed quotation when the contract is activated."
          />
        )}
      </section>
      {!!d.quotePaymentTriggers.length && (
        <section className="pv2-panel">
          <Title
            title="Quoted Work-Linked Payments"
            detail="Quoted payment proposal; actual contract requests and receipts remain in Finance."
          />
          <DataTable
            head={[
              'Quoted milestone',
              'Percentage',
              'Associated work',
              'Status',
            ]}
          >
            {d.quotePaymentTriggers.map((p, i) => (
              <tr key={i}>
                <td>
                  <strong>{p.name}</strong>
                </td>
                <td>{p.percent}%</td>
                <td>
                  {p.stageCodes.length
                    ? p.stageCodes
                        .map(
                          (key) =>
                            d.stages.find(
                              (stage) => stage.instance_code === key,
                            )?.title ?? key,
                        )
                        .join(' · ')
                    : 'Custom milestone'}
                </td>
                <td>
                  <span className="pv2-label">Not a receipt</span>
                </td>
              </tr>
            ))}
          </DataTable>
        </section>
      )}
      <section className="pv2-panel">
        <Title
          title="Stage payment requests"
          detail="Automatically created only when linked work passes independent quality certification. Requests do not confirm payment."
        />
        {d.stageRequests?.length ? (
          <DataTable head={['Request', 'Issued', 'Amount', 'Status', 'PDF']}>
            {d.stageRequests.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.number}</strong>
                </td>
                <td>
                  <FieldDate value={r.date} />
                </td>
                <td>{formatMoney(r.amount)}</td>
                <td>
                  <Status value={r.status} />
                </td>
                <td>
                  <NextLink
                    href={'/dashboard/finance/requests/' + r.id + '/pdf'}
                    label="Download request"
                  />
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <Blank
            title="No stage payment requests yet"
            detail="The system issues the first eligible request when all required linked stages are certified. No payment has been assumed."
          />
        )}
      </section>
      <section className="pv2-panel">
        <Title
          title="Client Payment Transactions"
          detail="Read-only mirror of recorded and voided receipts in Finance"
        />
        {paymentRows?.length ? (
          <DataTable head={['Receipt / Payment', 'Date', 'Amount', 'Status']}>
            {paymentRows.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.number}</strong>
                </td>
                <td>
                  <FieldDate value={r.date} />
                </td>
                <td>{formatMoney(r.amount)}</td>
                <td>
                  <Status value={r.status} />
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <Blank
            title="No payments recorded"
            detail="Record and allocate payments through the existing Finance module."
          />
        )}
      </section>
    </div>
  );
}
function Procurement({ d }: { d: WorkspaceData }) {
  const site = d.site,
    materials = site?.materials ?? [];
  return (
    <div className="pv2-content">
      <ProjectMaterialBudgetPanel d={d} />
      <section className="pv2-panel">
        <Title
          title="Procurement & Materials"
          detail="Requests, purchase orders and delivery statuses share one canonical register"
          action={
            <NextLink
              href="/dashboard/marketplace/orders"
              label="Purchase Orders"
            />
          }
        />
        <nav className="pv2-local-tabs">
          <span className="active">Requests ({materials.length})</span>
          <span>Purchase Orders ({d.purchaseOrders?.length ?? '—'})</span>
        </nav>
        {materials.length ? (
          <div className="pv2-material-list">
            {materials.map((m) => (
              <article className="pv2-material" key={m.id}>
                <span className="pv2-material-icon">
                  <OwnerIcon name="purchases" size={23} />
                </span>
                <div>
                  <strong>{stringValue(m.item)}</strong>
                  <small>
                    {stringValue(m.quantity)} {stringValue(m.unit)} ·{' '}
                    {shortDate(m.created_at)}
                  </small>
                  {Boolean(m.vendor_reference) && (
                    <small>
                      Supplier / order: {stringValue(m.vendor_reference)}
                    </small>
                  )}
                  {Boolean(stringValue(m.marketplace_total)) ? (
                    <small>
                      Marketplace order:{' '}
                      {formatMoney(Number(m.marketplace_total))} ·{' '}
                      {pretty(stringValue(m.marketplace_status))}
                    </small>
                  ) : (
                    Boolean(stringValue(m.order_amount)) && (
                      <small>
                        {stringValue(m.source) === 'outside'
                          ? 'Outside order'
                          : 'Order amount'}
                        : {formatMoney(Number(m.order_amount))}
                      </small>
                    )
                  )}
                  {Boolean(stringValue(m.received_quantity)) && (
                    <small>
                      Received: {stringValue(m.received_quantity)}{' '}
                      {stringValue(m.unit)}
                    </small>
                  )}
                  {Boolean(stringValue(m.decision_note)) && (
                    <small>Reason: {stringValue(m.decision_note)}</small>
                  )}
                </div>
                <Status value={stringValue(m.status)} />
                <MaterialSupplierCashSettlement d={d} material={m} />
                <ProjectMaterialMarketplaceEntry data={d} materialId={m.id} />
                <ProjectMaterialTransitionEntry
                  projectId={d.project.id}
                  materialId={m.id}
                />
                {['ordered', 'received'].includes(stringValue(m.status)) && (
                  <small>
                    {stringValue(m.status) === 'received'
                      ? 'Received at site'
                      : 'Expected ' +
                        (stringValue(m.expected_delivery_date)
                          ? shortDate(m.expected_delivery_date)
                          : 'date not set') +
                        (stringValue(m.expected_delivery_window)
                          ? ' · ' + stringValue(m.expected_delivery_window)
                          : '')}
                  </small>
                )}
                {['ordered', 'received'].includes(stringValue(m.status)) &&
                  !stringValue(m.marketplace_total) &&
                  (d.materialAccess.canOrder ||
                    site?.canManage === true ||
                    ['manager', 'site_engineer', 'procurement'].includes(
                      site?.role ?? '',
                    )) && (
                    <MaterialOrderAmountForm
                      projectId={d.project.id}
                      materialId={m.id}
                      amount={stringValue(m.order_amount)}
                    />
                  )}
                <MaterialDeliveryActions
                  projectId={d.project.id}
                  material={{
                    id: m.id,
                    status: stringValue(m.status),
                    source: stringValue(m.source),
                    reference: stringValue(m.vendor_reference),
                    date: stringValue(m.expected_delivery_date) || null,
                    window: stringValue(m.expected_delivery_window) || null,
                  }}
                  canOrder={d.materialAccess.canOrder}
                  canReceive={
                    site?.canManage === true ||
                    ['site_engineer', 'manager', 'procurement'].includes(
                      site?.role ?? '',
                    )
                  }
                />
                {site?.stage === 'execution' &&
                  (site.canManage ||
                    ['manager', 'procurement'].includes(site.role ?? '')) && (
                    <MaterialUpdateForm
                      id={d.project.id}
                      material={{
                        id: m.id,
                        status: stringValue(m.status),
                        source: stringValue(m.source),
                        vendorReference: stringValue(m.vendor_reference),
                      }}
                    />
                  )}
              </article>
            ))}
          </div>
        ) : (
          <Blank
            title="No material requests"
            detail="Site engineers and procurement staff can add requests throughout the project."
          />
        )}
        {site?.stage === 'execution' &&
          (site.canManage ||
            ['manager', 'procurement', 'site_engineer'].includes(
              site.role ?? '',
            )) && (
            <details className="pv2-edit-drawer">
              <summary>＋ Request Material</summary>
              <MaterialRequestForm id={d.project.id} />
            </details>
          )}
      </section>
      <section className="pv2-panel">
        <Title
          title="Purchase Orders"
          detail="Orders come from the existing procurement engine, never from a duplicate form."
        />
        {d.purchaseOrders?.length ? (
          <DataTable head={['PO Number', 'Order Date', 'Status', 'Action']}>
            {d.purchaseOrders.map((po) => (
              <tr key={po.id}>
                <td>{po.number}</td>
                <td>
                  <FieldDate value={po.date} />
                </td>
                <td>
                  <Status value={po.status} />
                </td>
                <td>
                  <NextLink href="/dashboard/marketplace/orders" label="View" />
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <Blank
            title="No purchase orders available"
            detail="Review requests, supplier decisions and actual orders in Procurement."
          />
        )}
      </section>
    </div>
  );
}
function Labour({ d, gateAccess }: ProjectPageProps) {
  const reports = d.site?.reports ?? [];
  return (
    <div className="pv2-content">
      <section className="pv2-panel">
        <Title
          title="Labour & Site Attendance"
          detail="Daily workforce counts and field gate entries"
          action={
            <NextLink
              href={'/dashboard/billing/labour?project=' + d.project.id}
              label="Labour payments"
            />
          }
        />
        {reports.length ? (
          <DataTable
            head={['Work date', 'On site', 'Required tomorrow', 'Work']}
          >
            {reports.map((r) => (
              <tr key={r.id}>
                <td>
                  <FieldDate value={r.report_date} />
                </td>
                <td>{stringValue(r.worker_count) || '—'}</td>
                <td>{stringValue(r.tomorrow_workers) || '—'}</td>
                <td>{stringValue(r.completed_work)}</td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <Blank
            title="No workforce reports yet"
            detail="Engineer work updates also record the number of labourers on site."
          />
        )}
      </section>
      <section className="pv2-panel">
        <Title
          title="Curing, Security & Gate Register"
          detail="Repeated labour, material delivery and site-security observations"
        />
        {d.site?.gate.length ? (
          <div className="pv2-history">
            {d.site.gate.map((r) => (
              <div className="pv2-history-row" key={r.id}>
                <span>
                  <strong>{pretty(r.kind)}</strong>
                  <small>{shortDate(r.created_at)}</small>
                </span>
                <p>{stringValue(r.description)}</p>
              </div>
            ))}
          </div>
        ) : (
          <Blank
            title="No entries"
            detail="Watchman and manager can record site rounds and material arrivals."
          />
        )}
        {d.site?.stage === 'execution' &&
          ['manager', 'watchman'].includes(d.site.role) && (
            <GateForm
              id={d.project.id}
              organizationId={d.org}
              access={gateAccess}
            />
          )}
      </section>
    </div>
  );
}
function Execution({ d }: { d: WorkspaceData }) {
  return (
    <SiteExecution
      d={d}
      photos={
        <PhotoStrip projectId={d.project.id} rows={d.site?.media ?? []} />
      }
    />
  );
}
function Designs({ d }: { d: WorkspaceData }) {
  const rows = d.site?.designs ?? [],
    designFiles =
      d.site?.media.filter((x) =>
        ['design', 'plan'].includes(stringValue(x.category)),
      ) ?? [];
  return (
    <div className="pv2-content">
      <section className="pv2-panel">
        <Title
          title="Designs & Plans"
          detail="Floor plans, structural drawings, revision numbers and design approvals"
        />
        {rows.length ? (
          <DataTable head={['Design', 'Revision', 'Reference', 'Status']}>
            {rows.map((x) => (
              <tr key={x.id}>
                <td>
                  <strong>{pretty(x.kind)}</strong>
                </td>
                <td>Rev {stringValue(x.revision)}</td>
                <td>{displayReference(stringValue(x.reference))}</td>
                <td>
                  <Status value={stringValue(x.status)} />
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <Blank
            title="No design revisions"
            detail="Architects and structural designers can submit revisioned plans during the design stage."
          />
        )}
        {designFiles.length > 0 && (
          <div className="pv2-file-list">
            {designFiles.map((f) => (
              <a
                key={f.id}
                href={
                  '/dashboard/projects/' + d.project.id + '/site/media/' + f.id
                }
                className="pv2-file"
              >
                <OwnerIcon name="quotations" size={20} />
                <strong>{stringValue(f.filename)}</strong>
                <span>Download</span>
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
function Team({ d }: { d: WorkspaceData }) {
  const people = d.site?.team ?? [],
    projectRoles = d.site?.projectRoles ?? [],
    users = d.site?.memberOptions ?? [];
  return (
    <div className="pv2-content">
      <section className="pv2-panel">
        <Title
          title="Team & Access"
          detail="Project-specific staff and client access; no duplicate company employee records"
          action={
            <NextLink href="/dashboard/company/team" label="Company Team" />
          }
        />
        {projectRoles.length > 0 && (
          <div className="pv2-team-list" aria-label="Project role assignments">
            {projectRoles.map((row) => {
              const name =
                users.find((x) => x.id === row.user_id)?.label ||
                'Assigned project member';
              return (
                <div className="pv2-person" key={row.id}>
                  <span className="pv2-person-avatar">
                    {pretty(String(row.role ?? '')).slice(0, 1) || 'T'}
                  </span>
                  <div>
                    <strong>{name}</strong>
                    <small>{pretty(String(row.role ?? ''))}</small>
                  </div>
                  {d.site?.canManage ? (
                    <RemoveProjectRole
                      projectId={d.project.id}
                      id={row.id}
                      version={Number(row.version ?? 1)}
                      label={name + ' as ' + pretty(String(row.role ?? ''))}
                    />
                  ) : (
                    <Status value="active" />
                  )}
                </div>
              );
            })}
          </div>
        )}
        {people.length ? (
          <div className="pv2-team-list">
            {people.map((row) => (
              <div className="pv2-person" key={row.id}>
                <span className="pv2-person-avatar">
                  {pretty(row.role).slice(0, 1) || 'T'}
                </span>
                <div>
                  <strong>
                    {users.find((x) => x.id === row.user_id)?.label ||
                      'Assigned project member'}
                  </strong>
                  <small>{pretty(row.role)}</small>
                </div>
                <Status value={row.active === true ? 'active' : 'inactive'} />
              </div>
            ))}
          </div>
        ) : projectRoles.length ? null : (
          <Blank
            title="No project assignments"
            detail="Invite existing company staff to this project without copying employee profiles."
          />
        )}
        {d.site?.canManage && users.length > 0 && (
          <details className="pv2-edit-drawer">
            <summary>＋ Add Project Team Member</summary>
            <AssignRole projectId={d.project.id} users={users} />
          </details>
        )}
        {(usesPhoneDraft() || (d.site?.canManage && users.length > 0)) && (
          <MaterialOrderingAccess
            projectId={d.project.id}
            users={users}
            grants={d.materialAccess.grants}
          />
        )}
      </section>
    </div>
  );
}
type ProjectPageProps = {
  d: WorkspaceData;
  gateAccess?: ProjectGateAccess | null | undefined;
};
const pages: {
  [key in ProjectPageSlug]: (p: ProjectPageProps) => React.ReactNode;
} = {
  overview: Milestones,
  timeline: Milestones,
  milestones: Milestones,
  documents: Documents,
  payments: Payments,
  procurement: Procurement,
  labour: Labour,
  execution: Execution,
  checks: Checks,
  designs: Designs,
  team: Team,
};
export function ProjectWorkspaceView({
  data,
  view,
  clientAccess,
  clientAccessAvailable = false,
  navigation = [],
  scheduleAccess,
  scheduleSources,
  gateAccess,
  lifecycleAccess,
  lifecycleSources,
  marketplaceRequestAccess,
  marketplaceRequestSources,
  marketplaceRequestOffers,
  marketplaceRequestReason,
  materialOrderPermissionAccess,
  materialOrderPermissionSource,
  materialOrderPermissionMembers,
  materialOrderPermissionReason,
  materialCashAccess,
  materialCashSources,
  materialCashPolicy,
  materialCashReason,
  materialTransitionAccess,
  materialTransitionSources,
  materialTransitionPolicy,
  materialTransitionReason,
  stageFieldAccess,
  stageFieldSources,
  stageFieldPhotos,
  stageFieldReason,
  stageQcAccess,
  stageQcSources,
  stageQcPhotos,
  stageQcReason,
  dailyReportAccess,
  dailyReportTarget,
  dailyReportPolicy,
  dailyReportReason,
  dailyReportProjectTitle,
}: {
  data: WorkspaceData;
  view: ProjectPageSlug;
  clientAccess?: ReactNode;
  clientAccessAvailable?: boolean;
  navigation?: MobileNavItem[];
  scheduleAccess?: ProjectScheduleAccess | undefined;
  scheduleSources?: readonly ProjectScheduleSource[] | undefined;
  gateAccess?: ProjectGateAccess | null | undefined;
  lifecycleAccess?: ProjectStageLifecycleAccess | undefined;
  lifecycleSources?: readonly ProjectStageLifecycleSource[] | undefined;
  marketplaceRequestAccess?: ProjectMarketplaceRequestAccess | undefined;
  marketplaceRequestSources?:
    readonly ProjectMarketplaceRequestSource[] | undefined;
  marketplaceRequestOffers?:
    readonly ProjectMarketplaceRequestOffer[] | undefined;
  marketplaceRequestReason?: string | null | undefined;
  materialTransitionAccess?: ProjectMaterialTransitionAccess | undefined;
  materialTransitionSources?:
    readonly ProjectMaterialTransitionSource[] | undefined;
  materialTransitionPolicy?: ProjectMaterialTransitionPolicy | null | undefined;
  materialTransitionReason?: string | null | undefined;
  stageFieldAccess?: ProjectStageFieldAccess | undefined;
  stageFieldSources?: readonly ProjectStageFieldSource[] | undefined;
  stageFieldPhotos?: readonly ProjectStageFieldPhoto[] | undefined;
  stageFieldReason?: string | null | undefined;
  stageQcAccess?: ProjectStageQcAccess | undefined;
  stageQcSources?: readonly ProjectStageQcSource[] | undefined;
  stageQcPhotos?: readonly ProjectStageQcPhoto[] | undefined;
  stageQcReason?: string | null | undefined;
  dailyReportAccess?: ProjectDailyReportAccess | undefined;
  dailyReportTarget?: ProjectDailyReportTarget | null | undefined;
  dailyReportPolicy?: ProjectDailyReportPolicy | null | undefined;
  dailyReportReason?: string | null | undefined;
  dailyReportProjectTitle?: string | null | undefined;
} & Omit<ProjectProcurementProviderProps, 'projectId' | 'organizationId'>) {
  const Component = pages[view];
  return (
    <ProjectProcurementProvider
      projectId={data.project.id}
      organizationId={data.org}
      materialOrderPermissionAccess={materialOrderPermissionAccess}
      materialOrderPermissionSource={materialOrderPermissionSource}
      materialOrderPermissionMembers={materialOrderPermissionMembers}
      materialOrderPermissionReason={materialOrderPermissionReason}
      materialCashAccess={materialCashAccess}
      materialCashSources={materialCashSources}
      materialCashPolicy={materialCashPolicy}
      materialCashReason={materialCashReason}
    >
      <ProjectMaterialTransitionProvider
        projectId={data.project.id}
        organizationId={data.org}
        access={materialTransitionAccess}
        sources={materialTransitionSources}
        policy={materialTransitionPolicy}
        reason={materialTransitionReason}
      >
        <ProjectStageFieldProvider
          projectId={data.project.id}
          organizationId={data.org}
          access={stageFieldAccess}
          sources={stageFieldSources}
          photos={stageFieldPhotos}
          reason={stageFieldReason}
        >
          <ProjectDailyReportProvider
            projectId={data.project.id}
            organizationId={data.org}
            access={dailyReportAccess}
            target={dailyReportTarget}
            policy={dailyReportPolicy}
            reason={dailyReportReason}
            projectTitle={dailyReportProjectTitle}
          >
            <ProjectStageQcProvider
              projectId={data.project.id}
              organizationId={data.org}
              access={stageQcAccess}
              sources={stageQcSources}
              photos={stageQcPhotos}
              reason={stageQcReason}
            >
              <ProjectMarketplaceRequestProvider
                projectId={data.project.id}
                organizationId={data.org}
                access={marketplaceRequestAccess}
                sources={marketplaceRequestSources}
                offers={marketplaceRequestOffers}
                reason={marketplaceRequestReason}
              >
                <ProjectStageLifecycleProvider
                  projectId={data.project.id}
                  organizationId={data.org}
                  access={lifecycleAccess}
                  sources={lifecycleSources}
                >
                  <ProjectScheduleDraftProvider
                    projectId={data.project.id}
                    organizationId={data.org}
                    access={scheduleAccess}
                    sources={scheduleSources}
                  >
                    <main className="pv2-page" id="main-content">
                      <nav className="pv2-crumb" aria-label="Breadcrumb">
                        <Link href="/dashboard/projects">Projects</Link>
                        <span>›</span>
                        <Link href={cur(data.project.id, 'overview')}>
                          {data.project.name}
                        </Link>
                        <span>›</span>
                        <strong>
                          {projectPages.find((x) => x.slug === view)?.title}
                        </strong>
                      </nav>
                      <ProjectHeader
                        data={data}
                        active={view}
                        clientAccess={clientAccess}
                        clientAccessAvailable={clientAccessAvailable}
                      />
                      <ProjectWorkspaceAccessNotice
                        deniedPanels={data.deniedPanels}
                      />
                      <section className="pv2-view">
                        {Component && (
                          <Component d={data} gateAccess={gateAccess} />
                        )}
                      </section>
                    </main>
                    <OwnerMobileNav
                      currentHref="/dashboard/projects"
                      navigation={navigation
                        .filter((item) =>
                          [
                            'Dashboard',
                            'Projects',
                            'My Sites',
                            'Finance',
                            'Team',
                            'Settings',
                          ].includes(item.label),
                        )
                        .filter(
                          (item) =>
                            item.label !== 'My Sites' ||
                            !navigation.some((x) => x.label === 'Projects'),
                        )
                        .slice(0, 5)}
                    />
                  </ProjectScheduleDraftProvider>
                </ProjectStageLifecycleProvider>
              </ProjectMarketplaceRequestProvider>
            </ProjectStageQcProvider>
          </ProjectDailyReportProvider>
        </ProjectStageFieldProvider>
      </ProjectMaterialTransitionProvider>
    </ProjectProcurementProvider>
  );
}
