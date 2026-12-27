import { OperationAdminRecovery } from '@dash/operations/operation-admin-recovery';
import { OperationAdminWorkspace } from '@dash/operations/operation-admin-workspace';
import {
  operationAdminAccessSchema,
  operationAdminContextSchema,
  operationAdminModule,
  operationAdminRoute,
} from '@dash/operations/operation-admin-model';
import { OperationSnagWorkspace } from '@dash/operations/operation-snag-workspace';
import { OperationSnagProjectChooser } from '@dash/operations/operation-snag-project-chooser';
import {
  operationSnagIndex,
  operationSnagTargetBelongs,
} from '@dash/operations/operation-snag-model';
import {
  operationSnagIdentitySchema,
  operationSnagTargetSchema,
} from '@dash/operations/operation-snag-schema';
import {
  operationSnagReviewUrl,
  sameOperationSnagAuthority,
  projectOperationSnagReview,
} from '@dash/operations/operation-snag-review';
import { operationDefinitions } from '@business-os/core/operations-command';
import { OperationStockWorkspace } from '@dash/operations/operation-stock-workspace';
import { OperationStockScopeChooser } from '@dash/operations/operation-stock-scope-chooser';
import { StockBalancesView } from '@dash/operations/stock-balance-view';
import { operationStockIndex } from '@dash/operations/operation-stock-model';
import { OPERATION_STOCK_COMPANY_ACTIONS } from '@dash/operations/operation-stock-types';
import {
  operationStockActionSchema,
  operationStockIdentitySchema,
  operationStockTargetSchema,
  operationStockUuidSchema,
  operationStockKindSchema,
} from '@dash/operations/operation-stock-schema';
import {
  operationStockBalancesSchema,
  operationStockBalanceRoute,
} from '@dash/operations/operation-stock-navigation';
import {
  operationStockReviewUrl,
  sameOperationStockAuthority,
  projectOperationStockReview,
} from '@dash/operations/operation-stock-review';
import { studioTarget } from './quotation-start.mjs';
import { EmployeeWorkspace } from '@dash/employees/employee-workspace';
import { ReceiptDrafts } from '@dash/finance/receipt-drafts';
import { ExecutionView } from '@dash/operations/execution-view';
import { ClosureView } from '@dash/operations/closure/closure-view';
import { OperationCommandView } from '@dash/operations/command-view';
import { OperationRequestWorkspace } from '@dash/operations/operation-request-workspace';
import { OperationRequestProjectChooser } from '@dash/operations/operation-request-project-chooser';
import {
  operationRequestIndex,
  selectOperationRequest,
  sameOperationRequestTarget,
} from '@dash/operations/operation-request-model';
import { operationRequestTargetSchema } from '@dash/operations/operation-request-schema';
import {
  sameOperationRequestAuthority,
  operationRequestReviewUrl,
} from '@dash/operations/operation-request-review';
import { OperationWorkOrderWorkspace } from '@dash/operations/operation-work-order-workspace';
import { OperationWorkOrderProjectChooser } from '@dash/operations/operation-work-order-project-chooser';
import {
  operationWorkOrderIndex,
  selectOperationWorkOrder,
  sameOperationWorkOrderTarget,
} from '@dash/operations/operation-work-order-model';
import { operationWorkOrderTargetSchema } from '@dash/operations/operation-work-order-schema';
import {
  sameOperationWorkOrderAuthority,
  operationWorkOrderReviewUrl,
} from '@dash/operations/operation-work-order-review';
import { OperationHandoverWorkspace } from '@dash/operations/operation-handover-workspace';
import { OperationHandoverProjectChooser } from '@dash/operations/operation-handover-project-chooser';
import {
  operationHandoverIndex,
  selectOperationHandover,
  sameOperationHandoverTarget,
} from '@dash/operations/operation-handover-model';
import { operationHandoverTargetSchema } from '@dash/operations/operation-handover-schema';
import {
  sameOperationHandoverAuthority,
  operationHandoverReviewUrl,
} from '@dash/operations/operation-handover-review';
import { OperationPlanWorkspace } from '@dash/operations/operation-plan-workspace';
import { OperationPlanProjectChooser } from '@dash/operations/operation-plan-project-chooser';
import {
  operationPlanIndex,
  selectOperationPlan,
  sameOperationPlanTarget,
  operationPlanSourceKey,
} from '@dash/operations/operation-plan-model';
import { operationPlanTargetSchema } from '@dash/operations/operation-plan-schema';
import { operationPlanTargetBelongs } from '@dash/operations/operation-plan-native';
import {
  sameOperationPlanAuthority,
  operationPlanReviewUrl,
} from '@dash/operations/operation-plan-review';
import { OperationInspectionWorkspace } from '@dash/operations/operation-inspection-workspace';
import { OperationInspectionProjectChooser } from '@dash/operations/operation-inspection-project-chooser';
import {
  operationInspectionIndex,
  operationInspectionTargetBelongs,
} from '@dash/operations/operation-inspection-model';
import {
  operationInspectionIdentitySchema,
  operationInspectionTargetSchema,
  operationInspectionUuidSchema,
} from '@dash/operations/operation-inspection-schema';
import {
  operationInspectionReviewUrl,
  sameOperationInspectionAuthority,
  projectOperationInspectionReview,
} from '@dash/operations/operation-inspection-review';
import { OperationStructureWorkspace } from '@dash/operations/operation-structure-workspace';
import { OperationStructureProjectChooser } from '@dash/operations/operation-structure-project-chooser';
import {
  operationStructureIndex,
  selectOperationStructure,
  sameOperationStructureTarget,
} from '@dash/operations/operation-structure-model';
import { operationStructureTargetSchema } from '@dash/operations/operation-structure-command';
import {
  operationStructureIdentitySchema,
  operationStructureTargetBelongs,
} from '@dash/operations/operation-structure-native';
import {
  sameOperationStructureAuthority,
  operationStructureReviewUrl,
} from '@dash/operations/operation-structure-review';
import { ProjectWorkspaceView } from '@dash/projects/project-workspace-view';
import {
  projectScheduleIndex,
  selectProjectSchedule,
  sameProjectScheduleTarget,
} from '@dash/projects/project-schedule-draft-model';
import {
  sameProjectScheduleAuthority,
  sameProjectGateAuthority,
  sameProjectStageLifecycleAuthority,
  sameProjectMarketplaceRequestAuthority,
  sameProjectStageQcAuthority,
  sameProjectStageFieldAuthority,
  sameProjectMaterialTransitionAuthority,
  sameProjectDailyReportAuthority,
} from '@dash/projects/project-schedule-review';
import {
  projectStageLifecycleIndex,
  selectProjectStageLifecycle,
  sameProjectStageLifecycleTarget,
} from '@dash/projects/project-stage-lifecycle-model';
import {
  projectMarketplaceRequestIndex,
  selectProjectMarketplaceRequest,
  sameProjectMarketplaceRequestTarget,
} from '@dash/projects/project-marketplace-request-model';
import { projectMarketplaceRequestTargetSchema } from '@dash/projects/project-marketplace-request-schema';
import {
  projectStageQcIndex,
  selectProjectStageQc,
  sameProjectStageQcTarget,
} from '@dash/projects/project-stage-qc-model';
import { projectStageQcTargetSchema } from '@dash/projects/project-stage-qc-schema';
import {
  projectStageFieldIndex,
  selectProjectStageField,
  sameProjectStageFieldTarget,
} from '@dash/projects/project-stage-field-model';
import { projectStageFieldTargetSchema } from '@dash/projects/project-stage-field-schema';
import {
  projectMaterialTransitionIndex,
  selectProjectMaterialTransition,
  sameProjectMaterialTransitionTarget,
} from '@dash/projects/project-material-transition-model';
import { projectMaterialTransitionTargetSchema } from '@dash/projects/project-material-transition-schema';
import {
  projectProcurementIndex,
  selectProjectProcurement,
  sameProjectProcurementTarget,
} from '@dash/projects/project-procurement-model';
import {
  projectProcurementIdentitySchema,
  projectProcurementTargetBelongs,
} from '@dash/projects/project-procurement-native';
import { sameProjectProcurementAuthority } from '@dash/projects/project-procurement-review';
import {
  projectDailyReportIndex,
  selectProjectDailyReport,
  sameProjectDailyReportTarget,
} from '@dash/projects/project-daily-report-model';
import { projectDailyReportTargetSchema } from '@dash/projects/project-daily-report-schema';
import { projectGateSelection } from '@dash/projects/project-gate-draft-model';
import { ProjectClientAccessView } from '@dash/projects/project-client-access-view';
import Link from 'next/link';
import {
  evictionKeys,
  remaining,
  showLock,
  watchAccess,
  canHoldNavigation,
  matchesNavigationReply,
} from './lease.mjs';
import { RegisterView, RecordView } from '@dash/operations/register-view';
import { OrdersView } from '@dash/marketplace/orders/orders-view';
import { RatesView } from '@dash/pricing/construction/rates-view';
import { BoqRateCard } from '@dash/execution/boq-rate-card';
import { PackageLibrary } from '@dash/quotations/packages/package-library';
import { CatalogView } from '@dash/marketplace/catalog-view';
import { QuotationDirectory } from '@dash/quotations/directory';
import { QuotationStudioView } from '@dash/quotations/[id]/studio/studio-view';
import { quotationDirectoryProps } from '@dash/quotations/quotation-directory-projector';
import '@dash/quotations/studio.css';
import '@dash/../globals.css';
import '@dash/dashboard-shared-theme.css';
import '@dash/premium-page.css';
import { createRoot } from 'react-dom/client';
import { OwnerShell } from '@dash/owner-shell';
import { PhoneSync } from '@dash/phone-sync';
import { CompanyNavigationProvider } from '@dash/company-navigation-provider';
import { CommandCentre } from '@dash/command-centre';
import { LeadActivityQueue } from '@dash/crm/leads/lead-activity-queue';
import { LeadsWorkspace } from '@dash/crm/leads/workspace';
import { LeadDetailView } from '@dash/crm/leads/lead-detail-view';
import { PendingLeads } from '@dash/crm/leads/pending-leads';
import { Execution, Checks } from '@dash/projects/site-panels';
import { ProjectsDirectory } from '@dash/projects/project-v2-list';
import { BoqWorkspace } from '@dash/execution/boq-workspace';
import { InteriorWorkspaceHome } from '@dash/execution/interior-workspace-home';
import { InteriorBoqHome } from '@dash/execution/interior-boq-home';
import { InteriorNewProject } from '@dash/execution/interior-new-project';
import { InteriorProjectEditor } from '@dash/execution/interior-project-editor';
import { InteriorCutlistSettings } from '@dash/execution/interior-cutlist-settings';
import {
  SettingsHeading,
  SettingsDetail,
} from '@dash/settings/settings-detail';
import { PhonePreferencesPanel } from '@dash/notifications/phone-preferences-panel';
import { SettingsHome } from '@dash/settings/settings-home';
import { ConstructionPaymentDefaults } from '@dash/settings/construction-payment-defaults';
import { CompanySettingsLegacyWorkflows } from '@dash/settings/company-settings-legacy-workflows';
import { CompanySettingsWorkspace } from '@dash/settings/company-settings-workspace';
import {
  companySettingsRoute,
  companySettingsSectionTab,
  sameCompanySettingsAuthority,
} from '@dash/settings/company-settings-review';
import {
  companySettingsAccessSchema,
  companySettingsTargetSchema,
} from '@dash/settings/company-settings-schema';
import {
  companySettingsIndex,
  selectCompanySettings,
  sameCompanySettingsTarget,
} from '@dash/settings/company-settings-model';
import { SalaryView } from '@dash/finance/salary-view';
import { ReceiptView } from '@dash/finance/receipt-view';
import { filterFinanceRegister } from '@dash/finance/register';
import { savedGstWindow } from '@dash/finance/gst-window';
import { filingCsv } from '@dash/billing/gst-reports/filing-csv';
import { FinanceOverview } from '@dash/finance/overview';
import { savedReportFilters } from '@dash/reports/report-filters';
import { BillingDocumentView } from '@dash/billing/document-view';
import { DocumentEditor } from '@dash/billing/document-editor';
import { PremiumSalesInvoice } from '@dash/billing/premium-sales-invoice';
import { hasPhone } from '@dash/phone-editor';
import { SnapshotView } from '@dash/reports/snapshot-view';
import { snapshotCsv } from '@dash/reports/snapshot-csv';
import { ReportOverview } from '@dash/reports/overview';
import { WhatsAppHub } from '@dash/whatsapp/hub';
import './base.css';
import '@dash/whatsapp/whatsapp-inbox.css';
import '@dash/whatsapp/call-view.css';
import '@dash/crm/leads/leads.css';
import '@dash/crm/leads/lead-category.css';
import '@dash/crm/leads/leads-premium.css';
import '@dash/crm/leads/leads-activity.css';
import '@dash/projects/project-v2.css';
import '@dash/execution/execution-premium.css';
import '@dash/execution/boq-stage-builder.css';
import '@dash/execution/boq-labour.css';
import '@dash/execution/boq-register-landing.css';
import '@dash/execution/boq-final-floor-pricing.css';
import '@dash/execution/boq-create-step.css';
import '@dash/execution/boq-structural-concrete-card.css';
import '@dash/execution/boq-wizard-flow.css';
import '@dash/execution/boq-compact-fixes.css';
import '@dash/execution/interior-cutlist.css';
import '@dash/execution/interior-boq-home.css';
import '@dash/execution/interior-hub.css';
import '@dash/finance/finance-home.css';
import '@dash/reports/reports-home.css';
import '@dash/settings/settings.css';
const root = document.getElementById('workspace');
const query = new URLSearchParams(location.search);
const initial = JSON.parse(document.getElementById('options').textContent);
window.businessBundledWorkspace = true;
window.__businessRefreshRoute = () =>
  window.dispatchEvent(new Event('business-inbox-refresh'));
if (initial.module !== 'whatsapp') window.businessPhoneOffline = () => true;
function LocalMarketplace({ catalog, url, draft }) {
  const params = new URL(url).searchParams;
  const industryId = params.get('industry') || '';
  const query = (params.get('q') || '').trim().slice(0, 80);
  const needle = query.toLowerCase();
  const products = catalog.products.filter(
    (item) =>
      (!industryId || item.industryId === industryId) &&
      (!needle ||
        [item.name, item.category, item.sku, item.seller].some((field) =>
          field?.toLowerCase().includes(needle),
        )),
  );
  return (
    <CatalogView
      {...catalog}
      filterDraft={draft}
      industryId={industryId}
      query={query}
      products={products}
    />
  );
}
function LocalQuotationDirectory({ data, draft }) {
  let projected;
  try {
    projected = quotationDirectoryProps(data, data.selection);
  } catch {
    return (
      <p role="status">
        Quotation directory needs a complete sync. Reconnect and refresh this
        workspace.
      </p>
    );
  }
  return <QuotationDirectory {...projected} filterDraft={draft} />;
}
function operationRequestContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.requestWorkspace !== undefined)
    return operationRequestIndex(entry.props.requestWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.requestId;
  return operationRequestIndex(context);
}
function operationWorkOrderContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.workOrderWorkspace !== undefined)
    return operationWorkOrderIndex(entry.props.workOrderWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.targetId;
  return operationWorkOrderIndex(context);
}
function operationHandoverContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.handoverWorkspace !== undefined)
    return operationHandoverIndex(entry.props.handoverWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.recordId;
  return operationHandoverIndex(context);
}
function operationPlanContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.planWorkspace !== undefined)
    return operationPlanIndex(entry.props.planWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.recordId;
  return operationPlanIndex(context);
}
function operationStockContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.stockWorkspace !== undefined)
    return operationStockIndex(entry.props.stockWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.identity;
  delete context.seed;
  return operationStockIndex(context);
}
function operationStockModule(projectId) {
  return (
    'operation-stock-workspaces:' + (projectId === null ? 'company' : projectId)
  );
}
function operationInspectionContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.inspectionWorkspace !== undefined)
    return operationInspectionIndex(entry.props.inspectionWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.identity;
  delete context.predecessorId;
  return operationInspectionIndex(context);
}
function operationSnagContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.snagWorkspace !== undefined)
    return operationSnagIndex(entry.props.snagWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.identity;
  return operationSnagIndex(context);
}
function operationStructureContext(entry) {
  if (!entry?.props) return null;
  if (entry.props.structureWorkspace !== undefined)
    return operationStructureIndex(entry.props.structureWorkspace);
  const context = { ...entry.props };
  delete context.action;
  delete context.identity;
  delete context.planId;
  return operationStructureIndex(context);
}
const structureEntities = {
  save_work_packages: 'work_packages',
  save_project_milestones: 'project_milestones',
  save_project_tasks: 'project_tasks',
  dependency_add: 'project_tasks',
  dependency_remove: 'project_tasks',
};
function structureSourceKey(source) {
  return (
    source.entity +
    ':' +
    source.target.planId +
    ':' +
    (source.target.recordId ?? 'creation')
  );
}
function Screen({
  data: { module: name, props: p, verified, viewState, shell },
  path,
  url,
}) {
  if (name.startsWith('billing-workspaces:')) {
    const { doc, layout, profile } = p;
    if (
      !doc ||
      name !== 'billing-workspaces:' + doc.id ||
      path !== '/dashboard/billing/' + doc.id
    )
      return <p role="alert">Billing document unavailable.</p>;
    const sale = doc.kind === 'sales_invoice';
    const finalized = doc.status === (sale ? 'issued' : 'recorded');
    return (
      <section data-local-bill={doc.id}>
        <BillingDocumentView
          doc={doc}
          profile={profile}
          layout={layout}
          back={sale ? '/dashboard/finance' : '/dashboard/finance?tab=expenses'}
          actions={
            finalized ? (
              <>
                <button
                  type="button"
                  className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold"
                  disabled={!window.BusinessSyncSettings}
                  onClick={() => {
                    if (
                      active === url &&
                      location.href === url &&
                      guardActive()
                    )
                      window.BusinessSyncSettings.postMessage(
                        'billing-file:' + pages.get(url).version,
                      );
                  }}
                >
                  {sale ? 'Download PDF' : 'Download supplier bill'}
                </button>
                <button
                  type="button"
                  className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold"
                  disabled={!window.BusinessSyncSettings}
                  onClick={() => {
                    if (
                      active === url &&
                      location.href === url &&
                      guardActive()
                    )
                      window.BusinessSyncSettings.postMessage(
                        'billing-print:' + pages.get(url).version,
                      );
                  }}
                >
                  Print or save PDF
                </button>
              </>
            ) : (
              <p role="status">
                Draft changes and final approval require an online connection.
              </p>
            )
          }
        />
      </section>
    );
  }
  if (name.startsWith('project-workspaces:')) {
    const view = path.split('/')[4] || 'milestones';
    return (
      <ProjectWorkspaceView
        data={p.data}
        view={view}
        navigation={shell.navigation}
        scheduleAccess={p.scheduleAccess}
        scheduleSources={p.scheduleSources}
        gateAccess={p.gateAccess}
        lifecycleAccess={p.lifecycleAccess}
        lifecycleSources={p.lifecycleSources}
        marketplaceRequestAccess={p.marketplaceRequestAccess}
        marketplaceRequestSources={p.marketplaceRequestSources}
        marketplaceRequestOffers={p.marketplaceRequestOffers}
        marketplaceRequestReason={p.marketplaceRequestReason}
        materialTransitionAccess={p.materialTransitionAccess}
        materialTransitionSources={p.materialTransitionSources}
        materialTransitionPolicy={p.materialTransitionPolicy}
        materialTransitionReason={p.materialTransitionReason}
        materialOrderPermissionAccess={p.materialOrderPermissionAccess}
        materialOrderPermissionSource={p.materialOrderPermissionSource}
        materialOrderPermissionMembers={p.materialOrderPermissionMembers}
        materialOrderPermissionReason={p.materialOrderPermissionReason}
        materialCashAccess={p.materialCashAccess}
        materialCashSources={p.materialCashSources}
        materialCashPolicy={p.materialCashPolicy}
        materialCashReason={p.materialCashReason}
        stageFieldAccess={p.stageFieldAccess}
        stageFieldSources={p.stageFieldSources}
        stageFieldPhotos={p.stageFieldPhotos}
        stageFieldReason={p.stageFieldReason}
        stageQcAccess={p.stageQcAccess}
        stageQcSources={p.stageQcSources}
        stageQcPhotos={p.stageQcPhotos}
        stageQcReason={p.stageQcReason}
        dailyReportAccess={p.dailyReportAccess}
        dailyReportTarget={p.dailyReportTarget}
        dailyReportPolicy={p.dailyReportPolicy}
        dailyReportReason={p.dailyReportReason}
        dailyReportProjectTitle={p.dailyReportProjectTitle}
        clientAccessAvailable={
          p.clientAccess !== null && p.clientAccess !== undefined
        }
        clientAccess={<ProjectClientAccessView data={p.clientAccess} />}
      />
    );
  }
  if (name.startsWith('lead-workspaces:')) return <LeadDetailView {...p} />;
  if (name === 'operation-request-project-chooser') {
    const route = new URL(url);
    if (
      route.pathname !== '/dashboard/operations/command/request_create' ||
      route.search ||
      route.hash ||
      p.local !== true
    )
      return (
        <p role="alert">Choose a project from the current saved directory.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationRequestProjectChooser {...p} />
      </main>
    );
  }
  if (name === 'operation-work-order-project-chooser') {
    const route = new URL(url);
    if (
      route.pathname !== '/dashboard/operations/command/work_order_create' ||
      route.search ||
      route.hash ||
      p.local !== true
    )
      return (
        <p role="alert">Choose a project from the current saved directory.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationWorkOrderProjectChooser {...p} />
      </main>
    );
  }
  if (name.startsWith('operation-request-workspaces:')) {
    const context = operationRequestContext({ props: p });
    if (
      !context ||
      name !== 'operation-request-workspaces:' + context.projectId ||
      !operationRequestReviewUrl(url, p.action, context.projectId, p.requestId)
    )
      return (
        <p role="alert">
          Refresh the saved material requests for this project.
        </p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationRequestWorkspace
          {...context}
          action={p.action}
          requestId={p.requestId}
        />
      </main>
    );
  }
  if (name.startsWith('operation-work-order-workspaces:')) {
    const context = operationWorkOrderContext({ props: p });
    if (
      !context ||
      name !== 'operation-work-order-workspaces:' + context.projectId ||
      !operationWorkOrderReviewUrl(url, p.action, context.projectId, p.targetId)
    )
      return (
        <p role="alert">
          Refresh the saved work orders and measurements for this project.
        </p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationWorkOrderWorkspace
          {...context}
          action={p.action}
          targetId={p.targetId}
        />
      </main>
    );
  }
  if (name === 'operation-handover-project-chooser') {
    const route = new URL(url);
    if (
      route.pathname !== '/dashboard/operations/command/handover_create' ||
      route.search ||
      route.hash ||
      p.local !== true
    )
      return (
        <p role="alert">Choose a project from the current saved directory.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationHandoverProjectChooser {...p} />
      </main>
    );
  }
  if (name.startsWith('operation-handover-workspaces:')) {
    const context = operationHandoverContext({ props: p });
    const route = new URL(url);
    const planPicker =
      p.action === 'handover_create' &&
      p.recordId === null &&
      route.pathname === '/dashboard/operations/command/handover_create' &&
      !route.hash &&
      [...route.searchParams.keys()].length === 1 &&
      route.searchParams.getAll('project').length === 1 &&
      route.searchParams.get('project') === context?.projectId;

    if (
      !context ||
      name !== 'operation-handover-workspaces:' + context.projectId ||
      (!planPicker &&
        !operationHandoverReviewUrl(
          url,
          p.action,
          context.projectId,
          p.recordId,
        ))
    )
      return <p role="alert">Refresh the saved handovers for this project.</p>;
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationHandoverWorkspace
          {...context}
          action={p.action}
          recordId={p.recordId}
        />
      </main>
    );
  }
  if (name === 'operation-plan-project-chooser') {
    const route = new URL(url);
    if (
      route.pathname !== '/dashboard/operations/command/plan_create' ||
      route.search ||
      route.hash ||
      p.local !== true
    )
      return (
        <p role="alert">Choose a project from the current saved directory.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationPlanProjectChooser {...p} />
      </main>
    );
  }
  if (name.startsWith('operation-plan-workspaces:')) {
    const context = operationPlanContext({ props: p });
    const route = new URL(url);
    const contractPicker =
      p.action === 'plan_create' &&
      p.recordId === null &&
      route.pathname === '/dashboard/operations/command/plan_create' &&
      !route.hash &&
      [...route.searchParams.keys()].length === 1 &&
      route.searchParams.getAll('project').length === 1 &&
      route.searchParams.get('project') === context?.projectId;

    if (
      !context ||
      name !== 'operation-plan-workspaces:' + context.projectId ||
      (!contractPicker &&
        !operationPlanReviewUrl(url, p.action, context.projectId, p.recordId))
    )
      return (
        <p role="alert">Refresh the saved execution plans for this project.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationPlanWorkspace
          {...context}
          action={p.action}
          recordId={p.recordId}
        />
      </main>
    );
  }
  if (name === 'operation-stock-scope-chooser') {
    const route = new URL(url);
    if (
      !operationStockActionSchema.safeParse(p.action).success ||
      route.pathname !== '/dashboard/operations/command/' + p.action ||
      route.search ||
      route.hash ||
      p.local !== true ||
      typeof p.companyAvailable !== 'boolean'
    )
      return (
        <p role="alert">Choose a scope from the current stock directory.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationStockScopeChooser {...p} />
      </main>
    );
  }
  if (name.startsWith('operation-stock-balances:')) {
    const { stockWorkspace, ...pageProps } = p;
    const page = operationStockBalancesSchema.safeParse(pageProps),
      route = operationStockBalanceRoute(url);
    if (
      !page.success ||
      !route ||
      route.module !== name ||
      page.data.projectId !== route.projectId ||
      page.data.result.page !== route.page
    )
      return (
        <p role="alert">
          Refresh this stock balance page with current inventory access.
        </p>
      );
    const context = operationStockContext({ props: { stockWorkspace } });
    const scoped =
      context &&
      context.access.view &&
      context.projectId === page.data.projectId &&
      context.organizationId === page.data.organizationId &&
      context.actorId === page.data.actorId
        ? context
        : null;
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <StockBalancesView
          project={page.data.projectId ?? undefined}
          result={page.data.result}
          canConsume={page.data.canConsume}
          stockWorkspace={scoped}
        />
      </main>
    );
  }
  if (name.startsWith('operation-stock-workspaces:')) {
    const context = operationStockContext({ props: p }),
      route = new URL(url);
    const scopeName = context?.projectId === null ? 'scope' : 'project';
    const scopeValue =
      context?.projectId === null ? 'company' : context?.projectId;
    const picker =
      p.identity === null &&
      operationStockActionSchema.safeParse(p.action).success &&
      (context?.projectId !== null ||
        OPERATION_STOCK_COMPANY_ACTIONS.includes(p.action)) &&
      route.pathname === '/dashboard/operations/command/' + p.action &&
      !route.hash &&
      [...route.searchParams.entries()].length === 1 &&
      route.searchParams.getAll(scopeName).length === 1 &&
      route.searchParams.get(scopeName) === scopeValue;
    const identity = operationStockIdentitySchema.safeParse(p.identity);
    if (
      !context ||
      name !== operationStockModule(context.projectId) ||
      (!picker &&
        (!identity.success ||
          identity.data.operation !== p.action ||
          identity.data.projectId !== context.projectId ||
          !operationStockReviewUrl(url, identity.data)))
    )
      return <p role="alert">Refresh the saved stock source for this scope.</p>;
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationStockWorkspace
          {...context}
          action={p.action}
          identity={p.identity}
        />
      </main>
    );
  }
  if (name === 'operation-admin-saved') {
    const access = operationAdminAccessSchema.safeParse(p),
      route = new URL(url);
    if (
      !access.success ||
      route.pathname !== '/dashboard/operations/administration-saved' ||
      route.search ||
      route.hash
    )
      return <p role="alert">Refresh current administration read access.</p>;
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationAdminRecovery
          owner={`${access.data.actorId}:${access.data.organizationId}`}
        />
      </main>
    );
  }
  if (name.startsWith('operation-admin:')) {
    const parsed = operationAdminContextSchema.safeParse(p.context),
      route = operationAdminRoute(url);
    if (
      !parsed.success ||
      !route ||
      name !== operationAdminModule(route.scope) ||
      route.scope.operation !== parsed.data.operation ||
      route.scope.recordId !== parsed.data.target.recordId ||
      route.scope.projectId !== parsed.data.projectId ||
      route.draftId !== p.draftId
    )
      return (
        <p role="alert">
          Refresh the saved administration source with current access.
        </p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationAdminWorkspace
          context={parsed.data}
          draftId={route.draftId}
        />
      </main>
    );
  }
  if (name === 'operation-snag-scope-chooser') {
    const route = new URL(url);
    if (
      p.action !== 'snag_create' ||
      route.pathname !== '/dashboard/operations/command/snag_create' ||
      route.search ||
      route.hash ||
      p.local !== true
    )
      return (
        <p role="alert">Choose a project from the current snag directory.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationSnagProjectChooser {...p} />
      </main>
    );
  }
  if (name.startsWith('operation-snag-workspaces:')) {
    const context = operationSnagContext({ props: p }),
      route = new URL(url);
    const picker =
      p.action === 'snag_create' &&
      p.identity === null &&
      route.pathname === '/dashboard/operations/command/snag_create' &&
      !route.hash &&
      route.searchParams.getAll('project').length === 1 &&
      route.searchParams.get('project') === context?.projectId &&
      [...route.searchParams.keys()].length === 1;
    const identity = operationSnagIdentitySchema.safeParse(p.identity);
    if (
      !context ||
      name !== 'operation-snag-workspaces:' + context.projectId ||
      (!picker &&
        (!identity.success ||
          identity.data.operation !== p.action ||
          identity.data.projectId !== context.projectId ||
          !operationSnagReviewUrl(url, identity.data)))
    )
      return <p role="alert">Refresh the saved snags for this project.</p>;
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationSnagWorkspace
          {...context}
          action={p.action}
          identity={p.identity}
        />
      </main>
    );
  }
  if (name === 'operation-inspection-project-chooser') {
    const route = new URL(url);
    if (
      p.action !== 'inspection_create' ||
      route.pathname !== '/dashboard/operations/command/inspection_create' ||
      route.search ||
      route.hash ||
      p.local !== true
    )
      return (
        <p role="alert">
          Choose a project from the current inspection directory.
        </p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationInspectionProjectChooser {...p} />
      </main>
    );
  }
  if (name.startsWith('operation-inspection-workspaces:')) {
    const context = operationInspectionContext({ props: p }),
      route = new URL(url);
    const predecessor = route.searchParams.get('predecessor');
    const picker =
      p.action === 'inspection_create' &&
      p.identity === null &&
      route.pathname === '/dashboard/operations/command/inspection_create' &&
      !route.hash &&
      route.searchParams.getAll('project').length === 1 &&
      route.searchParams.get('project') === context?.projectId &&
      (predecessor === null
        ? [...route.searchParams.keys()].length === 1
        : [...route.searchParams.keys()].length === 2 &&
          route.searchParams.getAll('predecessor').length === 1 &&
          operationInspectionUuidSchema.safeParse(predecessor).success);
    const identity = operationInspectionIdentitySchema.safeParse(p.identity);
    if (
      !context ||
      name !== 'operation-inspection-workspaces:' + context.projectId ||
      (p.predecessorId ?? null) !== predecessor ||
      (!picker &&
        (!identity.success ||
          identity.data.operation !== p.action ||
          identity.data.projectId !== context.projectId ||
          !operationInspectionReviewUrl(url, identity.data)))
    )
      return (
        <p role="alert">Refresh the saved inspections for this project.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationInspectionWorkspace
          {...context}
          action={p.action}
          identity={p.identity}
          predecessorId={p.predecessorId ?? null}
        />
      </main>
    );
  }
  if (name === 'operation-structure-project-chooser') {
    const route = new URL(url);
    if (
      ![
        'save_work_packages',
        'save_project_milestones',
        'save_project_tasks',
      ].includes(p.action) ||
      p.entity !== structureEntities[p.action] ||
      route.pathname !== '/dashboard/operations/command/' + p.action ||
      route.search ||
      route.hash ||
      p.local !== true
    )
      return (
        <p role="alert">Choose a project from the current saved directory.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationStructureProjectChooser {...p} />
      </main>
    );
  }
  if (name.startsWith('operation-structure-workspaces:')) {
    const context = operationStructureContext({ props: p });
    const route = new URL(url);
    const creating = [
      'save_work_packages',
      'save_project_milestones',
      'save_project_tasks',
    ].includes(p.action);
    const picker =
      creating &&
      p.identity === null &&
      route.pathname === '/dashboard/operations/command/' + p.action &&
      !route.hash &&
      route.searchParams.getAll('project').length === 1 &&
      route.searchParams.get('project') === context?.projectId &&
      (p.planId == null
        ? [...route.searchParams.keys()].length === 1
        : [...route.searchParams.keys()].length === 2 &&
          route.searchParams.getAll('plan').length === 1 &&
          route.searchParams.get('plan') === p.planId &&
          context?.creations.some(
            (source) => source.target.planId === p.planId,
          ));
    const identity = operationStructureIdentitySchema.safeParse(p.identity);
    if (
      !context ||
      context.entity !== structureEntities[p.action] ||
      name !==
        'operation-structure-workspaces:' +
          context.entity +
          ':' +
          context.projectId ||
      (!picker &&
        (!identity.success ||
          identity.data.operation !== p.action ||
          identity.data.projectId !== context.projectId ||
          !operationStructureReviewUrl(url, identity.data)))
    )
      return (
        <p role="alert">Refresh the saved plan structure for this project.</p>
      );
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationStructureWorkspace
          {...context}
          action={p.action}
          planId={p.planId ?? null}
          identity={p.identity}
        />
      </main>
    );
  }
  if (
    name.startsWith('operation-workspaces:milestone_progress:') ||
    name.startsWith('operation-workspaces:site_note:') ||
    name.startsWith('operation-workspaces:task_progress:')
  )
    return (
      <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
        <OperationCommandView
          action={
            name.startsWith('operation-workspaces:task_progress:')
              ? 'task_progress'
              : name.startsWith('operation-workspaces:site_note:')
                ? 'site_note'
                : 'milestone_progress'
          }
          initial={p.initial}
          choices={p.choices}
          project={p.projectId}
          access={{
            schemaVersion: p.schemaVersion,
            action: p.action,
            sourceEntity: p.sourceEntity,
            sourceId: p.sourceId,
            sourceVersion: p.sourceVersion,
            sourceStatus: p.sourceStatus,
            organizationId: p.organizationId,
            projectId: p.projectId,
            permissions: p.permissions,
          }}
        />
      </main>
    );
  if (name.startsWith('quotation-workspaces:'))
    return (
      <div className="qs-layout qs-unified-workspace">
        <main className="qs-main" tabIndex={-1}>
          <QuotationStudioView
            data={p}
            query={Object.fromEntries(new URL(url).searchParams)}
            localPreviewOnly
          />
        </main>
      </div>
    );
  switch (name) {
    case 'operations':
      return p.closure ? (
        <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
          <ClosureView
            project={p.closure.project}
            report={p.closure.report}
            savedSnapshot
          />
        </main>
      ) : p.creation ? (
        <main className="bos-page bos-scope" id="main-content" tabIndex={-1}>
          <OperationCommandView
            action={p.creation.action}
            initial={p.creation.initial}
            choices={p.creation.choices}
            project={p.creation.projectId}
            requestWorkspace={p.requestWorkspace}
            workOrderWorkspace={p.workOrderWorkspace}
            handoverWorkspace={p.handoverWorkspace}
            planWorkspace={p.planWorkspace}
            phoneCreation
          />
        </main>
      ) : (
        <ExecutionView {...p} />
      );
    case 'project_execution_members':
    case 'execution_plans':
    case 'work_packages':
    case 'project_milestones':
    case 'project_tasks':
    case 'inventory_lots':
    case 'inventory_lot_costs':
    case 'inventory_movements':
    case 'inventory_counts':
    case 'material_issue_request_items':
    case 'task_dependencies':
    case 'subcontractor_work_order_costs':
    case 'work_measurement_costs':
    case 'project_execution_events':
    case 'execution_plan_revisions':
    case 'inventory_locations':
    case 'material_issue_requests':
    case 'inventory_transactions':
    case 'vendor_execution_profiles':
    case 'subcontractor_work_orders':
    case 'work_measurements':
    case 'inspection_templates':
    case 'project_inspections':
    case 'project_snags':
    case 'handover_templates':
    case 'handover_records':
      return p.row ? (
        <RecordView
          {...p}
          actions={
            name === 'inventory_transactions' &&
            operationStockUuidSchema.safeParse(p.row.id).success &&
            operationStockKindSchema.safeParse(p.row.kind).success ? (
              <nav className="bos-inline-actions" aria-label="Record actions">
                <Link
                  className="bos-btn bos-btn-secondary"
                  href={
                    '/dashboard/operations/documents/' +
                    (p.row.kind === 'issue_to_site'
                      ? 'material_issue'
                      : 'inventory_movement') +
                    '/' +
                    p.row.id +
                    '/preview'
                  }
                >
                  Preview document
                </Link>
                <Link
                  className="bos-btn bos-btn-secondary"
                  href={
                    '/dashboard/operations/documents/' +
                    (p.row.kind === 'issue_to_site'
                      ? 'material_issue'
                      : 'inventory_movement') +
                    '/' +
                    p.row.id +
                    '/pdf'
                  }
                >
                  Download PDF
                </Link>
              </nav>
            ) : name === 'project_milestones' &&
              p.milestoneProgress === true ? (
              <nav className="bos-inline-actions" aria-label="Record actions">
                <Link
                  className="bos-btn bos-btn-secondary capitalize"
                  href={`/dashboard/operations/command/milestone_progress?id=${p.row.id}&project=${p.row.project_id}`}
                >
                  Update milestone
                </Link>
              </nav>
            ) : name === 'project_tasks' &&
              (p.actions?.siteNote === true ||
                p.actions?.taskProgress === true) ? (
              <nav className="bos-inline-actions" aria-label="Record actions">
                {p.actions?.taskProgress === true && (
                  <Link
                    className="bos-btn bos-btn-secondary capitalize"
                    href={`/dashboard/operations/command/task_progress?id=${p.row.id}&project=${p.row.project_id}`}
                  >
                    Update task progress
                  </Link>
                )}
                {p.actions?.siteNote === true && (
                  <Link
                    className="bos-btn bos-btn-secondary capitalize"
                    href={`/dashboard/operations/command/site_note?id=${p.row.id}&project=${p.row.project_id}`}
                  >
                    Add site note
                  </Link>
                )}
              </nav>
            ) : undefined
          }
        />
      ) : (
        <RegisterView
          {...p}
          createActions={
            name === 'inventory_transactions' && Array.isArray(p.actions?.stock)
              ? [...new Set(p.actions.stock)]
                  .filter(
                    (action) =>
                      operationStockActionSchema.safeParse(action).success,
                  )
                  .map((action) => [action, operationDefinitions[action]])
              : name === 'project_snags' &&
                  p.actions?.snag?.includes('snag_create')
                ? [['snag_create', operationDefinitions.snag_create]]
                : p.createActions
          }
        />
      );
    case 'employees':
      return <EmployeeWorkspace {...p} savedView canRecordSalary={false} />;
    case 'orders':
      return (
        <OrdersView
          orders={p.orders}
          params={Object.fromEntries(new URL(url).searchParams)}
          filterDraft={viewState?.directory}
        />
      );
    case 'rates':
      return <RatesView rates={p.rates} canManagePrice={false} />;
    case 'ratecard':
      return (
        <div className="execution-workspace">
          <BoqRateCard {...p} canEdit={false} />
        </div>
      );
    case 'marketplace':
      return (
        <LocalMarketplace catalog={p} url={url} draft={viewState?.directory} />
      );
    case 'packages':
    case 'shared':
    case 'quotations':
      return (
        <div className="qs-layout qs-unified-workspace">
          <main className="qs-main" id="main-content" tabIndex={-1}>
            {name === 'packages' ? (
              <PackageLibrary
                {...p}
                canManage={false}
                initialView={viewState?.packages}
                onViewChange={(packages) => remember(url, { packages })}
              />
            ) : (
              <LocalQuotationDirectory data={p} draft={viewState?.directory} />
            )}
          </main>
        </div>
      );
    case 'dashboard':
      return <CommandCentre {...p} />;
    case 'leads':
      return (
        <>
          <PendingLeads owner={root.dataset.editorOwner} />
          <LeadsWorkspace
            {...p}
            asOf={new Date(verified).toISOString()}
            activityPanel={
              p.params.activity ? (
                Array.isArray(p.scheduled) ? (
                  <>
                    <p role="status">
                      Saved schedule. Changes need server confirmation.
                    </p>
                    <LeadActivityQueue
                      items={p.scheduled}
                      total={p.activityTotal}
                      nextHref={p.activityNext}
                      device
                      canManageFollowups={p.canFollowUp === true}
                      canManageVisits={p.canVisit === true}
                    />
                  </>
                ) : (
                  <p role="status">
                    Schedule unavailable. Sync Leads to check for current
                    activities.
                  </p>
                )
              ) : null
            }
          />
        </>
      );
    case 'sites': {
      const checks = path.endsWith('/checks');
      return (
        <main className="pv2-page" id="main-content">
          <nav className="pv2-crumb" aria-label="Breadcrumb">
            <Link href="/dashboard/projects">Projects</Link>
            <span>›</span>
            <Link href={'/dashboard/projects/' + p.project.id}>
              {p.project.name}
            </Link>
            <span>›</span>
            <strong>{checks ? 'Checks' : 'Site reports'}</strong>
          </nav>
          <section className="pv2-view">
            {checks ? <Checks d={p} /> : <Execution d={p} />}
          </section>
        </main>
      );
    }
    case 'projects':
      return (
        <ProjectsDirectory
          {...p}
          initialView={viewState}
          remember={(values) => remember(url, values)}
        />
      );
    case 'boq':
      return (
        <div className="execution-workspace">
          <BoqWorkspace
            {...p}
            bundledUrl={url}
            initialMode={path.endsWith('/new') ? 'new' : p.initialMode}
          />
        </div>
      );
    case 'cutlist': {
      const [id, tool] = path.split('/').slice(4);
      const source =
        new URL(url).searchParams.get(id === 'new' ? 'source' : 'project') ??
        '';
      if (
        (id === 'new' || source) &&
        (!p.canCreate || (source && !p.choices?.some((c) => c.id === source)))
      ) {
        return (
          <p role="alert">
            This interior lead or project is unavailable in the saved workspace.
          </p>
        );
      }
      if (!tool && ['cutlist', 'hardware', 'boards', 'labels'].includes(id))
        return (
          <div className="execution-workspace">
            <InteriorWorkspaceHome
              projects={p.projects}
              canCreate={p.canCreate}
              tool={id}
            />
          </div>
        );
      const project = p.projects.find((x) => x.id === id);
      return (
        <div className="execution-workspace">
          {id === 'new' || source ? (
            <InteriorNewProject
              choices={p.choices}
              defaults={p.defaults}
              initialChoice={source}
              bundledDraft={cutlistDraft(new URL(url))}
            />
          ) : id === 'settings' ? (
            <InteriorCutlistSettings
              bundled
              initialOptions={p.defaults}
              canEdit={p.canEdit}
            />
          ) : project ? (
            <InteriorProjectEditor
              key={project.id + ':' + project.version}
              bundled
              project={project}
              choices={p.choices}
              companyDefaults={p.defaults}
              org={p.org}
              canEdit={p.canEdit}
              tool={tool}
            />
          ) : (
            <InteriorBoqHome {...p} />
          )}
        </div>
      );
    }
    case 'settings': {
      const settingsUrl = new URL(url);
      const notifications =
        p.notificationSettings?.owner === root.dataset.editorOwner
          ? p.notificationSettings
          : undefined;
      const sections = notifications
        ? p.sections.map((section) => ({
            ...section,
            cards: section.cards.map((card) =>
              card.href === '/dashboard/notifications/preferences'
                ? { ...card, href: '/dashboard/settings?tab=preferences' }
                : card,
            ),
          }))
        : p.sections;
      const tab = settingsUrl.searchParams.get('tab');
      const grant = companySettingsAccessSchema.safeParse(
        p.companySettingsAccess,
      );
      if (!companySettingsRoute(settingsUrl))
        return (
          <main id="main-content" className="us-shell">
            <p role="status">
              This Settings route is unavailable. Reopen Settings from the saved
              workspace.
            </p>
          </main>
        );
      if (tab) {
        const editorTab = [
          'company',
          'branding',
          'invoice',
          'payments',
        ].includes(tab);
        const retainedSection =
          grant.success &&
          grant.data.complete &&
          grant.data.readSections.some(
            (section) => companySettingsSectionTab(section) === tab,
          );
        const allowedCard = sections.some((section) =>
          section.cards.some(
            (card) =>
              card.href?.split('#')[0] === '/dashboard/settings?tab=' + tab,
          ),
        );
        const legacyWorkflow =
          tab === 'payments' &&
          !grant.success &&
          allowedCard &&
          p.workflowSettings;
        const allowed = editorTab
          ? retainedSection || legacyWorkflow
          : allowedCard;
        return (
          <main id="main-content" className="us-shell">
            <SettingsHeading tab={tab} />
            {allowed && (tab !== 'preferences' || p.preferences) ? (
              retainedSection && editorTab ? (
                <CompanySettingsWorkspace {...p} tab={tab} />
              ) : legacyWorkflow ? (
                <div className="wf-shell" id="company-payment-stages">
                  <p>
                    These saved workflow defaults are available for review. Sync
                    Settings to prepare a new versioned change.
                  </p>
                  <ConstructionPaymentDefaults
                    {...p.workflowSettings}
                    canEdit={false}
                    bundledPreparation
                  />
                  <CompanySettingsLegacyWorkflows />
                </div>
              ) : (
                <>
                  <SettingsDetail tab={tab} preferences={p.preferences} />
                  {tab === 'preferences' && notifications && (
                    <PhonePreferencesPanel
                      key={notifications.owner + ':' + notifications.version}
                      source={notifications}
                    />
                  )}
                </>
              )
            ) : (
              <p role="status">
                This setting is unavailable. Sync Settings to refresh your
                access.
              </p>
            )}
          </main>
        );
      }
      return (
        <main id="main-content" className="us-shell">
          <SettingsHome
            {...p}
            sections={sections}
            initialSearch={viewState?.search}
            remember={(search) => remember(url, { search })}
          />
          <CompanySettingsWorkspace {...p} />
        </main>
      );
    }
    case 'salaries':
      return (
        <FinanceOverview
          {...p}
          period={new URL(url).searchParams.get('period') || p.period}
          salary={
            p.canPayments === true && p.ledger ? (
              <>
                <p className="fw-muted">
                  Saved ledger · Other months and payment actions require the
                  online workspace.
                </p>
                <SalaryView
                  selected={p.ledger.selected}
                  rows={p.ledger.rows}
                  initial={{
                    search: viewState?.search ?? '',
                    filter: viewState?.filter ?? 'all',
                  }}
                  remember={(value) => remember(url, value)}
                />
              </>
            ) : (
              <p role="alert">Salary access requires payment permissions.</p>
            )
          }
        />
      );
    case 'payments':
      return (
        <FinanceOverview
          {...p}
          period={new URL(url).searchParams.get('period') || p.period}
          payments={
            <div className="fw-payment-workspace">
              <ReceiptView {...p.ledger} />
              {p.ledger.selected &&
                p.ledger.methods?.length > 0 &&
                p.ledger.draftContractIds?.includes(p.ledger.selected) && (
                  <ReceiptDrafts
                    key={p.ledger.selected}
                    selected={p.ledger.selected}
                    methods={p.ledger.methods}
                  />
                )}
            </div>
          }
        />
      );
    case 'gst':
      return (
        <FinanceOverview
          {...p}
          {...savedGstWindow(p, new URL(url).searchParams)}
          period={new URL(url).searchParams.get('period') || p.period}
        />
      );
    case 'finance':
    case 'expenses': {
      const params = new URL(url).searchParams;
      if (path === '/dashboard/billing/new') {
        const target = new URL(url);
        const draft = billDraft(target);
        const purchase = name === 'expenses';
        if (
          !p.canCreate ||
          !p.billEditor?.profile ||
          !hasPhone() ||
          (target.hash && !draft) ||
          params.get('kind') !== (purchase ? 'purchase_bill' : 'sales_invoice')
        )
          return (
            <p role="alert">
              This billing form is unavailable. Check permissions and saved
              workspace data.
            </p>
          );
        const { profile, standard, choices, customers } = p.billEditor;
        return (
          <div className="finance-document-workspace">
            {purchase ? (
              <main
                id="main-content"
                className="mx-auto max-w-7xl space-y-5 px-4 py-8 text-slate-900 sm:px-7"
              >
                <Link
                  href="/dashboard/finance"
                  className="text-sm text-slate-500"
                >
                  ← Finance
                </Link>
                <h1 className="text-2xl font-extrabold">
                  Supplier purchase bill
                </h1>
                <DocumentEditor
                  bundledDraft={draft}
                  profile={profile}
                  standard={standard}
                  requestedKind="purchase_bill"
                />
              </main>
            ) : (
              <PremiumSalesInvoice
                bundledDraft={draft}
                profile={profile}
                standard={standard}
                choices={choices}
                customers={customers}
                customerAccess
                existing={null}
                stageContext={null}
                existingCustomerId={null}
                existingWonLeadId={null}
                initialLead=""
                canCreateProject={false}
                ownerCanAllowPartial={false}
              />
            )}
          </div>
        );
      }
      const register = filterFinanceRegister(
        { ...p, acceptedOrders: p.acceptedOrders ?? [] },
        { period: params.get('period'), q: params.get('q') },
      );
      return <FinanceOverview {...p} {...register} />;
    }
    case 'reports': {
      if (path.startsWith('/dashboard/reports/snapshots/')) {
        const id = path.split('/').pop();
        const item = p.saved.find((entry) => entry.id === id);
        const snapshot = item?.snapshot;
        if (
          !p.canExport ||
          !snapshot ||
          !p.allowedKinds.includes(item.kind) ||
          snapshot.id !== id ||
          snapshot.kind !== item.kind ||
          snapshot.created_at !== item.createdAt
        )
          return (
            <main className="bos-page">
              <p role="status">
                This report is unavailable on this phone. Reconnect to check
                access and download the full report.
              </p>
              <Link href="/dashboard/reports">Back to reports</Link>
            </main>
          );
        const exportReport = (format) => {
          if (active !== url || location.href !== url || !guardActive()) return;
          if (format === 'print')
            window.BusinessSyncSettings.postMessage('print');
          else
            window.BusinessReportExport.postMessage(
              JSON.stringify({
                id,
                version: pages.get(url).version,
                csv: snapshotCsv(snapshot.data.rows),
              }),
            );
        };
        return (
          <SnapshotView
            snapshot={snapshot}
            localActions={
              <>
                <button
                  type="button"
                  className="bos-btn bos-btn-secondary"
                  disabled={!window.BusinessSyncSettings}
                  onClick={() => exportReport('print')}
                >
                  Print or save PDF
                </button>
                <button
                  type="button"
                  className="bos-btn bos-btn-primary"
                  disabled={!window.BusinessReportExport}
                  onClick={() => exportReport('csv')}
                >
                  Download CSV
                </button>
              </>
            }
          />
        );
      }
      const params = new URL(url).searchParams;
      const filtered = savedReportFilters(p, Object.fromEntries(params));
      if (!filtered)
        return (
          <p role="status">
            This report selection is unavailable.{' '}
            <Link href="/dashboard/reports">Return to reports</Link>
          </p>
        );
      return <ReportOverview {...p} {...filtered} canExport={false} bundled />;
    }
    case 'whatsapp':
      return (
        <main id="main-content" tabIndex={-1}>
          <WhatsAppHub
            {...p}
            initialContactId={query.get('contactId') ?? ''}
            initialConnectionId={query.get('connectionId') ?? ''}
            initialWaId={query.get('waId') ?? ''}
            initialTab={query.get('tab') === 'calling' ? 'calling' : 'inbox'}
            settingsPanel={null}
          />
        </main>
      );
  }
}
import { Activity } from 'react';
import { flushSync } from 'react-dom';
const app = createRoot(root);
const pages = new Map();
const scroll = new Map();
const instances = new Map();
let navigationNotice;
function clearNavigationNotice() {
  navigationNotice?.remove();
  navigationNotice = undefined;
}
function showNavigationNotice(message) {
  clearNavigationNotice();
  navigationNotice = document.createElement('p');
  navigationNotice.setAttribute('role', 'status');
  navigationNotice.className = 'device-navigation-notice';
  navigationNotice.textContent = message;
  root.after(navigationNotice);
}
const guardActive = watchAccess(
  () => pages.get(active),
  () => {
    pages.clear();
    scroll.clear();
    instances.clear();
    clearNavigationNotice();
    app.unmount();
    showLock(root);
  },
);
let active = location.href;
let saveTimer;
function billDraft(url) {
  if (
    url.pathname !== '/dashboard/billing/new' ||
    !['?kind=sales_invoice', '?kind=purchase_bill'].includes(url.search)
  )
    return '';
  return (
    /^#bill-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.exec(
      url.hash,
    )?.[1] ?? ''
  );
}
function leadSchedule(url) {
  return (
    url.pathname === '/dashboard/crm/leads' &&
    url.hash === '#lead-activities' &&
    ['followups', 'visits'].includes(url.searchParams.get('activity'))
  );
}
function cutlistDraft(url) {
  if (url.pathname !== '/dashboard/execution/cutlist/new' || url.search)
    return '';
  return (
    /^#local-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.exec(
      url.hash,
    )?.[1] ?? ''
  );
}
const bridge = window.BusinessModules;
function persist() {
  clearTimeout(saveTimer);
  const entry = pages.get(active);
  if (
    !entry?.version ||
    !bridge ||
    !initial.persistViews ||
    !remaining(entry, Date.now())
  )
    return;
  const { search = '', filter = 'all' } = entry.viewState ?? {};
  bridge.postMessage(
    JSON.stringify({
      url: active,
      remember: true,
      version: entry.version,
      y: Math.round(window.scrollY),
      search,
      filter,
      directory: entry.viewState?.directory,
      packages: entry.viewState?.packages,
    }),
  );
}
function remember(url, values) {
  const entry = pages.get(url);
  if (url !== active || !entry) return;
  entry.viewState = { ...entry.viewState, ...values };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 250);
}
function render(url, data, { review = false, remount = false } = {}) {
  if (pages.has(active)) scroll.set(active, window.scrollY);
  active = url;
  pages.delete(url);
  pages.set(url, data);
  if (remount) instances.set(url, (instances.get(url) ?? 0) + 1);
  // Keep recent forms mounted. Never retain a previous permission set on navigation.
  // Explicit review changes only the active form. Hidden entries must still
  // pass the existing native read and lease checks before later navigation.
  if (!review) {
    const evicted = evictionKeys(
      pages,
      data,
      navigator.deviceMemory,
      Date.now(),
    );
    for (const key of evicted) {
      pages.delete(key);
      scroll.delete(key);
      instances.delete(key);
    }
  }
  if (!guardActive()) return;
  const { shell } = data;
  flushSync(() =>
    app.render(
      <CompanyNavigationProvider navigation={shell.navigation}>
        <PhoneSync key={root.dataset.editorOwner} />
        <OwnerShell {...shell}>
          {[...pages].map(([key, value]) => (
            <Activity
              key={key + ':' + (instances.get(key) ?? 0)}
              mode={key === active ? 'visible' : 'hidden'}
            >
              <Screen data={value} url={key} path={new URL(key).pathname} />
            </Activity>
          ))}
        </OwnerShell>
      </CompanyNavigationProvider>,
    ),
  );
  const position = scroll.get(active) ?? data.viewState?.y;
  if (position == null && leadSchedule(new URL(active)))
    document.querySelector('#lead-activities:not([hidden])')?.scrollIntoView();
  else window.scrollTo(0, position ?? 0);
}
render(active, initial);
if (initial.persistViews && initial.module !== 'whatsapp') {
  window.addEventListener('input', (event) => {
    const form = event.target.form;
    if (!form || form.method !== 'get') return;
    const name = pages.get(active)?.module;
    const catalog = form.matches('form[action="/dashboard/marketplace"]');
    const orders = form.matches('form[action="/dashboard/marketplace/orders"]');
    const quotes = form.matches('form.qs-quotes-filters');
    let field;
    if (name === 'marketplace' && catalog) field = 'industry';
    else if (name === 'orders' && orders) field = 'status';
    else if (name === 'quotations' && quotes) field = 'status';
    else return;
    const query = form.elements.namedItem('q');
    const choice = form.elements.namedItem(field);
    if (!(query instanceof HTMLInputElement)) return;
    if (!(choice instanceof HTMLSelectElement)) return;
    remember(active, {
      directory: { query: query.value, choice: choice.value },
    });
  });
  window.addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) persist();
  });
  window.addEventListener('scroll', () => remember(active, {}), {
    passive: true,
  });
}
if (bridge && initial.module !== 'whatsapp') {
  history.scrollRestoration = 'manual';
  let waiting;
  let navigationSerial = 0;
  function scheduleSelection(entry, target) {
    if (
      !target ||
      entry?.module !== 'project-workspaces:' + target.projectId ||
      entry.props?.id !== target.projectId ||
      entry.props?.data?.project?.id !== target.projectId
    )
      return null;
    const index = projectScheduleIndex({
      projectId: target.projectId,
      organizationId: entry.props.data.org,
      access: entry.props.scheduleAccess,
      sources: entry.props.scheduleSources,
    });
    const selected = selectProjectSchedule(index, target);
    return selected &&
      selected.target.version === target.version &&
      sameProjectScheduleTarget(selected.target, target)
      ? selected
      : null;
  }
  function gateSelection(entry, projectId) {
    if (
      entry?.module !== 'project-workspaces:' + projectId ||
      entry.props?.id !== projectId ||
      entry.props?.data?.project?.id !== projectId
    )
      return null;
    return projectGateSelection({
      projectId,
      organizationId: entry.props.data.org,
      access: entry.props.gateAccess,
    });
  }
  function lifecycleSelection(entry, projectId, target) {
    if (
      !target ||
      entry?.module !== 'project-workspaces:' + projectId ||
      entry.props?.id !== projectId ||
      entry.props?.data?.project?.id !== projectId
    )
      return null;
    const index = projectStageLifecycleIndex({
      projectId,
      organizationId: entry.props.data.org,
      access: entry.props.lifecycleAccess,
      sources: entry.props.lifecycleSources,
    });
    const selected = selectProjectStageLifecycle(
      index,
      projectId,
      target.stageId,
    );
    return selected && sameProjectStageLifecycleTarget(selected.target, target)
      ? selected
      : null;
  }
  function marketplaceRequestSelection(
    entry,
    projectId,
    target,
    retainedRead = false,
  ) {
    if (
      !target ||
      entry?.module !== 'project-workspaces:' + projectId ||
      entry.props?.id !== projectId ||
      entry.props?.data?.project?.id !== projectId
    )
      return null;
    const index = projectMarketplaceRequestIndex({
      projectId,
      organizationId: entry.props.data.org,
      access: entry.props.marketplaceRequestAccess,
      sources: entry.props.marketplaceRequestSources,
      offers: entry.props.marketplaceRequestOffers,
      reason: entry.props.marketplaceRequestReason,
    });
    const selected = selectProjectMarketplaceRequest(
      index,
      projectId,
      target.materialId,
    );
    if (selected)
      return sameProjectMarketplaceRequestTarget(selected.target, target)
        ? selected
        : null;
    // Accepted or removed demand is absent from requestable sources. An
    // unchanged, explicitly reviewed project may still read its retained
    // native copy; native flags remain the only authority for another write.
    return retainedRead &&
      projectMarketplaceRequestTargetSchema.safeParse(target).success
      ? { target, retained: true }
      : null;
  }
  function materialTransitionSelection(
    entry,
    projectId,
    target,
    retainedRead = false,
  ) {
    if (
      !target ||
      entry?.module !== 'project-workspaces:' + projectId ||
      entry.props?.id !== projectId ||
      entry.props?.data?.project?.id !== projectId
    )
      return null;
    const index = projectMaterialTransitionIndex({
      projectId,
      organizationId: entry.props.data.org,
      access: entry.props.materialTransitionAccess,
      sources: entry.props.materialTransitionSources,
      policy: entry.props.materialTransitionPolicy,
      reason: entry.props.materialTransitionReason,
    });
    const selected = selectProjectMaterialTransition(
      index,
      projectId,
      target.materialId,
    );
    if (selected)
      return sameProjectMaterialTransitionTarget(selected.target, target)
        ? selected
        : null;
    // Received or removed material can leave the current transition sources. An
    // unchanged, explicitly reviewed project may still read its retained
    // native copy; native flags remain the only authority for another write.
    return retainedRead &&
      projectMaterialTransitionTargetSchema.safeParse(target).success
      ? { target, retained: true }
      : null;
  }
  function procurementSelection(entry, identity, target, retainedRead = false) {
    if (
      !projectProcurementIdentitySchema.safeParse(identity).success ||
      !projectProcurementTargetBelongs(identity, target) ||
      entry?.module !== 'project-workspaces:' + identity.projectId ||
      entry.props?.id !== identity.projectId ||
      entry.props?.data?.project?.id !== identity.projectId
    )
      return null;
    const index = projectProcurementIndex({
      projectId: identity.projectId,
      organizationId: entry.props.data.org,
      materialOrderPermissionAccess: entry.props.materialOrderPermissionAccess,
      materialOrderPermissionSource: entry.props.materialOrderPermissionSource,
      materialOrderPermissionMembers:
        entry.props.materialOrderPermissionMembers,
      materialOrderPermissionReason: entry.props.materialOrderPermissionReason,
      materialCashAccess: entry.props.materialCashAccess,
      materialCashSources: entry.props.materialCashSources,
      materialCashPolicy: entry.props.materialCashPolicy,
      materialCashReason: entry.props.materialCashReason,
    });
    const selected = selectProjectProcurement(index, identity);
    if (selected)
      return sameProjectProcurementTarget(
        identity.operation,
        selected.target,
        target,
      )
        ? selected
        : null;
    // Completed, paid or removed material may still have an original receipt.
    // This fallback grants inspection only; native flags govern another write.
    return retainedRead ? { target, retained: true } : null;
  }
  function requestSelection(entry, request, retainedRead = false) {
    const index = operationRequestContext(entry);
    if (
      !index ||
      !index.access.view ||
      !index.access.complete ||
      index.projectId !== request.projectId ||
      index.organizationId !== request.organizationId ||
      !operationRequestTargetSchema.safeParse(request.target).success ||
      request.target.requestId !== request.requestId ||
      !operationRequestReviewUrl(
        active,
        request.operation,
        request.projectId,
        request.requestId,
      ) ||
      (entry.module === 'material_issue_requests'
        ? entry.props?.row?.id !== request.requestId ||
          entry.props?.row?.project_id !== request.projectId
        : entry.module !==
            'operation-request-workspaces:' + request.projectId ||
          entry.props.action !== request.operation ||
          entry.props.requestId !== request.requestId)
    )
      return null;
    const selected = selectOperationRequest(
      index,
      request.operation,
      request.requestId,
    );
    if (selected)
      return sameOperationRequestTarget(selected.source.target, request.target)
        ? selected
        : null;
    return retainedRead ? { target: request.target, retained: true } : null;
  }
  function workOrderSelection(entry, request, retainedRead = false) {
    const index = operationWorkOrderContext(entry);
    if (
      !index ||
      !index.access.view ||
      !index.access.complete ||
      index.projectId !== request.projectId ||
      index.organizationId !== request.organizationId ||
      !operationWorkOrderTargetSchema.safeParse(request.target).success ||
      request.target.targetId !== request.targetId ||
      !operationWorkOrderReviewUrl(
        active,
        request.operation,
        request.projectId,
        request.targetId,
      ) ||
      (['subcontractor_work_orders', 'work_measurements'].includes(entry.module)
        ? entry.props?.row?.id !== request.targetId ||
          entry.props?.row?.project_id !== request.projectId
        : entry.module !==
            'operation-work-order-workspaces:' + request.projectId ||
          entry.props.action !== request.operation ||
          entry.props.targetId !== request.targetId)
    )
      return null;
    const selected = selectOperationWorkOrder(
      index,
      request.operation,
      request.targetId,
    );
    if (selected)
      return sameOperationWorkOrderTarget(
        selected.source.target,
        request.target,
      )
        ? selected
        : null;
    return retainedRead ? { target: request.target, retained: true } : null;
  }
  function handoverSelection(entry, request, retainedRead = false) {
    const index = operationHandoverContext(entry);
    if (
      !index ||
      !index.access.view ||
      !index.access.complete ||
      index.projectId !== request.projectId ||
      index.organizationId !== request.organizationId ||
      !operationHandoverTargetSchema.safeParse(request.target).success ||
      (request.operation === 'handover_create'
        ? request.target.handoverId !== null ||
          request.target.planId !== request.recordId
        : request.target.handoverId !== request.recordId) ||
      !operationHandoverReviewUrl(
        active,
        request.operation,
        request.projectId,
        request.recordId,
      ) ||
      (entry.module === 'handover_records'
        ? entry.props?.row?.id !== request.recordId ||
          entry.props?.row?.project_id !== request.projectId
        : entry.module !==
            'operation-handover-workspaces:' + request.projectId ||
          entry.props.action !== request.operation ||
          entry.props.recordId !== request.recordId)
    )
      return null;
    const selected = selectOperationHandover(
      index,
      request.operation,
      request.recordId,
    );
    if (selected)
      return sameOperationHandoverTarget(selected.source.target, request.target)
        ? selected
        : null;
    return retainedRead ? { target: request.target, retained: true } : null;
  }
  function planSelection(entry, request, retainedRead = false) {
    const index = operationPlanContext(entry);
    const identity = {
      operation: request.operation,
      projectId: request.projectId,
      recordId: request.recordId,
    };
    const detailModule =
      request.operation === 'plan_revise' || request.operation === 'plan_status'
        ? 'execution_plans'
        : request.operation === 'plan_approve' ||
            request.operation === 'plan_refresh'
          ? 'execution_plan_revisions'
          : null;
    if (
      !index ||
      !index.access.view ||
      !index.access.complete ||
      index.projectId !== request.projectId ||
      index.organizationId !== request.organizationId ||
      !operationPlanTargetSchema.safeParse(request.target).success ||
      !operationPlanTargetBelongs(identity, request.target) ||
      !operationPlanReviewUrl(
        active,
        request.operation,
        request.projectId,
        request.recordId,
      ) ||
      (detailModule !== null && entry.module === detailModule
        ? entry.props?.row?.id !== request.recordId ||
          entry.props?.row?.project_id !== request.projectId
        : entry.module !== 'operation-plan-workspaces:' + request.projectId ||
          entry.props.action !== request.operation ||
          entry.props.recordId !== request.recordId)
    )
      return null;
    const selected = selectOperationPlan(
      index,
      request.operation,
      request.recordId,
    );
    if (selected)
      return sameOperationPlanTarget(selected.source.target, request.target)
        ? selected
        : null;
    return retainedRead ? { target: request.target, retained: true } : null;
  }
  function stockSelection(entry, request) {
    const index = operationStockContext(entry),
      identity = operationStockIdentitySchema.safeParse({
        operation: request.operation,
        projectId: request.projectId,
        mode: request.mode,
        recordId: request.recordId,
      });
    if (
      !identity.success ||
      !index?.access.view ||
      index.projectId !== request.projectId ||
      index.organizationId !== request.organizationId ||
      (request.target !== null &&
        (!operationStockTargetSchema.safeParse(request.target).success ||
          request.target.selection.operation !== identity.data.operation)) ||
      !operationStockReviewUrl(active, identity.data)
    )
      return null;
    if (entry.module?.startsWith('operation-stock-balances:')) {
      const route = operationStockBalanceRoute(active);
      if (
        !route ||
        route.module !== entry.module ||
        route.projectId !== identity.data.projectId ||
        entry.props.projectId !== identity.data.projectId ||
        entry.props.actorId !== index.actorId ||
        entry.props.organizationId !== index.organizationId ||
        entry.props.canConsume !== true
      )
        return null;
    } else if (
      entry.module !== operationStockModule(identity.data.projectId) ||
      entry.props.action !== identity.data.operation ||
      !operationStockIdentitySchema.safeParse(entry.props.identity).success ||
      ['operation', 'projectId', 'mode', 'recordId'].some(
        (key) => entry.props.identity[key] !== identity.data[key],
      )
    )
      return null;
    return { identity: identity.data, index };
  }
  function inspectionSelection(entry, request) {
    const index = operationInspectionContext(entry),
      identity = operationInspectionIdentitySchema.safeParse({
        operation: request.operation,
        projectId: request.projectId,
        mode: request.mode,
        recordId: request.recordId,
      });
    if (
      !identity.success ||
      !index?.access.view ||
      index.projectId !== request.projectId ||
      index.organizationId !== request.organizationId ||
      (request.target !== null &&
        (!operationInspectionTargetSchema.safeParse(request.target).success ||
          !operationInspectionTargetBelongs(identity.data, request.target))) ||
      !operationInspectionReviewUrl(active, identity.data) ||
      (identity.data.mode === 'record' && entry.module === 'project_inspections'
        ? entry.props?.row?.id !== identity.data.recordId ||
          entry.props?.row?.project_id !== identity.data.projectId
        : entry.module !==
            'operation-inspection-workspaces:' + identity.data.projectId ||
          entry.props.action !== identity.data.operation ||
          !operationInspectionIdentitySchema.safeParse(entry.props.identity)
            .success ||
          ['operation', 'projectId', 'mode', 'recordId'].some(
            (key) => entry.props.identity[key] !== identity.data[key],
          ))
    )
      return null;
    return { identity: identity.data, index };
  }
  function snagSelection(entry, request) {
    const index = operationSnagContext(entry),
      identity = operationSnagIdentitySchema.safeParse({
        operation: request.operation,
        projectId: request.projectId,
        mode: request.mode,
        recordId: request.recordId,
      });
    if (
      !identity.success ||
      !index?.access.view ||
      index.projectId !== request.projectId ||
      index.organizationId !== request.organizationId ||
      (request.target !== null &&
        (!operationSnagTargetSchema.safeParse(request.target).success ||
          !operationSnagTargetBelongs(identity.data, request.target))) ||
      !operationSnagReviewUrl(active, identity.data) ||
      (identity.data.mode === 'record' && entry.module === 'project_snags'
        ? entry.props?.row?.id !== identity.data.recordId ||
          entry.props?.row?.project_id !== identity.data.projectId
        : entry.module !==
            'operation-snag-workspaces:' + identity.data.projectId ||
          entry.props.action !== identity.data.operation ||
          !operationSnagIdentitySchema.safeParse(entry.props.identity)
            .success ||
          ['operation', 'projectId', 'mode', 'recordId'].some(
            (key) => entry.props.identity[key] !== identity.data[key],
          ))
    )
      return null;
    return { identity: identity.data, index };
  }
  function structureSelection(entry, request, retainedRead = false) {
    const index = operationStructureContext(entry);
    const identity = operationStructureIdentitySchema.safeParse({
      operation: request.operation,
      projectId: request.projectId,
      planId: request.planId,
      mode: request.mode,
      recordId: request.recordId,
    });
    const entity = structureEntities[request.operation];
    if (
      !identity.success ||
      !index ||
      !index.access.view ||
      (!index.access.complete && !retainedRead) ||
      index.entity !== entity ||
      index.projectId !== identity.data.projectId ||
      index.organizationId !== request.organizationId ||
      !operationStructureTargetSchema.safeParse(request.target).success ||
      !operationStructureTargetBelongs(identity.data, request.target) ||
      !operationStructureReviewUrl(active, identity.data) ||
      (identity.data.mode === 'record' && entry.module === entity
        ? entry.props?.row?.id !== identity.data.recordId ||
          entry.props?.row?.project_id !== identity.data.projectId ||
          entry.props?.row?.plan_id !== identity.data.planId
        : entry.module !==
            'operation-structure-workspaces:' +
              entity +
              ':' +
              identity.data.projectId ||
          entry.props.action !== identity.data.operation ||
          !operationStructureIdentitySchema.safeParse(entry.props.identity)
            .success ||
          ['operation', 'projectId', 'planId', 'mode', 'recordId'].some(
            (key) => entry.props.identity[key] !== identity.data[key],
          ))
    )
      return null;
    const selected = selectOperationStructure(index, identity.data);
    if (selected)
      return sameOperationStructureTarget(
        selected.source.target,
        request.target,
      )
        ? selected
        : null;
    return retainedRead ? { target: request.target, retained: true } : null;
  }
  function stageQcSelection(entry, projectId, target, retainedRead = false) {
    if (
      !target ||
      entry?.module !== 'project-workspaces:' + projectId ||
      entry.props?.id !== projectId ||
      entry.props?.data?.project?.id !== projectId
    )
      return null;
    const index = projectStageQcIndex({
      projectId,
      organizationId: entry.props.data.org,
      access: entry.props.stageQcAccess,
      sources: entry.props.stageQcSources,
      photos: entry.props.stageQcPhotos,
      reason: entry.props.stageQcReason,
    });
    const selected = selectProjectStageQc(
      index,
      projectId,
      target.stageId,
      target.index,
    );
    if (selected)
      return sameProjectStageQcTarget(selected.target, target)
        ? selected
        : null;
    // A completed or removed check can leave the current QC inventory. Reading
    // its retained finding remains subject to current native project access;
    // no stale source or photograph can establish new submission authority.
    return retainedRead && projectStageQcTargetSchema.safeParse(target).success
      ? { target, retained: true }
      : null;
  }
  function stageFieldSelection(entry, projectId, target, retainedRead = false) {
    if (
      !target ||
      entry?.module !== 'project-workspaces:' + projectId ||
      entry.props?.id !== projectId ||
      entry.props?.data?.project?.id !== projectId
    )
      return null;
    const index = projectStageFieldIndex({
      projectId,
      organizationId: entry.props.data.org,
      access: entry.props.stageFieldAccess,
      sources: entry.props.stageFieldSources,
      photos: entry.props.stageFieldPhotos,
      reason: entry.props.stageFieldReason,
    });
    const selected = selectProjectStageField(
      index,
      projectId,
      target.stageId,
      target.kind,
      target.index,
    );
    if (selected)
      return sameProjectStageFieldTarget(selected.target, target)
        ? selected
        : null;
    // A removed field item can leave the current source inventory. Reading
    // its retained original remains subject to current native project access;
    // no stale source or photograph can establish new submission authority.
    return retainedRead &&
      projectStageFieldTargetSchema.safeParse(target).success
      ? { target, retained: true }
      : null;
  }
  function dailyReportSelection(
    entry,
    projectId,
    target,
    retainedRead = false,
  ) {
    if (
      !target ||
      entry?.module !== 'project-workspaces:' + projectId ||
      entry.props?.id !== projectId ||
      entry.props?.data?.project?.id !== projectId
    )
      return null;
    const index = projectDailyReportIndex({
      projectId,
      organizationId: entry.props.data.org,
      access: entry.props.dailyReportAccess,
      target: entry.props.dailyReportTarget,
      policy: entry.props.dailyReportPolicy,
      reason: entry.props.dailyReportReason,
      projectTitle: entry.props.dailyReportProjectTitle,
    });
    const selected = selectProjectDailyReport(index, projectId);
    if (selected)
      return sameProjectDailyReportTarget(selected.target, target)
        ? selected
        : null;
    // Closing execution does not erase an original report. Current native
    // project read access, rather than this old generation, governs recovery.
    return retainedRead &&
      projectDailyReportTargetSchema.safeParse(target).success
      ? { target, retained: true }
      : null;
  }
  function companySettingsSelection(
    entry,
    organizationId,
    target,
    retainedRead = false,
  ) {
    if (
      !companySettingsTargetSchema.safeParse(target).success ||
      entry?.module !== 'settings' ||
      entry.props?.organizationId !== organizationId
    )
      return null;
    const index = companySettingsIndex({
      organizationId,
      access: entry.props.companySettingsAccess,
      sources: entry.props.companySettingsSources,
      sourceIndex: entry.props.companySettingsSourceIndex,
      templates: entry.props.companySettingsTemplates,
      reason: entry.props.companySettingsReason,
    });
    if (
      !index.access?.complete ||
      !index.access.readSections.includes(target.section)
    )
      return null;
    const selected = selectCompanySettings(index, organizationId, target.key);
    if (selected)
      return sameCompanySettingsTarget(selected.target, target)
        ? selected
        : null;
    // Only a current section read grant can expose an original from a removed
    // source. This fallback supplies no editable source or submission capability.
    return retainedRead ? { target, retained: true } : null;
  }
  function navigate(
    url,
    pop,
    replace = false,
    resume = false,
    resumeVersion,
    review = null,
  ) {
    // Repeated taps must not queue the same encrypted read or restart its
    // fallback timer. Reviews, history traversal and resume still revalidate.
    if (
      !resume &&
      !review &&
      !pop &&
      waiting &&
      !waiting.resume &&
      !waiting.review &&
      !waiting.pop &&
      waiting.url === url &&
      waiting.replace === replace
    )
      return;
    if (!guardActive()) return;
    if (!resume) persist();
    clearNavigationNotice();
    waiting?.review?.complete(
      false,
      'Review was interrupted. The saved copy remains held.',
    );
    clearTimeout(waiting?.timer);
    const requestId = String(++navigationSerial);
    const cached = pages.get(url);
    const hold = () =>
      canHoldNavigation(
        { resume, review, pop, active, currentUrl: location.href },
        cached,
        Date.now(),
      );
    const fallback = (denied = false) => {
      if (waiting?.requestId !== requestId) return;
      clearTimeout(waiting.timer);
      waiting = null;
      if (!guardActive()) return;
      if (review) {
        review.complete(
          false,
          denied
            ? 'Current access could not be confirmed. The saved copy remains held.'
            : 'The current form did not respond. Your values remain available for review.',
        );
        if (denied) window.dispatchEvent(new Event('business-access-revoked'));
        return;
      }
      if (resume) {
        // Retain the view on timeout only when native confirms its version.
        // Changed or missing version evidence cannot retain stale permissions.
        if (
          denied ||
          typeof resumeVersion !== 'string' ||
          !resumeVersion ||
          resumeVersion !== pages.get(url)?.version
        )
          window.dispatchEvent(new Event('business-access-revoked'));
        return;
      }
      // A slow read is not authorization for the target. Keep only the
      // current authorized screen, without restarting its document.
      if (!denied && hold()) {
        showNavigationNotice(
          'Saved workspace is taking longer to open. Tap its link again to retry.',
        );
        return;
      }
      clearNavigationNotice();
      if (pop) location.reload();
      else if (replace) location.replace(url);
      else location.assign(url);
    };
    const slow = () => {
      if (waiting?.requestId !== requestId) return;
      if (!hold()) return fallback();
      if (!guardActive()) return;
      showNavigationNotice('Checking the saved workspace…');
      waiting.timer = setTimeout(fallback, 12000);
    };
    waiting = {
      url,
      requestId,
      pop,
      replace,
      resume,
      review,
      fallback,
      timer: setTimeout(slow, 3000),
    };
    const version =
      cached?.version &&
      remaining(cached, Date.now()) &&
      (!cached.retainedProjectBody || review)
        ? cached.version
        : undefined;
    bridge.postMessage(
      initial.navigationProtocol === 1
        ? JSON.stringify({ url, version, requestId })
        : version
          ? JSON.stringify({ url, version })
          : url,
    );
  }
  window.addEventListener('business-workspace-resume', (event) => {
    // A pending navigation already asks native for the latest authorized data.
    if (!waiting && guardActive())
      navigate(active, false, false, true, event.detail?.version);
  });
  window.addEventListener('business-operation-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !['milestone_progress', 'site_note', 'task_progress'].includes(
        request.action,
      ) ||
      entry?.module !==
        'operation-workspaces:' + request.action + ':' + request.id ||
      entry.props.action !== request.action ||
      entry.props.sourceId !== request.id ||
      entry.props.sourceVersion !== request.version
    )
      return;
    event.preventDefault();
    // A deliberate clean-copy review is the only path that replaces an
    // operation Activity. A grant refresh retains the original mounted token.
    navigate(active, false, false, false, undefined, {
      kind: 'operation',
      action: request.action,
      id: request.id,
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener('business-project-schedule-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !scheduleSelection(entry, request.target)
    )
      return;
    event.preventDefault();
    // The descriptor is refreshed without rotating the Project Activity. Its
    // caller may replace only the one durably saved inline editor it reviewed.
    navigate(active, false, false, false, undefined, {
      kind: 'project-schedule',
      target: { ...request.target },
      organizationId: entry.props.data.org,
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener('business-project-gate-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    const selected = request && gateSelection(entry, request.projectId);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      new URL(active).pathname !==
        '/dashboard/projects/' + request.projectId + '/labour' ||
      typeof request.complete !== 'function' ||
      !selected ||
      selected.organizationId !== request.organizationId ||
      selected.scope !== request.scope
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'project-gate',
      projectId: selected.projectId,
      organizationId: selected.organizationId,
      scope: selected.scope,
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener(
    'business-project-stage-lifecycle-review',
    (event) => {
      const request = event.detail;
      const entry = pages.get(active);
      if (
        waiting ||
        !guardActive() ||
        !request ||
        request.url !== active ||
        location.href !== active ||
        entry?.props?.data?.org !== request.organizationId ||
        typeof request.complete !== 'function' ||
        !lifecycleSelection(entry, request.projectId, request.target)
      )
        return;
      event.preventDefault();
      navigate(active, false, false, false, undefined, {
        kind: 'project-stage-lifecycle',
        projectId: request.projectId,
        organizationId: request.organizationId,
        target: { ...request.target },
        moduleVersion: entry.version,
        complete: request.complete,
      });
    },
  );
  window.addEventListener(
    'business-project-marketplace-request-review',
    (event) => {
      const request = event.detail;
      const entry = pages.get(active);
      if (
        waiting ||
        !guardActive() ||
        !request ||
        request.url !== active ||
        location.href !== active ||
        entry?.props?.data?.org !== request.organizationId ||
        typeof request.complete !== 'function' ||
        entry?.module !== 'project-workspaces:' + request.projectId ||
        entry.props?.id !== request.projectId ||
        entry.props?.data?.project?.id !== request.projectId ||
        !projectMarketplaceRequestTargetSchema.safeParse(request.target).success
      )
        return;
      event.preventDefault();
      navigate(active, false, false, false, undefined, {
        kind: 'project-marketplace-request',
        projectId: request.projectId,
        organizationId: request.organizationId,
        target: { ...request.target },
        moduleVersion: entry.version,
        complete: request.complete,
      });
    },
  );
  window.addEventListener(
    'business-project-material-transition-review',
    (event) => {
      const request = event.detail;
      const entry = pages.get(active);
      if (
        waiting ||
        !guardActive() ||
        !request ||
        request.url !== active ||
        location.href !== active ||
        entry?.props?.data?.org !== request.organizationId ||
        typeof request.complete !== 'function' ||
        entry?.module !== 'project-workspaces:' + request.projectId ||
        entry.props?.id !== request.projectId ||
        entry.props?.data?.project?.id !== request.projectId ||
        !projectMaterialTransitionTargetSchema.safeParse(request.target).success
      )
        return;
      event.preventDefault();
      navigate(active, false, false, false, undefined, {
        kind: 'project-material-transition',
        projectId: request.projectId,
        organizationId: request.organizationId,
        target: { ...request.target },
        moduleVersion: entry.version,
        complete: request.complete,
      });
    },
  );
  window.addEventListener('business-operation-request-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !requestSelection(entry, request, true)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-request',
      operation: request.operation,
      projectId: request.projectId,
      requestId: request.requestId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-operation-work-order-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !workOrderSelection(entry, request, true)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-work-order',
      operation: request.operation,
      projectId: request.projectId,
      targetId: request.targetId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-operation-handover-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !handoverSelection(entry, request, true)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-handover',
      operation: request.operation,
      projectId: request.projectId,
      recordId: request.recordId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-operation-plan-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !planSelection(entry, request, true)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-plan',
      operation: request.operation,
      projectId: request.projectId,
      recordId: request.recordId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-operation-stock-review', (event) => {
    const request = event.detail,
      entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !stockSelection(entry, request)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-stock',
      operation: request.operation,
      projectId: request.projectId,
      mode: request.mode,
      recordId: request.recordId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-operation-inspection-review', (event) => {
    const request = event.detail,
      entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !inspectionSelection(entry, request)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-inspection',
      operation: request.operation,
      projectId: request.projectId,
      mode: request.mode,
      recordId: request.recordId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-operation-snag-review', (event) => {
    const request = event.detail,
      entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !snagSelection(entry, request)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-snag',
      operation: request.operation,
      projectId: request.projectId,
      mode: request.mode,
      recordId: request.recordId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-operation-structure-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !structureSelection(entry, request, true)
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'operation-structure',
      operation: request.operation,
      projectId: request.projectId,
      planId: request.planId,
      mode: request.mode,
      recordId: request.recordId,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      module: entry.module,
      complete: request.complete,
    });
  });
  window.addEventListener('business-project-procurement-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    const identity = request && {
      operation: request.operation,
      projectId: request.projectId,
      recordId: request.recordId,
    };
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      entry?.props?.data?.org !== request.organizationId ||
      typeof request.complete !== 'function' ||
      !projectProcurementIdentitySchema.safeParse(identity).success ||
      !projectProcurementTargetBelongs(identity, request.target) ||
      entry?.module !== 'project-workspaces:' + identity.projectId ||
      entry.props?.id !== identity.projectId ||
      entry.props?.data?.project?.id !== identity.projectId
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'project-procurement',
      ...identity,
      organizationId: request.organizationId,
      target: structuredClone(request.target),
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener('business-project-stage-qc-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      entry?.props?.data?.org !== request.organizationId ||
      typeof request.complete !== 'function' ||
      entry?.module !== 'project-workspaces:' + request.projectId ||
      entry.props?.id !== request.projectId ||
      entry.props?.data?.project?.id !== request.projectId ||
      !projectStageQcTargetSchema.safeParse(request.target).success
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'project-stage-qc',
      projectId: request.projectId,
      organizationId: request.organizationId,
      target: { ...request.target },
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener('business-project-stage-field-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      entry?.props?.data?.org !== request.organizationId ||
      typeof request.complete !== 'function' ||
      entry?.module !== 'project-workspaces:' + request.projectId ||
      entry.props?.id !== request.projectId ||
      entry.props?.data?.project?.id !== request.projectId ||
      !projectStageFieldTargetSchema.safeParse(request.target).success
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'project-stage-field',
      projectId: request.projectId,
      organizationId: request.organizationId,
      target: { ...request.target },
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener('business-project-daily-report-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      entry?.props?.data?.org !== request.organizationId ||
      typeof request.complete !== 'function' ||
      entry?.module !== 'project-workspaces:' + request.projectId ||
      entry.props?.id !== request.projectId ||
      entry.props?.data?.project?.id !== request.projectId ||
      !projectDailyReportTargetSchema.safeParse(request.target).success
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'project-site-report',
      projectId: request.projectId,
      organizationId: request.organizationId,
      target: { ...request.target },
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener('business-company-settings-review', (event) => {
    const request = event.detail;
    const entry = pages.get(active);
    if (
      waiting ||
      !guardActive() ||
      !request ||
      request.url !== active ||
      location.href !== active ||
      typeof request.complete !== 'function' ||
      !companySettingsTargetSchema.safeParse(request.target).success ||
      !companySettingsRoute(new URL(active), request.target.section) ||
      !companySettingsSelection(
        entry,
        request.organizationId,
        request.target,
        true,
      )
    )
      return;
    event.preventDefault();
    navigate(active, false, false, false, undefined, {
      kind: 'company-settings',
      organizationId: request.organizationId,
      target: { ...request.target },
      moduleVersion: entry.version,
      complete: request.complete,
    });
  });
  window.addEventListener('business-route', (event) => {
    const url = new URL(event.detail.url, location.href);
    const target = studioTarget(url, location.origin);
    if (target) {
      event.preventDefault();
      persist();
      if (event.detail.replace) location.replace(target);
      else location.assign(target);
      return;
    }
    if (
      url.origin !== location.origin ||
      (url.hash &&
        !cutlistDraft(url) &&
        !billDraft(url) &&
        !leadSchedule(url) &&
        !companySettingsRoute(url)) ||
      !/^\/dashboard(?:\/|$)/.test(url.pathname) ||
      url.pathname.startsWith('/dashboard/whatsapp')
    )
      return;
    event.preventDefault();
    navigate(url.href, false, event.detail.replace);
  });
  bridge.onmessage = (event) => {
    const reply = JSON.parse(event.data);
    if (
      !matchesNavigationReply(
        waiting,
        reply,
        initial.navigationProtocol === 1,
      ) ||
      !guardActive()
    )
      return;
    const { url, options } = reply;
    clearNavigationNotice();
    clearTimeout(waiting.timer);
    if (!options) return waiting.fallback(true);
    const cached = pages.get(url);
    if (options.unchanged && (!cached || cached.version !== options.version))
      return waiting.fallback(true);
    const leadQueueState = Object.hasOwn(options, 'leadCategoryState');
    if (
      leadQueueState &&
      (!options.unchanged ||
        !cached?.module?.startsWith('lead-workspaces:') ||
        ![null, 'pending', 'review'].includes(options.leadCategoryState))
    )
      return waiting.fallback(true);
    if (options.unchanged && cached?.retainedProjectBody && !waiting.review)
      return waiting.fallback(true);
    const resumed = waiting.resume;
    const reviewed = waiting.review;
    const settingsReview = reviewed?.kind === 'company-settings';
    const requestReview = reviewed?.kind === 'operation-request';
    const workOrderReview = reviewed?.kind === 'operation-work-order';
    const handoverReview = reviewed?.kind === 'operation-handover';
    const planReview = reviewed?.kind === 'operation-plan';
    const stockReview = reviewed?.kind === 'operation-stock';
    const stockIdentity = stockReview
      ? {
          operation: reviewed.operation,
          projectId: reviewed.projectId,
          mode: reviewed.mode,
          recordId: reviewed.recordId,
        }
      : null;
    if (
      stockReview &&
      !options.unchanged &&
      (!sameOperationStockAuthority(cached, options, stockIdentity) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    const inspectionReview = reviewed?.kind === 'operation-inspection';
    const inspectionIdentity = inspectionReview
      ? {
          operation: reviewed.operation,
          projectId: reviewed.projectId,
          mode: reviewed.mode,
          recordId: reviewed.recordId,
        }
      : null;
    if (
      inspectionReview &&
      !options.unchanged &&
      (!sameOperationInspectionAuthority(cached, options, inspectionIdentity) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    const snagReview = reviewed?.kind === 'operation-snag';
    const snagIdentity = snagReview
      ? {
          operation: reviewed.operation,
          projectId: reviewed.projectId,
          mode: reviewed.mode,
          recordId: reviewed.recordId,
        }
      : null;
    if (
      snagReview &&
      !options.unchanged &&
      (!sameOperationSnagAuthority(cached, options, snagIdentity) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    const structureReview = reviewed?.kind === 'operation-structure';
    const structureIdentity = structureReview
      ? {
          operation: reviewed.operation,
          projectId: reviewed.projectId,
          planId: reviewed.planId,
          mode: reviewed.mode,
          recordId: reviewed.recordId,
        }
      : null;
    if (
      requestReview &&
      !options.unchanged &&
      (!sameOperationRequestAuthority(
        cached,
        options,
        reviewed.operation,
        reviewed.requestId,
      ) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    if (
      workOrderReview &&
      !options.unchanged &&
      (!sameOperationWorkOrderAuthority(
        cached,
        options,
        reviewed.operation,
        reviewed.targetId,
      ) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    if (
      handoverReview &&
      !options.unchanged &&
      (!sameOperationHandoverAuthority(
        cached,
        options,
        reviewed.operation,
        reviewed.recordId,
      ) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    if (
      planReview &&
      !options.unchanged &&
      (!sameOperationPlanAuthority(
        cached,
        options,
        reviewed.operation,
        reviewed.recordId,
      ) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    if (
      structureReview &&
      !options.unchanged &&
      (!sameOperationStructureAuthority(cached, options, structureIdentity) ||
        options.module !== reviewed.module)
    )
      return waiting.fallback(true);
    if (
      settingsReview &&
      !options.unchanged &&
      !sameCompanySettingsAuthority(cached, options, reviewed.target)
    )
      return waiting.fallback(true);
    const projectReview =
      reviewed &&
      [
        'project-schedule',
        'project-gate',
        'project-stage-lifecycle',
        'project-marketplace-request',
        'project-stage-qc',
        'project-stage-field',
        'project-material-transition',
        'project-procurement',
        'project-site-report',
      ].includes(reviewed.kind);
    const reviewedProjectId = projectReview
      ? reviewed.kind === 'project-schedule'
        ? reviewed.target.projectId
        : reviewed.projectId
      : null;
    if (
      projectReview &&
      !options.unchanged &&
      !(reviewed.kind === 'project-procurement'
        ? sameProjectProcurementAuthority(
            cached,
            options,
            reviewed.operation,
            reviewed.recordId,
          )
        : reviewed.kind === 'project-gate'
          ? sameProjectGateAuthority(cached, options)
          : reviewed.kind === 'project-stage-lifecycle'
            ? sameProjectStageLifecycleAuthority(cached, options)
            : reviewed.kind === 'project-marketplace-request'
              ? sameProjectMarketplaceRequestAuthority(cached, options)
              : reviewed.kind === 'project-material-transition'
                ? sameProjectMaterialTransitionAuthority(cached, options)
                : reviewed.kind === 'project-stage-field'
                  ? sameProjectStageFieldAuthority(cached, options)
                  : reviewed.kind === 'project-stage-qc'
                    ? sameProjectStageQcAuthority(cached, options)
                    : reviewed.kind === 'project-site-report'
                      ? sameProjectDailyReportAuthority(cached, options)
                      : sameProjectScheduleAuthority(cached, options))
    )
      return waiting.fallback(true);
    if (
      reviewed &&
      !options.unchanged &&
      (settingsReview
        ? options.module !== 'settings' ||
          options.props?.organizationId !== reviewed.organizationId
        : snagReview
          ? operationSnagContext(options)?.organizationId !==
              reviewed.organizationId ||
            operationSnagContext(options)?.projectId !== reviewed.projectId
          : stockReview
            ? operationStockContext(options)?.organizationId !==
                reviewed.organizationId ||
              operationStockContext(options)?.projectId !== reviewed.projectId
            : requestReview
              ? operationRequestContext(options)?.organizationId !==
                  reviewed.organizationId ||
                operationRequestContext(options)?.projectId !==
                  reviewed.projectId
              : workOrderReview
                ? operationWorkOrderContext(options)?.organizationId !==
                    reviewed.organizationId ||
                  operationWorkOrderContext(options)?.projectId !==
                    reviewed.projectId
                : handoverReview
                  ? operationHandoverContext(options)?.organizationId !==
                      reviewed.organizationId ||
                    operationHandoverContext(options)?.projectId !==
                      reviewed.projectId
                  : planReview
                    ? operationPlanContext(options)?.organizationId !==
                        reviewed.organizationId ||
                      operationPlanContext(options)?.projectId !==
                        reviewed.projectId
                    : inspectionReview
                      ? operationInspectionContext(options)?.organizationId !==
                          reviewed.organizationId ||
                        operationInspectionContext(options)?.projectId !==
                          reviewed.projectId
                      : structureReview
                        ? operationStructureContext(options)?.organizationId !==
                            reviewed.organizationId ||
                          operationStructureContext(options)?.projectId !==
                            reviewed.projectId ||
                          operationStructureContext(options)?.entity !==
                            structureEntities[reviewed.operation]
                        : projectReview
                          ? options.module !==
                              'project-workspaces:' + reviewedProjectId ||
                            options.props?.id !== reviewedProjectId ||
                            options.props?.data?.project?.id !==
                              reviewedProjectId ||
                            options.props?.data?.org !== reviewed.organizationId
                          : options.module !==
                              'operation-workspaces:' +
                                reviewed.action +
                                ':' +
                                reviewed.id ||
                            options.props?.action !== reviewed.action ||
                            options.props?.sourceId !== reviewed.id)
    )
      return waiting.fallback(true);
    if (
      waiting.replace &&
      !resumed &&
      !reviewed &&
      active !== url &&
      (cutlistDraft(new URL(url)) ||
        billDraft(new URL(url)) ||
        (pages.get(active)?.module === 'boq' &&
          (options.module ?? cached?.module) === 'boq'))
    ) {
      if (cached?.module === 'boq')
        instances.set(url, (instances.get(url) ?? 0) + 1);
      pages.delete(active);
      instances.delete(active);
      scroll.delete(active);
    }
    if (!waiting.pop && !resumed && !reviewed)
      history[waiting.replace ? 'replaceState' : 'pushState']({}, '', url);
    waiting = null;
    const next = options.unchanged
      ? { ...cached, verified: options.verified, expires: options.expires }
      : options;
    const leadQueueChanged =
      leadQueueState &&
      (cached.props.phoneCategoryState ?? null) !== options.leadCategoryState;
    if (leadQueueState)
      next.props = {
        ...cached.props,
        phoneCategoryState: options.leadCategoryState ?? undefined,
      };
    if (reviewed) {
      if (requestReview) {
        const original = operationRequestContext(cached);
        const current = operationRequestContext(next);
        const changed = next.version !== reviewed.moduleVersion;
        const selected = requestSelection(next, reviewed, true);
        const creation =
          reviewed.requestId === null ? current.creation : original.creation;
        const sources =
          reviewed.requestId === null
            ? original.sources
            : [
                ...original.sources.filter(
                  (source) => source.target.requestId !== reviewed.requestId,
                ),
                ...current.sources.filter(
                  (source) => source.target.requestId === reviewed.requestId,
                ),
              ].sort((a, b) =>
                a.target.requestId.localeCompare(b.target.requestId),
              );
        const projectedContext = {
          ...original,
          access: {
            ...current.access,
            submit: Boolean(
              creation?.actions.length ||
              sources.some((source) => source.actions.length),
            ),
          },
          creation,
          sources,
          choices: current.choices,
          reason: current.reason,
        };
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.requestWorkspace !== undefined
              ? { ...cached.props, requestWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The request source changed. Review the current source again.'
            : !selected
              ? 'Current request access could not be confirmed. Original values remain saved.'
              : undefined,
        );
        return;
      }
      if (workOrderReview) {
        const original = operationWorkOrderContext(cached);
        const current = operationWorkOrderContext(next);
        const changed = next.version !== reviewed.moduleVersion;
        const selected = workOrderSelection(next, reviewed, true);
        const creation =
          reviewed.targetId === null ? current.creation : original.creation;
        const sources =
          reviewed.targetId === null
            ? original.sources
            : [
                ...original.sources.filter(
                  (source) => source.target.targetId !== reviewed.targetId,
                ),
                ...current.sources.filter(
                  (source) => source.target.targetId === reviewed.targetId,
                ),
              ].sort((a, b) =>
                a.target.targetId.localeCompare(b.target.targetId),
              );
        const projectedContext = {
          ...original,
          access: {
            ...current.access,
            submit: Boolean(
              creation?.actions.length ||
              sources.some((source) => source.actions.length),
            ),
          },
          creation,
          sources,
          choices: current.choices,
          reason: current.reason,
        };
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.workOrderWorkspace !== undefined
              ? { ...cached.props, workOrderWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The request source changed. Review the current source again.'
            : !selected
              ? 'Current request access could not be confirmed. Original values remain saved.'
              : undefined,
        );
        return;
      }
      if (handoverReview) {
        const original = operationHandoverContext(cached);
        const current = operationHandoverContext(next);
        const changed = next.version !== reviewed.moduleVersion;
        const selected = handoverSelection(next, reviewed, true);
        const creating = reviewed.operation === 'handover_create';
        const creations = creating
          ? [
              ...original.creations.filter(
                (source) => source.target.planId !== reviewed.recordId,
              ),
              ...current.creations.filter(
                (source) => source.target.planId === reviewed.recordId,
              ),
            ].sort((a, b) => a.target.planId.localeCompare(b.target.planId))
          : original.creations;
        const sources = creating
          ? original.sources
          : [
              ...original.sources.filter(
                (source) => source.target.handoverId !== reviewed.recordId,
              ),
              ...current.sources.filter(
                (source) => source.target.handoverId === reviewed.recordId,
              ),
            ].sort((a, b) =>
              a.target.handoverId.localeCompare(b.target.handoverId),
            );
        const projectedContext = {
          ...original,
          access: {
            ...current.access,
            submit: [...creations, ...sources].some(
              (source) => source.actions.length > 0,
            ),
          },
          creations,
          sources,
          templates: current.templates,
          readiness: current.readiness,
          reason: current.reason,
        };
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.handoverWorkspace !== undefined
              ? { ...cached.props, handoverWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The handover source changed. Review the current source again.'
            : !selected
              ? 'Current handover access could not be confirmed. Original values remain saved.'
              : undefined,
        );
        return;
      }
      if (planReview) {
        const original = operationPlanContext(cached);
        const current = operationPlanContext(next);
        const changed = next.version !== reviewed.moduleVersion;
        const selected = planSelection(next, reviewed, true);
        const creating = reviewed.operation === 'plan_create';
        const selectedKey =
          (creating
            ? 'contract:'
            : reviewed.operation === 'plan_revise' ||
                reviewed.operation === 'plan_status'
              ? 'plan:'
              : 'revision:') + reviewed.recordId;
        const replaceSelected = (before, after) =>
          [
            ...before.filter(
              (source) => operationPlanSourceKey(source) !== selectedKey,
            ),
            ...after.filter(
              (source) => operationPlanSourceKey(source) === selectedKey,
            ),
          ].sort((a, b) =>
            operationPlanSourceKey(a).localeCompare(operationPlanSourceKey(b)),
          );
        const creations = creating
          ? replaceSelected(original.creations, current.creations)
          : original.creations;
        const sources = creating
          ? original.sources
          : replaceSelected(original.sources, current.sources);
        const projectedContext = {
          ...original,
          access: {
            ...current.access,
            submit: [...creations, ...sources].some(
              (source) => source.actions.length > 0,
            ),
          },
          creations,
          sources,
          managers: current.managers,
          readiness: current.readiness,
          reason: current.reason,
        };
        if (!operationPlanIndex(projectedContext)) {
          reviewed.complete(
            false,
            'The complete selected plan review exceeds the supported workspace. Original values remain saved.',
          );
          return;
        }
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.planWorkspace !== undefined
              ? { ...cached.props, planWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The execution plan source changed. Review the current source again.'
            : !selected
              ? 'Current execution plan access could not be confirmed. Original values remain saved.'
              : undefined,
        );
        return;
      }
      if (stockReview) {
        const original = operationStockContext(cached),
          current = operationStockContext(next),
          selected = stockSelection(next, reviewed);
        const projectedContext = projectOperationStockReview(
          original,
          current,
          stockIdentity,
        );
        if (!projectedContext || !operationStockIndex(projectedContext)) {
          reviewed.complete(
            false,
            'The selected stock source could not be confirmed. Original fields and earlier reviews remain saved.',
          );
          return;
        }
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.stockWorkspace !== undefined
              ? { ...cached.props, stockWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        const changed = next.version !== reviewed.moduleVersion;
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The selected stock source changed. Review the current source before capturing it.'
            : !selected
              ? 'Current inventory read access could not be confirmed. Original fields remain saved.'
              : undefined,
        );
        return;
      }
      if (inspectionReview) {
        const original = operationInspectionContext(cached),
          current = operationInspectionContext(next),
          selected = inspectionSelection(next, reviewed);
        const projectedContext = projectOperationInspectionReview(
          original,
          current,
          inspectionIdentity,
        );
        if (!projectedContext || !operationInspectionIndex(projectedContext)) {
          reviewed.complete(
            false,
            'The selected inspection source could not be confirmed. Original fields and earlier reviews remain saved.',
          );
          return;
        }
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.inspectionWorkspace !== undefined
              ? { ...cached.props, inspectionWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        const changed = next.version !== reviewed.moduleVersion;
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The selected inspection source changed. Review the current source before capturing it.'
            : !selected
              ? 'Current inspection read access could not be confirmed. Original fields remain saved.'
              : undefined,
        );
        return;
      }
      if (snagReview) {
        const original = operationSnagContext(cached),
          current = operationSnagContext(next),
          selected = snagSelection(next, reviewed);
        const projectedContext = projectOperationSnagReview(
          original,
          current,
          snagIdentity,
        );
        if (!projectedContext || !operationSnagIndex(projectedContext)) {
          reviewed.complete(
            false,
            'The selected snag source could not be confirmed. Original fields and earlier reviews remain saved.',
          );
          return;
        }
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.snagWorkspace !== undefined
              ? { ...cached.props, snagWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        const changed = next.version !== reviewed.moduleVersion;
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The selected snag source changed. Review the current source before capturing it.'
            : !selected
              ? 'Current snag read access could not be confirmed. Original fields remain saved.'
              : undefined,
        );
        return;
      }
      if (structureReview) {
        const original = operationStructureContext(cached);
        const current = operationStructureContext(next);
        const changed = next.version !== reviewed.moduleVersion;
        const selected = structureSelection(next, reviewed, true);
        const creating = structureIdentity.mode === 'creation';
        const selectedKey =
          structureEntities[structureIdentity.operation] +
          ':' +
          structureIdentity.planId +
          ':' +
          (creating ? 'creation' : structureIdentity.recordId);
        const replaceSelected = (before, after) =>
          [
            ...before.filter(
              (source) => structureSourceKey(source) !== selectedKey,
            ),
            ...after.filter(
              (source) => structureSourceKey(source) === selectedKey,
            ),
          ].sort((a, b) =>
            structureSourceKey(a).localeCompare(structureSourceKey(b)),
          );
        // Revoked plan/choice authority must remove broad authoring data even
        // when independent entity read still permits exact original recovery.
        const authoring =
          current.access.executionView &&
          current.access.complete &&
          current.access.submit;
        const creations =
          authoring && creating
            ? replaceSelected(original.creations, current.creations)
            : authoring
              ? original.creations
              : current.creations;
        const sources =
          authoring && !creating
            ? replaceSelected(original.sources, current.sources)
            : authoring
              ? original.sources
              : current.sources;
        const projectedContext = {
          ...original,
          access: {
            ...current.access,
            submit:
              current.access.submit &&
              [...creations, ...sources].some(
                (source) => source.actions.length > 0,
              ),
          },
          creations,
          sources,
          choices: current.choices,
          reason: current.reason,
        };
        if (!operationStructureIndex(projectedContext)) {
          reviewed.complete(
            false,
            'The complete selected structure review is unavailable. Original values remain saved.',
          );
          return;
        }
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props:
            cached.props.structureWorkspace !== undefined
              ? { ...cached.props, structureWorkspace: projectedContext }
              : { ...cached.props, ...projectedContext },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The plan structure source changed. Review the current source again.'
            : !selected
              ? 'Current structure access could not be confirmed. Original values remain saved.'
              : undefined,
        );
        return;
      }
      if (settingsReview) {
        const changed = next.version !== reviewed.moduleVersion;
        const selected = companySettingsSelection(
          next,
          reviewed.organizationId,
          reviewed.target,
          true,
        );
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props: {
            ...cached.props,
            companySettingsAccess: next.props.companySettingsAccess,
            companySettingsSources: next.props.companySettingsSources,
            companySettingsSourceIndex: next.props.companySettingsSourceIndex,
            companySettingsTemplates: next.props.companySettingsTemplates,
            companySettingsReason: next.props.companySettingsReason,
          },
          // Reuse the retained-body refresh guard: a later ordinary navigation
          // must read the complete module, rather than renew old preferences.
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'Company settings changed during review. Review the current source again.'
            : !selected
              ? 'Current section access could not be confirmed. The original settings remain held.'
              : undefined,
        );
        return;
      }
      if (reviewed.kind === 'project-procurement') {
        const changed = next.version !== reviewed.moduleVersion;
        const identity = {
          operation: reviewed.operation,
          projectId: reviewed.projectId,
          recordId: reviewed.recordId,
        };
        const selected = procurementSelection(
          next,
          identity,
          reviewed.target,
          true,
        );
        const permission = reviewed.operation === 'material_order_permission';
        const originalCash = Array.isArray(cached.props.materialCashSources)
          ? cached.props.materialCashSources
          : [];
        const currentCash = Array.isArray(next.props.materialCashSources)
          ? next.props.materialCashSources
          : [];
        const projected = {
          ...cached,
          version: next.version,
          verified: next.verified,
          expires: next.expires,
          props: {
            ...cached.props,
            ...(permission
              ? {
                  materialOrderPermissionAccess:
                    next.props.materialOrderPermissionAccess,
                  materialOrderPermissionSource:
                    next.props.materialOrderPermissionSource,
                  materialOrderPermissionMembers:
                    next.props.materialOrderPermissionMembers,
                  materialOrderPermissionReason:
                    next.props.materialOrderPermissionReason,
                }
              : {
                  materialCashAccess: next.props.materialCashAccess,
                  // Explicit review adopts only this record. Neighboring raw forms
                  // retain their original sources and must review their own changes.
                  materialCashSources: [
                    ...originalCash.filter(
                      (source) => source.materialId !== reviewed.recordId,
                    ),
                    ...currentCash.filter(
                      (source) => source.materialId === reviewed.recordId,
                    ),
                  ].sort((a, b) => a.materialId.localeCompare(b.materialId)),
                  materialCashPolicy: next.props.materialCashPolicy,
                  materialCashReason: next.props.materialCashReason,
                }),
          },
          retainedProjectBody:
            cached.retainedProjectBody === true || !options.unchanged,
        };
        render(url, projected, { review: true, remount: false });
        reviewed.complete(
          !changed && Boolean(selected),
          changed
            ? 'The procurement source changed during review. Review the current source again.'
            : !selected
              ? 'Current procurement authority could not be confirmed. The original values remain held.'
              : undefined,
        );
        return;
      }
      const changed = next.version !== reviewed.moduleVersion;
      const schedule = reviewed.kind === 'project-schedule';
      const gate = reviewed.kind === 'project-gate';
      const lifecycle = reviewed.kind === 'project-stage-lifecycle';
      const marketplaceRequest =
        reviewed.kind === 'project-marketplace-request';
      const materialTransition =
        reviewed.kind === 'project-material-transition';
      const stageField = reviewed.kind === 'project-stage-field';
      const stageQc = reviewed.kind === 'project-stage-qc';
      const dailyReport = reviewed.kind === 'project-site-report';
      const selected = schedule
        ? scheduleSelection(next, reviewed.target)
        : gate
          ? gateSelection(next, reviewed.projectId)?.scope === reviewed.scope
          : lifecycle
            ? lifecycleSelection(next, reviewed.projectId, reviewed.target)
            : marketplaceRequest
              ? marketplaceRequestSelection(
                  next,
                  reviewed.projectId,
                  reviewed.target,
                  true,
                )
              : materialTransition
                ? materialTransitionSelection(
                    next,
                    reviewed.projectId,
                    reviewed.target,
                    true,
                  )
                : stageField
                  ? stageFieldSelection(
                      next,
                      reviewed.projectId,
                      reviewed.target,
                      true,
                    )
                  : stageQc
                    ? stageQcSelection(
                        next,
                        reviewed.projectId,
                        reviewed.target,
                        true,
                      )
                    : dailyReport
                      ? dailyReportSelection(
                          next,
                          reviewed.projectId,
                          reviewed.target,
                          true,
                        )
                      : true;
      const projected =
        schedule ||
        gate ||
        lifecycle ||
        marketplaceRequest ||
        stageQc ||
        stageField ||
        materialTransition ||
        dailyReport
          ? {
              ...cached,
              version: next.version,
              verified: next.verified,
              expires: next.expires,
              props: {
                ...cached.props,
                ...(gate
                  ? { gateAccess: next.props.gateAccess }
                  : lifecycle
                    ? {
                        lifecycleAccess: next.props.lifecycleAccess,
                        lifecycleSources: next.props.lifecycleSources,
                      }
                    : marketplaceRequest
                      ? {
                          marketplaceRequestAccess:
                            next.props.marketplaceRequestAccess,
                          marketplaceRequestSources:
                            next.props.marketplaceRequestSources,
                          marketplaceRequestOffers:
                            next.props.marketplaceRequestOffers,
                          marketplaceRequestReason:
                            next.props.marketplaceRequestReason,
                        }
                      : materialTransition
                        ? {
                            materialTransitionAccess:
                              next.props.materialTransitionAccess,
                            materialTransitionSources:
                              next.props.materialTransitionSources,
                            materialTransitionPolicy:
                              next.props.materialTransitionPolicy,
                            materialTransitionReason:
                              next.props.materialTransitionReason,
                          }
                        : stageField
                          ? {
                              stageFieldAccess: next.props.stageFieldAccess,
                              stageFieldSources: next.props.stageFieldSources,
                              stageFieldPhotos: next.props.stageFieldPhotos,
                              stageFieldReason: next.props.stageFieldReason,
                            }
                          : stageQc
                            ? {
                                stageQcAccess: next.props.stageQcAccess,
                                stageQcSources: next.props.stageQcSources,
                                stageQcPhotos: next.props.stageQcPhotos,
                                stageQcReason: next.props.stageQcReason,
                              }
                            : dailyReport
                              ? {
                                  dailyReportAccess:
                                    next.props.dailyReportAccess,
                                  dailyReportTarget:
                                    next.props.dailyReportTarget,
                                  dailyReportPolicy:
                                    next.props.dailyReportPolicy,
                                  dailyReportReason:
                                    next.props.dailyReportReason,
                                  dailyReportProjectTitle:
                                    next.props.dailyReportProjectTitle,
                                }
                              : {
                                  scheduleAccess: next.props.scheduleAccess,
                                  scheduleSources: next.props.scheduleSources,
                                }),
              },
              // The rich body deliberately stays mounted, including removed items
              // with an unconfirmed tail. Normal navigation/resume must fetch it fully.
              retainedProjectBody:
                cached.retainedProjectBody === true || !options.unchanged,
            }
          : next;
      render(url, projected, {
        review: true,
        remount:
          !schedule &&
          !gate &&
          !lifecycle &&
          !marketplaceRequest &&
          !stageQc &&
          !stageField &&
          !materialTransition &&
          !dailyReport &&
          !changed,
      });
      reviewed.complete(
        !changed && Boolean(selected),
        changed
          ? 'The record changed during review. Review the current form again.'
          : !selected
            ? gate
              ? 'Current gate entry access could not be confirmed. Your saved values remain held.'
              : lifecycle
                ? 'Current stage access could not be confirmed. Your saved command remains held.'
                : marketplaceRequest
                  ? 'Current supplier terms could not be confirmed. Your saved request remains held.'
                  : materialTransition
                    ? 'Current material transition access or delivery policy could not be confirmed. Your original values remain held.'
                    : stageField
                      ? 'Current work or field-check access could not be confirmed. Your saved values and evidence remain held.'
                      : stageQc
                        ? 'Current inspection access or evidence could not be confirmed. Your saved finding remains held.'
                        : dailyReport
                          ? 'Current daily report access could not be confirmed. Your saved observations remain held.'
                          : 'Current planning access could not be confirmed. Your saved dates remain held.'
            : undefined,
      );
      return;
    }
    if (resumed) {
      if (options.unchanged && !leadQueueChanged) {
        pages.set(url, next);
        guardActive();
      } else render(url, next);
      return;
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    render(url, next);
  };
  window.addEventListener(
    'click',
    (event) => {
      const a = event.target.closest?.('a[href]');
      if (
        !a ||
        event.defaultPrevented ||
        event.button ||
        event.ctrlKey ||
        event.metaKey ||
        a.target ||
        a.hasAttribute('download')
      )
        return;
      const url = new URL(a.href);
      if (
        url.origin === location.origin &&
        url.pathname === '/dashboard/billing/gst-reports/export' &&
        pages.get(active)?.module === 'gst'
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!guardActive()) return;
        const entry = pages.get(active);
        const saved = savedGstWindow(entry.props, new URL(active).searchParams);
        const kind = url.searchParams.get('kind');
        const format = url.searchParams.get('format');
        if (
          !saved.gstReports ||
          !['summary', 'items'].includes(format) ||
          !['sales_invoice', 'purchase_bill'].includes(kind) ||
          url.searchParams.get('from') !== saved.gstFrom ||
          url.searchParams.get('to') !== saved.gstTo
        )
          return;
        if (!window.BusinessGstExport) {
          window.alert(
            'Update the Android app to export saved GST workpapers.',
          );
          return;
        }
        const rows =
          kind === 'sales_invoice'
            ? saved.gstReports.sales
            : saved.gstReports.purchases;
        window.BusinessGstExport.postMessage(
          JSON.stringify({
            kind,
            format,
            version: entry.version,
            csv: filingCsv(rows, format),
          }),
        );
        return;
      }

      const studio = studioTarget(url, location.origin);
      if (studio) {
        event.preventDefault();
        event.stopImmediatePropagation();
        persist();
        location.assign(studio);
        return;
      }
      if (
        url.origin !== location.origin ||
        (url.hash &&
          !cutlistDraft(url) &&
          !billDraft(url) &&
          !leadSchedule(url) &&
          !companySettingsRoute(url)) ||
        !/^\/dashboard(?:\/|$)/.test(url.pathname) ||
        url.pathname.startsWith('/dashboard/whatsapp')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      navigate(url.href, false);
    },
    true,
  );
  window.addEventListener('submit', (event) => {
    const form = event.target;
    if (
      event.defaultPrevented ||
      !(form instanceof HTMLFormElement) ||
      form.method !== 'get'
    )
      return;
    const url = new URL(form.action);
    const catalog = form.matches('form[action="/dashboard/marketplace"]');
    const orders = form.matches('form[action="/dashboard/marketplace/orders"]');
    const quotation =
      form.matches('form.qs-quotes-filters') ||
      (form.matches('form.owner-search') &&
        url.pathname === '/dashboard/quotations');
    if (
      !quotation &&
      !catalog &&
      !orders &&
      !form.matches(
        'form.fw-gst-period,form.rp-filters,form.fw-search,form.fw-period,form.fw-payment-filter,form.crm-filters,form.ops-picker,form.ops-project-search',
      )
    )
      return;
    if (
      url.origin !== location.origin ||
      url.pathname !==
        (orders
          ? '/dashboard/marketplace/orders'
          : catalog
            ? '/dashboard/marketplace'
            : quotation
              ? '/dashboard/quotations'
              : form.matches('form.rp-filters')
                ? '/dashboard/reports'
                : form.matches('form.crm-filters')
                  ? '/dashboard/crm/leads'
                  : form.matches('.ops-picker,.ops-project-search')
                    ? '/dashboard/operations'
                    : '/dashboard/finance')
    )
      return;
    event.preventDefault();
    const params = new URLSearchParams(new FormData(form));
    if (form.matches('form.rp-filters') && params.get('period') !== 'custom') {
      params.delete('from');
      params.delete('to');
    }
    if (
      catalog ||
      orders ||
      quotation ||
      form.matches('form.crm-filters,form.rp-filters')
    )
      for (const [key, value] of [...params]) if (!value) params.delete(key);
    url.search = params.toString();
    navigate(url.href, false);
  });
  window.addEventListener('popstate', () => navigate(location.href, true));
}
