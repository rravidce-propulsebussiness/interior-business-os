'use client';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import {
  hasPhone,
  phoneState,
  recoveryPage,
  inspectRecovery,
  restoreRecovery,
  continueRecovered,
  contactRecoveryPage,
  inspectContactRecovery,
  recoverContact,
  type ContactInspection,
  type RecoveryItem,
  syncEditors,
  submitDraft,
  draftReview,
  readAttachment,
  removeReviewed,
  localCutlistParent,
  isQuotationCommand,
  isOperationDraftAction,
  isProjectSchedule,
  isProjectRoleDraft,
  canCheckProjectScheduleReceipt,
  isProjectGate,
  isProjectStageLifecycle,
  isProjectMarketplaceRequest,
  isProjectStageQc,
  isProjectStageField,
  isProjectMaterialTransition,
  isProjectProcurement,
  isProjectDailyReport,
  isCompanySettings,
  canCheckProjectGateReceipt,
  type PhoneRow,
} from './phone-editor';
import {
  ProjectStageCancellationControl,
  ProjectStageCancellationHistory,
} from './projects/project-stage-lifecycle-cancellation-review';
import {
  ProjectMarketplaceCancellationControl,
  ProjectMarketplaceCancellationHistory,
} from './projects/project-marketplace-request-cancellation-review';
import {
  ProjectMarketplaceRetainedRow,
  ProjectMarketplaceSavedRequests,
} from './projects/project-marketplace-request-saved';
import {
  ProjectStageQcCancellationControl,
  ProjectStageQcCancellationHistory,
} from './projects/project-stage-qc-cancellation-review';
import {
  ProjectStageQcRetainedRow,
  ProjectStageQcSavedFindings,
} from './projects/project-stage-qc-saved';
import {
  ProjectStageFieldCancellationControl,
  ProjectStageFieldCancellationHistory,
} from './projects/project-stage-field-cancellation-review';
import {
  ProjectStageFieldRetainedRow,
  ProjectStageFieldSavedFindings,
} from './projects/project-stage-field-saved';
import {
  ProjectDailyReportCancellationControl,
  ProjectDailyReportCancellationHistory,
} from './projects/project-daily-report-cancellation-review';
import {
  ProjectDailyReportRetainedRow,
  ProjectDailyReportSavedReports,
} from './projects/project-daily-report-saved';

import {
  ProjectMaterialTransitionRetainedRow,
  ProjectMaterialTransitionSavedCommands,
} from './projects/project-material-transition-saved';
import {
  ProjectMaterialTransitionCancellationControl,
  ProjectMaterialTransitionCancellationHistory,
} from './projects/project-material-transition-cancellation-review';

import {
  CompanySettingsCancellationControl,
  CompanySettingsCancellationHistory,
} from './settings/company-settings-cancellation-review';
import {
  CompanySettingsRetainedRow,
  CompanySettingsSavedChoices,
} from './settings/company-settings-saved';

import {
  ProjectProcurementRetainedRow,
  ProjectProcurementSavedCommands,
} from './projects/project-procurement-saved';
import {
  ProjectProcurementCancellationControl,
  ProjectProcurementCancellationHistory,
} from './projects/project-procurement-cancellation-review';
import { ProtectedOriginalSaved } from './protected-original-reader';
import {
  OperationRequestSavedCommands,
  OperationRequestRetainedRow,
  LegacyOperationRequestRetainedRow,
  isOperationRequestRow,
  isLegacyOperationRequestRow,
} from './operations/operation-request-saved';
import {
  OperationRequestCancellationControl,
  OperationRequestCancellationHistory,
} from './operations/operation-request-cancellation-review';
import {
  OperationWorkOrderSavedCommands,
  OperationWorkOrderRetainedRow,
  LegacyOperationWorkOrderRetainedRow,
  isOperationWorkOrderRow,
  isLegacyOperationWorkOrderRow,
} from './operations/operation-work-order-saved';
import {
  OperationWorkOrderCancellationControl,
  OperationWorkOrderCancellationHistory,
} from './operations/operation-work-order-cancellation-review';
import {
  OperationHandoverSavedCommands,
  OperationHandoverRetainedRow,
  LegacyOperationHandoverRetainedRow,
  isOperationHandoverRow,
  isLegacyOperationHandoverRow,
} from './operations/operation-handover-saved';
import {
  OperationHandoverCancellationControl,
  OperationHandoverCancellationHistory,
} from './operations/operation-handover-cancellation-review';
import {
  OperationStructureSavedCommands,
  OperationStructureRetainedRow,
  LegacyOperationStructureRetainedRow,
  isOperationStructureRow,
  isLegacyOperationStructureRow,
} from './operations/operation-structure-saved';
import {
  OperationStructureCancellationControl,
  OperationStructureCancellationHistory,
} from './operations/operation-structure-cancellation-review';
import {
  OperationInspectionSavedCommands,
  OperationInspectionRetainedRow,
  LegacyOperationInspectionRetainedRow,
  isOperationInspectionRow,
  isLegacyOperationInspectionRow,
} from './operations/operation-inspection-saved';
import {
  OperationInspectionCancellationControl,
  OperationInspectionCancellationHistory,
} from './operations/operation-inspection-cancellation-review';
import {
  OperationSnagSavedCommands,
  OperationSnagRetainedRow,
  LegacyOperationSnagRetainedRow,
  isOperationSnagRow,
  isLegacyOperationSnagRow,
} from './operations/operation-snag-saved';
import {
  OperationSnagCancellationControl,
  OperationSnagCancellationHistory,
} from './operations/operation-snag-cancellation-review';
import {
  OperationStockSavedCommands,
  OperationStockRetainedRow,
  LegacyOperationStockRetainedRow,
  isOperationStockRow,
  isLegacyOperationStockRow,
} from './operations/operation-stock-saved';
import {
  OperationStockCancellationControl,
  OperationStockCancellationHistory,
} from './operations/operation-stock-cancellation-review';
import {
  OperationPlanSavedCommands,
  OperationPlanRetainedRow,
  LegacyOperationPlanRetainedRow,
  isOperationPlanRow,
  isLegacyOperationPlanRow,
} from './operations/operation-plan-saved';
import {
  OperationPlanCancellationControl,
  OperationPlanCancellationHistory,
} from './operations/operation-plan-cancellation-review';

export function PhoneSync({
  quotationPath = '/dashboard/quotations/new',
}: { quotationPath?: string } = {}) {
  const path = usePathname();
  const [items, setItems] = useState<PhoneRow[]>([]);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [
    stageCancellationHistoryAvailable,
    setStageCancellationHistoryAvailable,
  ] = useState(false);
  const [
    marketplaceCancellationAvailable,
    setMarketplaceCancellationAvailable,
  ] = useState(false);
  const [marketplaceSavedAvailable, setMarketplaceSavedAvailable] =
    useState(false);
  const [procurementSavedAvailable, setProcurementSavedAvailable] =
    useState(false);
  const [
    procurementCancellationAvailable,
    setProcurementCancellationAvailable,
  ] = useState(false);
  const [materialSavedAvailable, setMaterialSavedAvailable] = useState(false);
  const [materialCancellationAvailable, setMaterialCancellationAvailable] =
    useState(false);
  const [qcSavedAvailable, setQcSavedAvailable] = useState(false);
  const [qcCancellationAvailable, setQcCancellationAvailable] = useState(false);
  const [fieldSavedAvailable, setFieldSavedAvailable] = useState(false);
  const [fieldCancellationAvailable, setFieldCancellationAvailable] =
    useState(false);
  const [dailyReportSavedAvailable, setDailyReportSavedAvailable] =
    useState(false);
  const [
    dailyReportCancellationAvailable,
    setDailyReportCancellationAvailable,
  ] = useState(false);
  const [settingsSavedAvailable, setSettingsSavedAvailable] = useState(false);
  const [settingsCancellationAvailable, setSettingsCancellationAvailable] =
    useState(false);
  const [protectedOriginalsAvailable, setProtectedOriginalsAvailable] =
    useState(false);
  const [requestSavedAvailable, setRequestSavedAvailable] = useState(false);
  const [requestCancellationAvailable, setRequestCancellationAvailable] =
    useState(false);
  const [workOrderSavedAvailable, setWorkOrderSavedAvailable] = useState(false);
  const [workOrderCancellationAvailable, setWorkOrderCancellationAvailable] =
    useState(false);
  const [handoverSavedAvailable, setHandoverSavedAvailable] = useState(false);
  const [handoverCancellationAvailable, setHandoverCancellationAvailable] =
    useState(false);
  const [planSavedAvailable, setPlanSavedAvailable] = useState(false);
  const [planCancellationAvailable, setPlanCancellationAvailable] =
    useState(false);
  const [structureSavedAvailable, setStructureSavedAvailable] = useState(false);
  const [structureCancellationAvailable, setStructureCancellationAvailable] =
    useState(false);
  const [inspectionSavedAvailable, setInspectionSavedAvailable] =
    useState(false);
  const [inspectionCancellationAvailable, setInspectionCancellationAvailable] =
    useState(false);
  const [snagSavedAvailable, setSnagSavedAvailable] = useState(false);
  const [snagCancellationAvailable, setSnagCancellationAvailable] =
    useState(false);
  const [stockSavedAvailable, setStockSavedAvailable] = useState(false);
  const [stockCancellationAvailable, setStockCancellationAvailable] =
    useState(false);
  const [reviewEpoch, setReviewEpoch] = useState(0);
  useEffect(() => {
    if (!hasPhone()) return;
    let active = true;
    function refresh() {
      void phoneState()
        .then((store) => {
          if (active) {
            setItems(store.rows);
            setRecoveryAvailable(store.recoveryAvailable === true);
            setStageCancellationHistoryAvailable(
              store.projectStageLifecycleCancellations === 1 &&
                store.projectStageLifecycleCancellationAvailable === true,
            );
            setMarketplaceCancellationAvailable(
              store.projectMarketplaceRequestCancellations === 1 &&
                store.projectMarketplaceRequestCancellationAvailable === true,
            );
            setMarketplaceSavedAvailable(
              store.projectMarketplaceRequestDrafts === 1 &&
                store.projectMarketplaceRequestSavedAvailable === true,
            );
            setProcurementSavedAvailable(
              store.projectProcurementDrafts === 1 &&
                store.projectProcurementSavedAvailable === true,
            );
            setProcurementCancellationAvailable(
              store.projectProcurementCancellations === 1 &&
                store.projectProcurementCancellationAvailable === true,
            );
            setMaterialSavedAvailable(
              store.projectMaterialTransitionDrafts === 1 &&
                store.projectMaterialTransitionSavedAvailable === true,
            );
            setMaterialCancellationAvailable(
              store.projectMaterialTransitionCancellations === 1 &&
                store.projectMaterialTransitionCancellationAvailable === true,
            );
            setQcSavedAvailable(
              store.projectStageQcDrafts === 1 &&
                store.projectStageQcSavedAvailable === true,
            );
            setQcCancellationAvailable(
              store.projectStageQcCancellations === 1 &&
                store.projectStageQcCancellationAvailable === true,
            );
            setFieldSavedAvailable(
              store.projectStageFieldDrafts === 1 &&
                store.projectStageFieldSavedAvailable === true,
            );
            setFieldCancellationAvailable(
              store.projectStageFieldCancellations === 1 &&
                store.projectStageFieldCancellationAvailable === true,
            );
            setDailyReportSavedAvailable(
              store.projectDailyReportDrafts === 1 &&
                store.projectDailyReportSavedAvailable === true,
            );
            setDailyReportCancellationAvailable(
              store.projectDailyReportCancellations === 1 &&
                store.projectDailyReportCancellationAvailable === true,
            );
            setSettingsSavedAvailable(
              store.companySettingsDrafts === 1 &&
                store.companySettingsSavedAvailable === true,
            );
            setSettingsCancellationAvailable(
              store.companySettingsCancellations === 1 &&
                store.companySettingsCancellationAvailable === true,
            );
            setProtectedOriginalsAvailable(
              store.protectedOriginals === 1 &&
                store.protectedOriginalsAvailable === true,
            );
            setRequestSavedAvailable(
              store.operationRequestDrafts === 1 &&
                store.operationRequestSavedAvailable === true,
            );
            setRequestCancellationAvailable(
              store.operationRequestCancellations === 1 &&
                store.operationRequestCancellationAvailable === true,
            );
            setStructureSavedAvailable(
              store.operationStructureDrafts === 1 &&
                store.operationStructureSavedAvailable === true,
            );
            setStructureCancellationAvailable(
              store.operationStructureCancellations === 1 &&
                store.operationStructureCancellationAvailable === true,
            );
            setInspectionSavedAvailable(
              store.operationInspectionDrafts === 1 &&
                store.operationInspectionSavedAvailable === true,
            );
            setInspectionCancellationAvailable(
              store.operationInspectionCancellations === 1 &&
                store.operationInspectionCancellationAvailable === true,
            );
            setSnagSavedAvailable(
              store.operationSnagDrafts === 1 &&
                store.operationSnagSavedAvailable === true,
            );
            setSnagCancellationAvailable(
              store.operationSnagCancellations === 1 &&
                store.operationSnagCancellationAvailable === true,
            );
            setStockSavedAvailable(
              store.operationStockDrafts === 1 &&
                store.operationStockSavedAvailable === true,
            );
            setStockCancellationAvailable(
              store.operationStockCancellations === 1 &&
                store.operationStockCancellationAvailable === true,
            );
            setPlanSavedAvailable(
              store.operationPlanDrafts === 1 &&
                store.operationPlanSavedAvailable === true,
            );
            setPlanCancellationAvailable(
              store.operationPlanCancellations === 1 &&
                store.operationPlanCancellationAvailable === true,
            );
            setWorkOrderSavedAvailable(
              store.operationWorkOrderDrafts === 1 &&
                store.operationWorkOrderSavedAvailable === true,
            );
            setWorkOrderCancellationAvailable(
              store.operationWorkOrderCancellations === 1 &&
                store.operationWorkOrderCancellationAvailable === true,
            );
            setHandoverSavedAvailable(
              store.operationHandoverDrafts === 1 &&
                store.operationHandoverSavedAvailable === true,
            );
            setHandoverCancellationAvailable(
              store.operationHandoverCancellations === 1 &&
                store.operationHandoverCancellationAvailable === true,
            );
            setReviewEpoch((before) => before + 1);
          }
        })
        .catch(() => {
          if (active) {
            setItems([]);
            setRecoveryAvailable(false);
            setStageCancellationHistoryAvailable(false);
            setMarketplaceCancellationAvailable(false);
            setMarketplaceSavedAvailable(false);
            setQcSavedAvailable(false);
            setMaterialSavedAvailable(false);
            setProcurementSavedAvailable(false);
            setProcurementCancellationAvailable(false);
            setMaterialCancellationAvailable(false);
            setFieldSavedAvailable(false);
            setFieldCancellationAvailable(false);
            setQcCancellationAvailable(false);
            setDailyReportSavedAvailable(false);
            setDailyReportCancellationAvailable(false);
            setSettingsSavedAvailable(false);
            setSettingsCancellationAvailable(false);
            setProtectedOriginalsAvailable(false);
            setRequestSavedAvailable(false);
            setWorkOrderSavedAvailable(false);
            setRequestCancellationAvailable(false);
            setWorkOrderCancellationAvailable(false);
            setStructureSavedAvailable(false);
            setStructureCancellationAvailable(false);
            setInspectionSavedAvailable(false);
            setInspectionCancellationAvailable(false);
            setSnagSavedAvailable(false);
            setSnagCancellationAvailable(false);
            setStockSavedAvailable(false);
            setStockCancellationAvailable(false);
            setPlanSavedAvailable(false);
            setPlanCancellationAvailable(false);
            setHandoverSavedAvailable(false);
            setHandoverCancellationAvailable(false);
            setReviewEpoch((before) => before + 1);
          }
        });
    }
    function run() {
      refresh();
      void syncEditors();
    }
    run();
    window.addEventListener('phone-editor-updated', refresh);
    window.addEventListener('online', run);
    window.addEventListener('business-network-changed', run);
    window.addEventListener('pageshow', run);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') run();
    }, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('phone-editor-updated', refresh);
      window.removeEventListener('online', run);
      window.removeEventListener('business-network-changed', run);
      window.removeEventListener('pageshow', run);
    };
  }, [path]);
  const rows = items.filter((r) => {
    if (
      r.state === 'done' &&
      !isLegacyOperationRequestRow(r) &&
      !isLegacyOperationWorkOrderRow(r) &&
      !isLegacyOperationHandoverRow(r) &&
      !isLegacyOperationPlanRow(r) &&
      !isLegacyOperationStructureRow(r) &&
      !isLegacyOperationInspectionRow(r) &&
      !isLegacyOperationSnagRow(r) &&
      !isLegacyOperationStockRow(r)
    )
      return false;
    if (path === '/dashboard' || path === '/dashboard/settings') return true;
    if (
      isOperationRequestRow(r) ||
      isOperationWorkOrderRow(r) ||
      isLegacyOperationRequestRow(r) ||
      isLegacyOperationWorkOrderRow(r) ||
      isOperationHandoverRow(r) ||
      isLegacyOperationHandoverRow(r) ||
      isOperationPlanRow(r) ||
      isLegacyOperationPlanRow(r) ||
      isOperationStructureRow(r) ||
      isLegacyOperationStructureRow(r) ||
      isOperationInspectionRow(r) ||
      isOperationSnagRow(r) ||
      isLegacyOperationInspectionRow(r) ||
      isLegacyOperationSnagRow(r) ||
      isOperationStockRow(r) ||
      isLegacyOperationStockRow(r)
    )
      return (
        path.startsWith('/dashboard/operations') ||
        path.startsWith('/dashboard/projects/' + r.input.projectId)
      );
    switch (r.kind) {
      case 'record':
        switch (r.input.section) {
          case 'operations':
            return path.startsWith('/dashboard/operations');
          case 'catalog':
            return (
              path.startsWith('/dashboard/catalog') ||
              path.startsWith('/dashboard/pricing')
            );
          case 'lead':
            return path.startsWith('/dashboard/crm/leads');
          case 'attendance':
            return path === '/dashboard/employees';
          case 'proof':
            return path === '/dashboard/finance';
          default:
            return false;
        }
      case 'crm':
      case 'project':
        return (
          path.startsWith('/dashboard/crm/leads') ||
          path === '/dashboard/projects'
        );
      case 'workflow':
        return false;
      case 'operation':
        return path.startsWith('/dashboard/operations');
      case 'bill':
      case 'finance':
        return path === '/dashboard/finance';
      case 'site':
        return (
          path === '/dashboard/projects' ||
          path.startsWith('/dashboard/projects/' + r.input.projectId)
        );
      case 'cutlist':
        return [
          '/dashboard/execution/interior',
          '/dashboard/execution/cutlist',
          '/dashboard/execution/boq',
        ].includes(path);
      case 'defaults':
        return [
          '/dashboard/execution/cutlist',
          '/dashboard/execution/boq',
        ].includes(path);
      case 'boq':
        return path === '/dashboard/execution/boq';
      case 'media':
        return (
          path === '/dashboard/whatsapp' &&
          ['sending', 'review'].includes(r.state)
        );
      case 'conditions':
      case 'custom-brand':
      case 'interior-line':
      case 'interior-package':
        return (
          path === '/dashboard/quotations' ||
          path === '/dashboard/quotations/' + String(r.input.id) + '/studio'
        );
      default:
        return path === '/dashboard/quotations';
    }
  });
  const showStageCancellationHistory =
    stageCancellationHistoryAvailable &&
    (path === '/dashboard' ||
      path === '/dashboard/settings' ||
      path === '/dashboard/projects' ||
      path.startsWith('/dashboard/projects/'));
  const marketplacePath =
    path === '/dashboard' ||
    path === '/dashboard/settings' ||
    path === '/dashboard/projects' ||
    path.startsWith('/dashboard/projects/');
  const showMarketplaceCancellationHistory =
    marketplaceCancellationAvailable && marketplacePath;
  const showMarketplaceSaved = marketplaceSavedAvailable && marketplacePath;
  const showProcurementSaved = procurementSavedAvailable && marketplacePath;
  const showProcurementCancellations =
    procurementCancellationAvailable && marketplacePath;
  const showMaterialSaved = materialSavedAvailable && marketplacePath;
  const showMaterialCancellations =
    materialCancellationAvailable && marketplacePath;
  const showQcSaved = qcSavedAvailable && marketplacePath;
  const showFieldSaved = fieldSavedAvailable && marketplacePath;
  const showFieldCancellations = fieldCancellationAvailable && marketplacePath;
  const showQcCancellations = qcCancellationAvailable && marketplacePath;
  const showDailyReportSaved = dailyReportSavedAvailable && marketplacePath;
  const showDailyReportCancellations =
    dailyReportCancellationAvailable && marketplacePath;
  const settingsPath = path === '/dashboard' || path === '/dashboard/settings';
  const showSettingsSaved = settingsSavedAvailable && settingsPath;
  const showSettingsCancellations =
    settingsCancellationAvailable && settingsPath;
  const requestPath =
    marketplacePath || path.startsWith('/dashboard/operations');
  const showRequestSaved = requestSavedAvailable && requestPath;
  const showWorkOrderSaved = workOrderSavedAvailable && requestPath;
  const showRequestCancellations = requestCancellationAvailable && requestPath;
  const showWorkOrderCancellations =
    workOrderCancellationAvailable && requestPath;
  const showProtectedOriginals = protectedOriginalsAvailable && requestPath;
  const showStructureSaved = structureSavedAvailable && requestPath;
  const showStructureCancellations =
    structureCancellationAvailable && requestPath;
  const showInspectionSaved = inspectionSavedAvailable && requestPath;
  const showInspectionCancellations =
    inspectionCancellationAvailable && requestPath;
  const showSnagSaved = snagSavedAvailable && requestPath;
  const showSnagCancellations = snagCancellationAvailable && requestPath;
  const showStockSaved = stockSavedAvailable && requestPath;
  const showStockCancellations = stockCancellationAvailable && requestPath;
  const showPlanSaved = planSavedAvailable && requestPath;
  const showPlanCancellations = planCancellationAvailable && requestPath;
  const showHandoverSaved = handoverSavedAvailable && requestPath;
  const showHandoverCancellations =
    handoverCancellationAvailable && requestPath;
  if (
    !showStructureSaved &&
    !showStructureCancellations &&
    !showInspectionSaved &&
    !showSnagSaved &&
    !showInspectionCancellations &&
    !showSnagCancellations &&
    !showStockSaved &&
    !showStockCancellations &&
    !showPlanSaved &&
    !showPlanCancellations &&
    !showHandoverSaved &&
    !showHandoverCancellations &&
    !showRequestSaved &&
    !showWorkOrderSaved &&
    !showRequestCancellations &&
    !showWorkOrderCancellations &&
    !showProtectedOriginals &&
    !showSettingsSaved &&
    !showSettingsCancellations &&
    !rows.length &&
    !recoveryAvailable &&
    !showStageCancellationHistory &&
    !showMarketplaceCancellationHistory &&
    !showMarketplaceSaved &&
    !showProcurementSaved &&
    !showProcurementCancellations &&
    !showMaterialSaved &&
    !showMaterialCancellations &&
    !showQcSaved &&
    !showFieldSaved &&
    !showFieldCancellations &&
    !showQcCancellations &&
    !showDailyReportSaved &&
    !showDailyReportCancellations
  )
    return null;
  return (
    <aside
      aria-label="Phone saves"
      style={{
        margin: 12,
        padding: 12,
        background: '#fff8f2',
        color: '#58271f',
        borderRadius: 12,
      }}
    >
      {recoveryAvailable && (
        <div key={path + ':' + reviewEpoch}>
          <EarlierSaves />
          <ContactSaves />
        </div>
      )}
      {showProtectedOriginals && (
        <ProtectedOriginalSaved
          key={'protected-originals:' + path + ':' + reviewEpoch}
        />
      )}
      {showStructureSaved && (
        <OperationStructureSavedCommands key={'structure-saved:' + path} />
      )}
      {showStructureCancellations && (
        <OperationStructureCancellationHistory
          key={'structure-cancelled:' + path}
        />
      )}
      {showInspectionSaved && (
        <OperationInspectionSavedCommands key={'inspection-saved:' + path} />
      )}
      {showInspectionCancellations && (
        <OperationInspectionCancellationHistory
          key={'inspection-cancelled:' + path}
        />
      )}
      {showSnagSaved && (
        <OperationSnagSavedCommands key={'snag-saved:' + path} />
      )}
      {showSnagCancellations && (
        <OperationSnagCancellationHistory key={'snag-cancelled:' + path} />
      )}
      {showStockSaved && (
        <OperationStockSavedCommands key={'stock-saved:' + path} />
      )}
      {showStockCancellations && (
        <OperationStockCancellationHistory key={'stock-cancelled:' + path} />
      )}
      {showPlanSaved && (
        <OperationPlanSavedCommands key={'plan-saved:' + path} />
      )}
      {showPlanCancellations && (
        <OperationPlanCancellationHistory key={'plan-cancelled:' + path} />
      )}
      {showHandoverSaved && (
        <OperationHandoverSavedCommands key={'handover-saved:' + path} />
      )}
      {showHandoverCancellations && (
        <OperationHandoverCancellationHistory
          key={'handover-cancelled:' + path}
        />
      )}
      {showRequestSaved && (
        <OperationRequestSavedCommands key={'request-saved:' + path} />
      )}
      {showRequestCancellations && (
        <OperationRequestCancellationHistory
          key={'request-cancelled:' + path}
        />
      )}
      {showWorkOrderSaved && (
        <OperationWorkOrderSavedCommands key={'work-order-saved:' + path} />
      )}
      {showWorkOrderCancellations && (
        <OperationWorkOrderCancellationHistory
          key={'work-order-cancelled:' + path}
        />
      )}
      {showSettingsSaved && (
        <CompanySettingsSavedChoices
          key={'settings-saved:' + path + ':' + reviewEpoch}
        />
      )}
      {showSettingsCancellations && (
        <CompanySettingsCancellationHistory
          key={'settings-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {showStageCancellationHistory && (
        <ProjectStageCancellationHistory
          key={'stage-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {showProcurementSaved && (
        <ProjectProcurementSavedCommands
          key={'procurement-saved:' + path + ':' + reviewEpoch}
        />
      )}
      {showProcurementCancellations && (
        <ProjectProcurementCancellationHistory
          key={'procurement-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {showMaterialSaved && (
        <ProjectMaterialTransitionSavedCommands
          key={'material-saved:' + path + ':' + reviewEpoch}
        />
      )}
      {showMaterialCancellations && (
        <ProjectMaterialTransitionCancellationHistory
          key={'material-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {showFieldSaved && (
        <ProjectStageFieldSavedFindings
          key={'field-saved:' + path + ':' + reviewEpoch}
        />
      )}
      {showFieldCancellations && (
        <ProjectStageFieldCancellationHistory
          key={'field-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {showQcSaved && (
        <ProjectStageQcSavedFindings
          key={'qc-saved:' + path + ':' + reviewEpoch}
        />
      )}
      {showDailyReportSaved && (
        <ProjectDailyReportSavedReports
          key={'daily-reports:' + path + ':' + reviewEpoch}
        />
      )}
      {showDailyReportCancellations && (
        <ProjectDailyReportCancellationHistory
          key={'daily-report-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {showQcCancellations && (
        <ProjectStageQcCancellationHistory
          key={'qc-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {showMarketplaceSaved && (
        <ProjectMarketplaceSavedRequests
          key={'marketplace-saved:' + path + ':' + reviewEpoch}
        />
      )}
      {showMarketplaceCancellationHistory && (
        <ProjectMarketplaceCancellationHistory
          key={'marketplace-cancellations:' + path + ':' + reviewEpoch}
        />
      )}
      {!!rows.length && (
        <details open={rows.length < 4}>
          <summary style={{ cursor: 'pointer' }}>
            Saved on this phone ({rows.length})
          </summary>
          {rows.map((row) => (
            <div key={row.key}>
              <strong>{row.label}</strong> ·{' '}
              {row.state === 'draft'
                ? 'On this phone'
                : row.state === 'done'
                  ? 'Stored legacy status: done'
                  : row.state === 'sending'
                    ? 'Waiting for confirmation'
                    : row.error || 'Pending sync'}
              {row.recovery &&
                !isOperationRequestRow(row) &&
                !isOperationWorkOrderRow(row) &&
                !isLegacyOperationRequestRow(row) &&
                !isLegacyOperationWorkOrderRow(row) &&
                !isOperationHandoverRow(row) &&
                !isLegacyOperationHandoverRow(row) &&
                !isOperationPlanRow(row) &&
                !isLegacyOperationPlanRow(row) &&
                !isOperationStructureRow(row) &&
                !isLegacyOperationStructureRow(row) &&
                !isOperationInspectionRow(row) &&
                !isOperationSnagRow(row) &&
                !isLegacyOperationInspectionRow(row) &&
                !isLegacyOperationSnagRow(row) &&
                !isOperationStockRow(row) &&
                !isLegacyOperationStockRow(row) &&
                !isProjectStageField(row) &&
                !isProjectMaterialTransition(row) &&
                !isProjectProcurement(row) &&
                !isCompanySettings(row) && <RecoveredReview row={row} />}
              {canCheckProjectScheduleReceipt(row) && (
                <span>
                  {' '}
                  · Sync checks the original server receipt. Your dates and note
                  stay saved until confirmation.
                </span>
              )}
              {canCheckProjectGateReceipt(row) && (
                <span>
                  {' '}
                  · Sync checks the original server receipt. This entry stays
                  saved until confirmation.
                </span>
              )}
              {isProjectGate(row) && (
                <a
                  href={
                    '/dashboard/projects/' +
                    String(row.input.projectId) +
                    '/labour#project-gate-entry'
                  }
                >
                  {' '}
                  · Review saved gate entry
                </a>
              )}
              {isProjectSchedule(row) && (
                <a
                  href={
                    '/dashboard/projects/' +
                    String(row.input.projectId) +
                    '/timeline#project-schedule-' +
                    String(
                      (row.input.target as { stageId?: string } | undefined)
                        ?.stageId,
                    ) +
                    '-' +
                    String(
                      (row.input.target as { kind?: string } | undefined)?.kind,
                    ) +
                    '-' +
                    String(
                      (row.input.target as { index?: number } | undefined)
                        ?.index,
                    )
                  }
                >
                  {' '}
                  · Review saved dates
                </a>
              )}
              {isCompanySettings(row) &&
                (row.input.operation === 'settings_save' ? (
                  <>
                    <CompanySettingsRetainedRow row={row} />
                    <CompanySettingsCancellationControl row={row} />
                  </>
                ) : (
                  <p>
                    Earlier settings preparation remains saved below.{' '}
                    <Link href="/dashboard/settings?tab=payments#company-payment-stages">
                      Review earlier workflow preparation
                    </Link>{' '}
                    before starting a current settings change. This original
                    copy cannot be resent or discarded here.
                  </p>
                ))}
              {isProjectStageLifecycle(row) && (
                <ProjectStageCancellationControl row={row} />
              )}
              {isProjectStageField(row) &&
                (row.input.operation === 'stage_field' ? (
                  <>
                    <ProjectStageFieldRetainedRow row={row} />
                    <ProjectStageFieldCancellationControl row={row} />
                  </>
                ) : (
                  <p>
                    Earlier field save — delivery unverified. Its original text
                    and evidence remain available below. Review the canonical
                    project before any new work; this copy cannot be resent or
                    dismissed.
                  </p>
                ))}
              {isProjectProcurement(row) && (
                <>
                  <ProjectProcurementRetainedRow row={row} />
                  {[
                    'material_order_permission',
                    'material_homeowner_cash',
                  ].includes(String(row.input.operation)) && (
                    <ProjectProcurementCancellationControl row={row} />
                  )}
                </>
              )}
              {isOperationStructureRow(row) && (
                <>
                  <OperationStructureRetainedRow row={row} />
                  <OperationStructureCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationStructureRow(row) && (
                <LegacyOperationStructureRetainedRow row={row} />
              )}
              {isOperationInspectionRow(row) && (
                <>
                  <OperationInspectionRetainedRow row={row} />
                  <OperationInspectionCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationInspectionRow(row) && (
                <LegacyOperationInspectionRetainedRow row={row} />
              )}
              {isOperationSnagRow(row) && (
                <>
                  <OperationSnagRetainedRow row={row} />
                  <OperationSnagCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationSnagRow(row) && (
                <LegacyOperationSnagRetainedRow row={row} />
              )}
              {isOperationStockRow(row) && (
                <>
                  <OperationStockRetainedRow row={row} />
                  <OperationStockCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationStockRow(row) && (
                <LegacyOperationStockRetainedRow row={row} />
              )}
              {isOperationPlanRow(row) && (
                <>
                  <OperationPlanRetainedRow row={row} />
                  <OperationPlanCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationPlanRow(row) && (
                <LegacyOperationPlanRetainedRow row={row} />
              )}
              {isOperationHandoverRow(row) && (
                <>
                  <OperationHandoverRetainedRow row={row} />
                  <OperationHandoverCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationHandoverRow(row) && (
                <LegacyOperationHandoverRetainedRow row={row} />
              )}
              {isOperationRequestRow(row) && (
                <>
                  <OperationRequestRetainedRow row={row} />
                  <OperationRequestCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationRequestRow(row) && (
                <LegacyOperationRequestRetainedRow row={row} />
              )}{' '}
              {isOperationWorkOrderRow(row) && (
                <>
                  <OperationWorkOrderRetainedRow row={row} />
                  <OperationWorkOrderCancellationControl row={row} />
                </>
              )}
              {isLegacyOperationWorkOrderRow(row) && (
                <LegacyOperationWorkOrderRetainedRow row={row} />
              )}
              {isProjectMaterialTransition(row) &&
                (row.input.operation === 'material_transition' ? (
                  <>
                    <ProjectMaterialTransitionRetainedRow row={row} />
                    <ProjectMaterialTransitionCancellationControl row={row} />
                  </>
                ) : (
                  <p>
                    Earlier material save — delivery unverified. Its original
                    decision and delivery details remain available below. Review
                    the current material register before any new action; this
                    copy cannot be resent or dismissed.
                  </p>
                ))}
              {isProjectStageQc(row) && (
                <>
                  <ProjectStageQcRetainedRow row={row} />
                  <ProjectStageQcCancellationControl row={row} />
                </>
              )}
              {isProjectDailyReport(row) && (
                <>
                  <ProjectDailyReportRetainedRow row={row} />
                  <ProjectDailyReportCancellationControl row={row} />
                </>
              )}
              {isProjectMarketplaceRequest(row) && (
                <>
                  <ProjectMarketplaceRetainedRow row={row} />
                  <ProjectMarketplaceCancellationControl row={row} />
                </>
              )}
              {row.kind === 'cutlist' &&
                row.state === 'draft' &&
                typeof row.input.cutlistParent === 'string' &&
                /^[0-9a-f-]{36}$/.test(row.input.cutlistParent) && (
                  <a
                    href={
                      '/dashboard/execution/cutlist/' +
                      row.input.cutlistParent +
                      '/cutlist'
                    }
                  >
                    {' '}
                    · Resume cutlist draft
                  </a>
                )}
              {row.kind === 'cutlist' && row.state === 'pending' && (
                <a
                  href={
                    row.input.id
                      ? '/dashboard/execution/cutlist/' +
                        row.input.id +
                        '/cutlist'
                      : '/dashboard/execution/cutlist/new#local-' + row.key
                  }
                >
                  {' '}
                  · Open cutlist
                </a>
              )}
              {localCutlistParent(row) && (
                <a
                  href={
                    '/dashboard/execution/cutlist/new#local-' +
                    localCutlistParent(row)
                  }
                >
                  {' '}
                  · Resume new project draft
                </a>
              )}
              {[
                'site',
                'project',
                'workflow',
                'record',
                'crm',
                'finance',
                'media',
                'defaults',
              ].includes(row.kind) && <WorkReview row={row} />}
              {row.kind === 'bill' && (
                <>
                  <a
                    href={
                      '/dashboard/billing/new?kind=' +
                      (row.input.kind === 'purchase_bill'
                        ? 'purchase_bill'
                        : 'sales_invoice') +
                      '#bill-' +
                      row.key
                    }
                  >
                    {' '}
                    · Review draft{' '}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('Discard this local draft?'))
                        void removeReviewed(row.key);
                    }}
                  >
                    Discard
                  </button>
                </>
              )}
              {row.kind === 'quote' &&
                (row.state === 'draft' ||
                  (row.state === 'pending' && Boolean(row.estimate))) && (
                  <a href={quotationPath + '#phone-' + row.key}>
                    {' '}
                    · Continue quotation
                  </a>
                )}
              {row.kind === 'sft' && row.state === 'draft' && !row.recovery && (
                <a
                  href={
                    '/dashboard/quotations/' +
                    String(row.input.id) +
                    '/studio?mode=sft'
                  }
                >
                  {' '}
                  · Continue measurements
                </a>
              )}
              {isQuotationCommand(row.kind) && (
                <a
                  href={
                    '/dashboard/quotations/' +
                    String(row.input.id) +
                    '/studio?' +
                    (row.kind !== 'conditions'
                      ? 'step=quote&mode=custom'
                      : 'step=' +
                        ((row.input.conditions as { kind?: string } | undefined)
                          ?.kind === 'payments'
                          ? 'payments'
                          : 'files'))
                  }
                >
                  {' '}
                  · Review saved section
                </a>
              )}
              {row.kind === 'operation' &&
                isOperationDraftAction(row.input.action) && (
                  <a
                    href={
                      '/dashboard/operations/command/' +
                      row.input.action +
                      '?id=' +
                      String(
                        (row.input.input as { id?: string } | undefined)?.id,
                      )
                    }
                  >
                    {' '}
                    · Review{' '}
                    {row.input.action === 'site_note'
                      ? 'site note'
                      : row.input.action === 'task_progress'
                        ? 'task progress'
                        : 'milestone'}{' '}
                    inputs
                  </a>
                )}
              {row.kind === 'boq' && row.state === 'pending' && (
                <a
                  href={
                    '/dashboard/execution/boq?open=' + row.key + '&mode=edit'
                  }
                >
                  {' '}
                  · Edit BOQ
                </a>
              )}
              {![
                'site',
                'project',
                'workflow',
                'record',
                'crm',
                'finance',
                'media',
                'defaults',
              ].includes(row.kind) &&
                (row.state === 'review' || row.state === 'sending') && (
                  <details>
                    <summary>Review phone copy</summary>
                    <pre
                      style={{
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {JSON.stringify(
                        { ...row.input, estimate: row.estimate },
                        null,
                        2,
                      )}
                    </pre>
                    {!row.recovery &&
                      !isQuotationCommand(row.kind) &&
                      row.kind !== 'operation' &&
                      !items.some(
                        (item) => localCutlistParent(item) === row.key,
                      ) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (
                              window.confirm(
                                'Discard this phone copy? Check your cloud record first.',
                              )
                            )
                              void removeReviewed(row.key);
                          }}
                        >
                          Discard phone copy
                        </button>
                      )}
                  </details>
                )}
            </div>
          ))}
        </details>
      )}
    </aside>
  );
}

function EarlierSaves() {
  const [items, setItems] = useState<RecoveryItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [preview, setPreview] = useState<Awaited<
    ReturnType<typeof inspectRecovery>
  > | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await task();
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : 'Reopen saved work to retry.',
      );
    } finally {
      setBusy(false);
    }
  }
  function load(cursor = '') {
    return run(async () => {
      const result = await recoveryPage(cursor);
      setItems(result.items ?? []);
      setNext(result.next ?? null);
      setPreview(null);
      if (!result.items?.length)
        setNotice(
          'No earlier copies are available with the current permissions on this page. Other saved work remains on this phone.',
        );
    });
  }
  return (
    <details>
      <summary>Earlier phone saves</summary>
      <p>
        Find work retained after workspace permissions changed. Restored work
        stays in review until you choose to continue.
      </p>
      <button type="button" disabled={busy} onClick={() => void load()}>
        Find earlier saves
      </button>
      {items.map((item) => (
        <div key={item.source + item.key + item.fingerprint}>
          <strong>{item.label || item.kind}</strong> · {item.state}
          {item.conflict && <span> · Server version changed; review only</span>}
          {item.file && (
            <span>
              {' '}
              · {item.file.name} ({Math.ceil(item.file.size / 1024)} KB)
            </span>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => setPreview(await inspectRecovery(item)))
            }
          >
            Review saved copy
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Restore this phone copy for review? It will not be sent.',
                )
              )
                void run(async () => {
                  const result = await restoreRecovery(item);
                  setItems((before) => before.filter((row) => row !== item));
                  setPreview(null);
                  setNotice(
                    result.already
                      ? 'This copy was already recovered. Review the current phone saves.'
                      : 'Phone copy recovered for review. Nothing was sent.',
                  );
                });
            }}
          >
            Restore for review
          </button>
        </div>
      ))}
      {next && (
        <button type="button" disabled={busy} onClick={() => void load(next)}>
          More earlier saves
        </button>
      )}
      {preview && (
        <section aria-label="Earlier phone copy">
          <strong>{preview.row.label}</strong>
          {preview.conflict && (
            <p>
              The server record has changed. This saved copy can be compared
              with the current record, but cannot be resubmitted from recovery.
            </p>
          )}
          <Fields values={preview.row.input} />
          {preview.row.estimate && <Fields values={preview.row.estimate} />}
        </section>
      )}
      <p role="status">{notice}</p>
    </details>
  );
}

function ContactSaves() {
  const [items, setItems] = useState<RecoveryItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [preview, setPreview] = useState<ContactInspection | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await task();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : 'Reopen the saved contact form to check it.',
      );
    } finally {
      setBusy(false);
    }
  }
  function load(cursor = '') {
    return run(async () => {
      const result = await contactRecoveryPage(cursor);
      setItems(result.items ?? []);
      setNext(result.next ?? null);
      setPreview(null);
      if (!result.items?.length)
        setNotice(
          'No earlier contact drafts are available with current access. Other saved text remains on this phone.',
        );
    });
  }
  return (
    <details>
      <summary>Earlier contact drafts</summary>
      <p>
        Open saved client details as an editable form. The current draft is
        preserved separately. Restoring does not create or send a quotation.
      </p>
      <button type="button" disabled={busy} onClick={() => void load()}>
        Find contact drafts
      </button>
      {items.map((item) => (
        <div key={item.source + item.fingerprint}>
          <strong>{item.label || 'Quotation contact draft'}</strong>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () =>
                setPreview(await inspectContactRecovery(item)),
              )
            }
          >
            Review contact copy
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await recoverContact(item, (view) =>
                  window.confirm(
                    view.currentExists
                      ? 'Open this earlier contact draft? Your current contact text will be preserved as a separate saved copy. No quotation will be created or sent.'
                      : 'Open this earlier contact draft as an editable form? No quotation will be created or sent.',
                  ),
                );
              })
            }
          >
            Open contact draft
          </button>
        </div>
      ))}
      {next && (
        <button type="button" disabled={busy} onClick={() => void load(next)}>
          More contact drafts
        </button>
      )}
      {preview && (
        <section aria-label="Saved contact comparison">
          <h3>Earlier contact text</h3>
          <Fields values={preview.draft.data} />
          {preview.currentDraft && (
            <>
              <h3>Current contact text</h3>
              <Fields values={preview.currentDraft.data} />
            </>
          )}
          {preview.currentExists && !preview.currentDraft && (
            <p>
              The current saved copy needs additional access. Its contents will
              remain preserved.
            </p>
          )}
        </section>
      )}
      <p role="status">{notice}</p>
      <button
        type="button"
        onClick={() =>
          window.location.assign(
            new URL('/dashboard/device-quotation', window.location.origin).href,
          )
        }
      >
        Reopen contact form
      </button>
    </details>
  );
}

function RecoveredReview({ row }: { row: PhoneRow }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  return (
    <div>
      {row.recovery?.ambiguous ? (
        <p>
          Earlier delivery was unconfirmed. Review the online record before
          making another entry. This copy will not be resent.
        </p>
      ) : row.recovery?.conflict ? (
        <p>
          The server record has changed. Compare this saved copy with the
          current record and reconcile it there. This copy stays on hold and
          will not be resent.
        </p>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            if (
              !window.confirm(
                row.recovery?.state === 'pending'
                  ? 'Resume this saved operation when Sync is enabled? Check the live record first. The server will recheck permissions and versions.'
                  : 'Continue editing this recovered draft? Nothing will be submitted by this action.',
              )
            )
              return;
            setBusy(true);
            setNotice('');
            try {
              await continueRecovered(row.key, row.recovery!.handle);
            } catch (error) {
              setNotice(
                error instanceof Error
                  ? error.message
                  : 'Reopen the recovered copy.',
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          {row.recovery?.state === 'pending'
            ? 'Resume pending sync'
            : 'Continue draft'}
        </button>
      )}
      <p role="status">{notice}</p>
    </div>
  );
}

function Fields({ values }: { values: Record<string, unknown> }) {
  return (
    <dl>
      {Object.entries(values).map(
        ([name, value]) =>
          value !== null &&
          value !== '' &&
          value !== undefined && (
            <div
              key={name}
              style={{ marginBlock: 6, overflowWrap: 'anywhere' }}
            >
              <dt style={{ fontWeight: 600 }}>{name.replaceAll('_', ' ')}</dt>
              <dd style={{ marginLeft: 12 }}>
                {typeof value === 'object' ? (
                  <Fields values={value as Record<string, unknown>} />
                ) : typeof value === 'string' &&
                  value.startsWith('data:image/') ? (
                  'Saved image'
                ) : (
                  String(value)
                )}
              </dd>
            </div>
          ),
      )}
    </dl>
  );
}
export function WorkReview({ row }: { row: PhoneRow }) {
  const receipt =
    row.kind === 'finance' && row.input.action === 'receipt_draft';
  const bundled =
    typeof window !== 'undefined' &&
    (window as Window & { businessBundledWorkspace?: boolean })
      .businessBundledWorkspace === true;
  const [notice, setNotice] = useState('');
  const [image, setImage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image);
    },
    [image],
  );
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await task();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Check phone storage.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details style={{ borderBottom: '1px solid #dbccc3', paddingBlock: 8 }}>
      <summary style={{ cursor: 'pointer' }}>
        Review {row.created ? new Date(row.created).toLocaleString() : ''}
      </summary>
      <Fields values={row.input} />
      {row.input.section === 'operation_create' && (
        <p>
          The original creation remains retained. Check the company register
          before starting another if its delivery is not confirmed.
        </p>
      )}
      {row.kind === 'site' && row.input.localPreparation === true && (
        <p>
          Draft saved on this phone. Reopen the original project form to finish
          it.
        </p>
      )}
      {row.kind === 'workflow' && row.input.localPreparation === true && (
        <p>
          Saved on phone only. Reopen Project Workflow to review these changes.
          Publishing requires a verified company workflow revision.
        </p>
      )}
      {receipt && typeof row.input.contract_id === 'string' && (
        <a
          href={
            '/dashboard/finance?tab=payments&contract_id=' +
            encodeURIComponent(row.input.contract_id)
          }
        >
          Review receipt in Finance
        </a>
      )}
      {row.file && (
        <p>
          {row.file.name} · {Math.ceil(row.file.size / 1024)} KB
        </p>
      )}
      {row.file && /^image\/(png|jpeg|webp)$/.test(row.file.type) && !image && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () =>
              setImage(URL.createObjectURL(await readAttachment(row))),
            )
          }
        >
          View saved photo
        </button>
      )}
      {image && (
        // eslint-disable-next-line @next/next/no-img-element -- Decrypted local blob URL, never sent to a server.
        <img alt="Saved evidence" src={image} style={{ maxWidth: '100%' }} />
      )}
      {row.state === 'draft' &&
        row.input.localPreparation !== true &&
        !receipt &&
        row.input.section !== 'attendance' &&
        !isProjectSchedule(row) &&
        !isProjectGate(row) &&
        !isProjectStageLifecycle(row) &&
        !isProjectMarketplaceRequest(row) &&
        !isProjectStageQc(row) &&
        !isProjectStageField(row) &&
        !isProjectMaterialTransition(row) &&
        !isProjectProcurement(row) &&
        !isProjectDailyReport(row) &&
        !isCompanySettings(row) &&
        !isOperationRequestRow(row) &&
        !isOperationWorkOrderRow(row) &&
        !isLegacyOperationRequestRow(row) &&
        !isLegacyOperationWorkOrderRow(row) &&
        !isOperationHandoverRow(row) &&
        !isLegacyOperationHandoverRow(row) &&
        !isOperationPlanRow(row) &&
        !isLegacyOperationPlanRow(row) &&
        !isOperationStructureRow(row) &&
        !isLegacyOperationStructureRow(row) &&
        !isOperationInspectionRow(row) &&
        !isOperationSnagRow(row) &&
        !isLegacyOperationInspectionRow(row) &&
        !isLegacyOperationSnagRow(row) &&
        !isOperationStockRow(row) &&
        !isLegacyOperationStockRow(row) &&
        !(row.kind === 'site' && row.input.operation === 'gate_add') &&
        !(row.kind === 'site' && row.input.operation === 'schedule') &&
        (bundled && !isProjectRoleDraft(row) ? (
          <p>
            This preparation is saved for review only. Its original values
            remain on this phone.
          </p>
        ) : (
          <button
            type="button"
            className="erp-button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Submit ' +
                    row.label +
                    ' to your company now? Check the live record first to avoid duplicates.',
                )
              )
                void run(() => submitDraft(row.key, draftReview(row)));
            }}
          >
            Submit online
          </button>
        ))}
      {row.state === 'sending' && (
        <p>
          Delivery not confirmed. Check the online record before making another
          entry.
        </p>
      )}
      {row.state !== 'pending' &&
        !(row.reviewedProjectRole && row.state !== 'done') &&
        !(
          row.kind === 'site' &&
          ['materials', 'plan', 'curing'].includes(
            String(row.input.operation),
          ) &&
          row.state !== 'done'
        ) &&
        (row.input.section !== 'operation_create' || row.state === 'done') &&
        !row.recovery &&
        !isProjectSchedule(row) &&
        !isProjectGate(row) &&
        !isProjectStageLifecycle(row) &&
        !isProjectMarketplaceRequest(row) &&
        !isProjectStageQc(row) &&
        !isProjectStageField(row) &&
        !isProjectMaterialTransition(row) &&
        !isProjectProcurement(row) &&
        !isProjectDailyReport(row) &&
        !isCompanySettings(row) &&
        !isOperationRequestRow(row) &&
        !isOperationWorkOrderRow(row) &&
        !isLegacyOperationRequestRow(row) &&
        !isLegacyOperationWorkOrderRow(row) &&
        !isOperationHandoverRow(row) &&
        !isLegacyOperationHandoverRow(row) &&
        !isOperationPlanRow(row) &&
        !isLegacyOperationPlanRow(row) &&
        !isOperationStructureRow(row) &&
        !isLegacyOperationStructureRow(row) &&
        !isOperationInspectionRow(row) &&
        !isOperationSnagRow(row) &&
        !isLegacyOperationInspectionRow(row) &&
        !isLegacyOperationSnagRow(row) &&
        !isOperationStockRow(row) &&
        !isLegacyOperationStockRow(row) &&
        !(row.kind === 'site' && row.input.operation === 'gate_add') &&
        !(row.kind === 'site' && row.input.operation === 'schedule') && (
          <button
            type="button"
            className="erp-button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Remove this phone copy including its attachment? A submission already in progress cannot be cancelled.',
                )
              )
                void run(() => removeReviewed(row.key));
            }}
          >
            Discard phone copy
          </button>
        )}
      <p role="status">{notice}</p>
    </details>
  );
}
