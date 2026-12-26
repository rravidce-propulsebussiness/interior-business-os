import { useEffect } from 'react';
import { phoneState } from '@dash/phone-editor';
import { changeClientAccess } from './client-access.mjs';
export function useRealtimeRefresh({ scope, refresh }) {
  useEffect(() => {
    if (!scope) return;
    window.addEventListener('online', refresh);
    window.addEventListener('business-inbox-refresh', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('business-inbox-refresh', refresh);
    };
  }, [scope, refresh]);
}
const unavailable = async () => ({
  success: false,
  ok: false,
  saved: false,
  status: 'error',
  error: 'Open the connected workspace for this action.',
  message: 'Open the connected workspace for this action.',
});
export {
  unavailable as recordEmployeeAttendance,
  unavailable as recordEmployeeSalary,
  unavailable as reviewEmployeeProof,
  unavailable as saveEmployeeProfile,
  unavailable as saveEmployeeProof,
  unavailable as saveGstDocument,
  unavailable as duplicateConstructionPackage,
  unavailable as deleteConstructionPackage,
  unavailable as installConstructionBrochurePackages,
  unavailable as duplicateQuotationPackage,
  unavailable as deleteQuotationPackage,
  unavailable as saveQuotationPackage,
  unavailable as saveConstructionPackage,
  unavailable as saveConstructionRate,
  unavailable as saveCustomPackageSettings,
  unavailable as quotationCommand,
  unavailable as applyIndustryQuotationPackage,
  unavailable as addInteriorStudioLine,
  unavailable as markQuotationFinal,
  unavailable as authorizeWhatsAppPdfAttachment,
  unavailable as bulkUpdateLeads,
  unavailable as changeLeadPriority,
  unavailable as connectPropulseLeads,
  unavailable as createQuickLead,
  unavailable as createStudioQuotation,
  unavailable as disconnectPropulseLeads,
  unavailable as initializeCrmForImports,
  unavailable as loadLeadBrochureAutomationData,
  unavailable as logLeadUpdate,
  unavailable as openOrCreateWonLeadProject,
  unavailable as previewConstructionPackage,
  unavailable as removeManualBoq,
  unavailable as runCrmCommand,
  unavailable as operationCommand,
  unavailable as submitOperationWorkOrder,
  unavailable as lookupOperationWorkOrder,
  unavailable as submitOperationRequest,
  unavailable as lookupOperationRequest,
  unavailable as siteCommand,
  unavailable as saveTaskProgress,
  unavailable as saveCustomBrandQuote,
  unavailable as saveInteriorDefaults,
  unavailable as saveInteriorProject,
  unavailable as saveLeadBrochureAutomation,
  unavailable as saveProjectSite,
  unavailable as saveCommercial,
  unavailable as saveCrm,
  unavailable as classifyLead,
  unavailable as removeProjectKeepQuotations,
  unavailable as linkSavedQuotationToProject,
  unavailable as saveMaterialDelivery,
  unavailable as saveMaterialOrderAmount,
  unavailable as saveMaterialOrderPermission,
  unavailable as saveProjectStageItem,
  unavailable as updateWorkItem,
  unavailable as requestWorkItemMaterials,
  unavailable as recordDesignClientDecision,
  unavailable as setAdvanceBeforeDesign,
  unavailable as saveProjectItemSchedule,
  unavailable as recordOnsiteStageQcItem,
  unavailable as saveConstructionStageExecution,
  unavailable as createCuringPlan,
  unavailable as recordCuringRound,
  unavailable as attachCuringRoundPhoto,
  unavailable as uploadProjectSiteMedia,
  unavailable as recordHomeownerDirectSupplierCashPayment,
  unavailable as saveProjectMaterials,
  unavailable as saveConstructionPaymentDefaults,
  unavailable as requestMaterialFromMarketplace,
  unavailable as syncConstructionFromProjectAgreement,
  unavailable as linkConstructionStageRecord,
  unavailable as assignConstructionRole,
  unavailable as deactivateConstructionRole,
  unavailable as createAgreementException,
  unavailable as saveSignedAgreement,
  unavailable as waiveProjectAdvance,
  unavailable as prepareAgreementFromProjectQuote,
  unavailable as prepareProjectAdvanceInvoice,
  unavailable as saveProjectSiteSurvey,
  unavailable as financeCommand,
  unavailable as submitProjectDrawing,
  unavailable as saveBoqRates,
  unavailable as saveManualBoq,
  unavailable as scheduleLeadActivity,
  unavailable as completeLeadActivity,
  unavailable as scheduleLeadFollowUp,
  unavailable as syncPropulseLeads,
};
export async function operationChoices() {
  throw Error('Connect to load these operation choices.');
}
export async function signOut() {
  try {
    const res = await fetch('/api/mobile/logout', {
      method: 'POST',
      headers: {
        'X-Workspace-Scope':
          document.getElementById('workspace').dataset.editorOwner,
      },
    });
    if (res.ok && (await res.json()).signedOut === true) {
      location.replace('/login');
      return;
    }
  } catch {
    /* Connection failed. Keep the session until confirmed. */
  }
  window.alert('Sign out was not confirmed. Reconnect and try again.');
}

export const submitOperationHandover = unavailable;
export const lookupOperationHandover = unavailable;

export const submitOperationPlan = unavailable;
export const lookupOperationPlan = unavailable;

export const submitOperationStructure = unavailable;
export const lookupOperationStructure = unavailable;

export const submitOperationInspection = unavailable;
export const lookupOperationInspection = unavailable;
export const submitOperationStock = unavailable;
export const lookupOperationStock = unavailable;

export const submitOperationSnag = unavailable;
export const lookupOperationSnag = unavailable;

export function setClientProjectAccess(input) {
  return changeClientAccess(
    input,
    phoneState,
    () => document.getElementById('workspace')?.dataset.editorOwner,
  );
}
export const submitOperationAdmin = unavailable;
export const lookupOperationAdmin = unavailable;

export { unavailable as markNotification, unavailable as savePreferences };
