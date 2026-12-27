import type {
  ProjectScheduleTarget,
  ProjectScheduleForm,
} from './projects/project-schedule-types';
import {
  PROJECT_GATE_KINDS,
  type ProjectGateForm,
} from './projects/project-gate-types';

type Input = Record<string, unknown>;
export type ContactDraft = {
  key: string;
  leadId: string;
  industryKey: string;
  data: {
    clientName: string;
    phone: string;
    email: string;
    location: string;
    plotSize: string;
    projectType: string;
    notes: string;
  };
};
export type ContactInspection = {
  draft: ContactDraft;
  currentDraft?: ContactDraft | null;
  currentExists: boolean;
  contactToken: string;
};
export type QuotationDraftSection =
  'terms' | 'payments' | 'custom-pricing' | 'interior';
export type QuotationCommandKind =
  'conditions' | 'custom-brand' | 'interior-line' | 'interior-package';
export function isQuotationCommand(kind: string): kind is QuotationCommandKind {
  return [
    'conditions',
    'custom-brand',
    'interior-line',
    'interior-package',
  ].includes(kind);
}
function quotationRevision(kind: string) {
  return kind === 'sft' || isQuotationCommand(kind);
}
export type QuotationDraftView = {
  values: Input | null;
  version: number;
  currentVersion: number;
  conflict: boolean;
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  message: string;
};
export type QuotationDraftHistory = {
  items: Array<{
    id: string;
    version: number;
    status: 'done';
    values: Input;
    kind?: QuotationCommandKind;
  }>;
  next: string | null;
};
export type QuotationDraftSession = {
  readonly view: QuotationDraftView;
  save: (values: Input) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: (values: Input) => Promise<void>;
  history: (cursor?: string) => Promise<QuotationDraftHistory>;
};
export type OperationDraftAction =
  'milestone_progress' | 'site_note' | 'task_progress';
export function isOperationDraftAction(
  value: unknown,
): value is OperationDraftAction {
  return (
    value === 'milestone_progress' ||
    value === 'site_note' ||
    value === 'task_progress'
  );
}
export type OperationDraftView = QuotationDraftView & {
  canStartCurrent: boolean;
  canStartFresh: boolean;
};
export type OperationDraftHistory = {
  items: Array<{
    id: string;
    version: number;
    status: 'draft' | 'done';
    values: Input;
  }>;
  next: string | null;
};
export type OperationDraftSession = {
  readonly view: OperationDraftView;
  save: (values: Input) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: (values: Input) => Promise<void>;
  startFresh: (values: Input) => Promise<void>;
  history: (cursor?: string) => Promise<OperationDraftHistory>;
};
export type ProjectScheduleDraftValues = { form: ProjectScheduleForm };
export type ProjectScheduleDraftView = QuotationDraftView & {
  target: ProjectScheduleTarget;
  currentTarget: ProjectScheduleTarget;
  currentValues: Input | null;
  canStartCurrent: boolean;
  canStartFresh: boolean;
};
export type ProjectScheduleDraftHistory = {
  items: Array<{
    id: string;
    version: number;
    status: 'draft' | 'done';
    values: Input;
    target: ProjectScheduleTarget;
  }>;
  next: string | null;
};
export type ProjectScheduleDraftSession = {
  readonly view: ProjectScheduleDraftView;
  save: (values: ProjectScheduleDraftValues) => Promise<void>;
  submit: () => Promise<void>;
  startCurrent: (values: ProjectScheduleDraftValues) => Promise<void>;
  startFresh: (values: ProjectScheduleDraftValues) => Promise<void>;
  history: (cursor?: string) => Promise<ProjectScheduleDraftHistory>;
};
export type ProjectGateDraftValues = { form: ProjectGateForm };
export type ProjectGateDraftView = {
  projectId: string;
  draftId: string | null;
  values: ProjectGateDraftValues | null;
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canStartAnother: boolean;
  canSaveDraft: boolean;
  canSubmit: boolean;
  canWriteNext: boolean;
};
export type ProjectGateDraftHistory = {
  items: {
    id: string;
    status: 'pending' | 'sending' | 'review' | 'done';
    values: ProjectGateDraftValues;
    entryId?: string;
    submissionId: string;
  }[];
  next: string | null;
};
export type ProjectGateDraftSession = {
  readonly view: ProjectGateDraftView;
  save: (values: ProjectGateDraftValues) => Promise<void>;
  submit: () => Promise<void>;
  startAnother: () => Promise<void>;
  writeNext: () => Promise<void>;
  history: (cursor?: string) => Promise<ProjectGateDraftHistory>;
};
export type PhoneRow = {
  key: string;
  kind:
    | 'boq'
    | 'quote'
    | 'sft'
    | QuotationCommandKind
    | 'operation'
    | 'bill'
    | 'site'
    | 'cutlist'
    | 'finance'
    | 'media'
    | 'defaults'
    | 'crm'
    | 'project'
    | 'record'
    | 'workflow';
  file?: {
    key?: string;
    name: string;
    type: string;
    size: number;
    sha256?: string;
  };
  created?: number;
  label: string;
  input: Input;
  state: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  error?: string;
  remote?: string;
  estimate?: Input;
  pricingDraft?: Input;
  floors?: number;
  reviewedProcurement?: string;
  reviewedProjectRole?: string;
  operationCreation?: string;
  operationRequest?: {
    format: 1;
    sourceId: string;
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  operationWorkOrder?: {
    format: 1;
    sourceId: string;
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  operationHandover?: {
    format: 1;
    sourceId: string;
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  operationPlan?: {
    format: 1;
    sourceId: string;
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  operationStructure?: {
    format: 1;
    sourceId: string;
    planId: string;
    mode: 'creation' | 'record';
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  operationInspection?: {
    format: 1;
    sourceId: string;
    mode: 'creation' | 'record';
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  operationSnag?: {
    format: 1;
    sourceId: string;
    mode: 'creation' | 'record';
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  operationStock?: {
    format: 1;
    sourceId: string;
    mode: 'creation';
    recordId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectSchedule?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectGate?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectStageLifecycle?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectMarketplaceRequest?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectStageQc?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectStageField?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectMaterialTransition?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectProcurement?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  companySettings?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  projectDailyReport?: {
    format: 1;
    sourceId: string;
    epoch: string;
    receiptVersion?: 1;
  };
  recovery?: {
    handle: string;
    state: string;
    ambiguous: boolean;
    conflict?: boolean;
  };
};
export type RecoveryItem = {
  source: string;
  key: string;
  fingerprint: string;
  kind: string;
  label: string;
  state: string;
  conflict?: boolean;
  file?: PhoneRow['file'];
};
type QuotationCommandReply = {
  row?: PhoneRow;
  claim?: string;
  held?: boolean;
  resolved?: boolean;
  acknowledged?: boolean;
  revisionId?: string;
};
type Store = {
  attachmentIntegrity?: boolean;
  syncConnected?: boolean;
  reviewedProcurement?: number;
  projectRoleReview?: number;
  rows: PhoneRow[];
  version: number;
  generation?: string;
  projectStageLifecycleDrafts?: number;
  projectStageLifecycleCancellations?: number;
  projectStageLifecycleCancellationAvailable?: boolean;
  projectMarketplaceRequestDrafts?: number;
  projectMarketplaceRequestCancellations?: number;
  projectMarketplaceRequestCancellationAvailable?: boolean;
  projectMarketplaceRequestSavedAvailable?: boolean;
  projectStageQcDrafts?: number;
  projectStageQcAttachments?: number;
  projectStageQcCancellations?: number;
  projectStageQcSavedAvailable?: boolean;
  projectStageQcCancellationAvailable?: boolean;
  projectStageFieldDrafts?: number;
  projectStageFieldAttachments?: number;
  projectStageFieldCancellations?: number;
  projectStageFieldSavedAvailable?: boolean;
  projectStageFieldCancellationAvailable?: boolean;
  projectMaterialTransitionDrafts?: number;
  projectMaterialTransitionCancellations?: number;
  projectMaterialTransitionSavedAvailable?: boolean;
  projectMaterialTransitionCancellationAvailable?: boolean;
  projectProcurementDrafts?: number;
  projectProcurementCancellations?: number;
  projectProcurementSavedAvailable?: boolean;
  projectProcurementCancellationAvailable?: boolean;
  operationRequestDrafts?: number;
  operationWorkOrderDrafts?: number;
  operationRequestCancellations?: number;
  operationWorkOrderCancellations?: number;
  operationRequestSavedAvailable?: boolean;
  operationWorkOrderSavedAvailable?: boolean;
  operationRequestCancellationAvailable?: boolean;
  operationWorkOrderCancellationAvailable?: boolean;
  operationHandoverDrafts?: number;
  operationHandoverCancellations?: number;
  operationHandoverSavedAvailable?: boolean;
  operationHandoverCancellationAvailable?: boolean;
  operationPlanDrafts?: number;
  operationPlanCancellations?: number;
  operationPlanSavedAvailable?: boolean;
  operationPlanCancellationAvailable?: boolean;
  operationStructureDrafts?: number;
  operationStructureCancellations?: number;
  operationStructureSavedAvailable?: boolean;
  operationStructureCancellationAvailable?: boolean;
  operationInspectionDrafts?: number;
  operationInspectionCancellations?: number;
  operationInspectionSavedAvailable?: boolean;
  operationInspectionCancellationAvailable?: boolean;
  operationAdminDrafts?: number;
  operationSnagDrafts?: number;
  operationSnagCancellations?: number;
  operationSnagSavedAvailable?: boolean;
  operationSnagCancellationAvailable?: boolean;
  operationStockDrafts?: number;
  operationStockCancellations?: number;
  operationStockSavedAvailable?: boolean;
  operationStockCancellationAvailable?: boolean;
  protectedOriginals?: number;
  protectedOriginalsAvailable?: boolean;
  companySettingsDrafts?: number;
  companySettingsAttachments?: number;
  companySettingsCancellations?: number;
  companySettingsSavedAvailable?: boolean;
  companySettingsCancellationAvailable?: boolean;
  projectDailyReportDrafts?: number;
  projectDailyReportCancellations?: number;
  projectDailyReportSavedAvailable?: boolean;
  projectDailyReportCancellationAvailable?: boolean;
  localCutlistDrafts?: number;
  localCutlistDraft?: {
    promoted?: boolean;
    remote?: string;
    version?: number;
    key?: string;
    editToken?: string;
  };
  contactToken?: string;
  contactRecovery?: ContactInspection;
  quotationDraft?: QuotationDraftView & {
    supported: boolean;
    token: string;
    history?: QuotationDraftHistory;
  };
  conditionsCommand?: QuotationCommandReply;
  quotationCommand?: QuotationCommandReply;
  operationDraft?: QuotationDraftView & {
    supported: boolean;
    token: string;
    history?: OperationDraftHistory;
    canStartCurrent?: boolean;
    canStartFresh?: boolean;
  };
  operationCommand?: Omit<QuotationCommandReply, 'revisionId'> & {
    sourceId?: string;
    projectId?: string;
  };
  projectScheduleDraft?: Omit<
    ProjectScheduleDraftView,
    'canStartCurrent' | 'canStartFresh'
  > & {
    supported: boolean;
    token: string;
    canStartCurrent?: boolean;
    canStartFresh?: boolean;
    history?: ProjectScheduleDraftHistory;
  };
  projectScheduleCommand?: Omit<QuotationCommandReply, 'revisionId'> & {
    sourceId?: string;
    projectId?: string;
    receiptProof?: string;
    reconciled?: boolean;
  };
  projectGateDraft?: Omit<
    ProjectGateDraftView,
    | 'canStartAnother'
    | 'draftId'
    | 'canSaveDraft'
    | 'canSubmit'
    | 'canWriteNext'
  > & {
    supported: boolean;
    token: string;
    canStartAnother?: boolean;
    draftId?: string | null;
    canSaveDraft?: boolean;
    canSubmit?: boolean;
    canWriteNext?: boolean;
    history?: ProjectGateDraftHistory;
  };
  projectGateCommand?: Omit<QuotationCommandReply, 'revisionId'> & {
    projectId?: string;
    receiptProof?: string;
    reconciled?: boolean;
  };
  projectStageLifecycleDraft?: unknown;
  projectStageLifecycleCancellation?: unknown;
  projectMarketplaceRequestDraft?: unknown;
  projectMarketplaceRequestCancellation?: unknown;
  projectStageQcDraft?: unknown;
  projectStageFieldDraft?: unknown;
  projectStageQcAttachment?: unknown;
  projectStageFieldAttachment?: unknown;
  projectStageQcCancellation?: unknown;
  projectStageFieldCancellation?: unknown;
  projectMaterialTransitionDraft?: unknown;
  projectMaterialTransitionCancellation?: unknown;
  projectProcurementDraft?: unknown;
  projectProcurementCancellation?: unknown;
  operationRequestDraft?: unknown;
  operationWorkOrderDraft?: unknown;
  operationRequestCancellation?: unknown;
  operationWorkOrderCancellation?: unknown;
  operationHandoverDraft?: unknown;
  operationHandoverCancellation?: unknown;
  operationPlanDraft?: unknown;
  operationPlanCancellation?: unknown;
  operationStructureDraft?: unknown;
  operationStructureCancellation?: unknown;
  operationInspectionDraft?: unknown;
  operationInspectionCancellation?: unknown;
  operationAdminDraft?: unknown;
  operationSnagDraft?: unknown;
  operationSnagCancellation?: unknown;
  operationStockDraft?: unknown;
  operationStockCancellation?: unknown;
  protectedOriginal?: unknown;
  companySettingsDraft?: unknown;
  companySettingsAttachment?: unknown;
  companySettingsCancellation?: unknown;
  projectDailyReportDraft?: unknown;
  projectDailyReportCancellation?: unknown;
  recoveryAvailable?: boolean;
  recovery?: {
    items?: RecoveryItem[];
    next?: string | null;
    restored?: boolean;
    already?: boolean;
    continued?: boolean;
    conflict?: boolean;
    contactToken?: string;
    reopen?: string;
  };
  recoveryRow?: PhoneRow;
};
type Bridge = {
  postMessage: (message: string) => void;
  onmessage: ((event: { data: string }) => void) | null;
};
type Device = Window & {
  businessEditorBusy?: boolean;
  businessBundledWorkspace?: boolean;
  BusinessEditorStore?: Bridge;
  businessPhoneOffline?: () => boolean;
};
export function phoneOffline() {
  return (
    typeof window !== 'undefined' &&
    (window as Device).businessPhoneOffline?.() === true
  );
}
export function hasPhone() {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as Device).BusinessEditorStore)
  );
}
function owner() {
  return document.querySelector<HTMLElement>('[data-editor-owner]')?.dataset
    .editorOwner;
}
const unavailable =
  'Phone storage unavailable. Connect once and reopen the dashboard.';
class StorageTimeout extends Error {}
let transaction = Promise.resolve();
type NativeAuthorization = {
  revocations: number;
  generations: WeakMap<Bridge, string>;
};
const nativeAuthorizations = new WeakMap<object, NativeAuthorization>();
function nativeAuthorization() {
  let state = nativeAuthorizations.get(window);
  if (!state) {
    state = { revocations: 0, generations: new WeakMap() };
    nativeAuthorizations.set(window, state);
    const current = state;
    window.addEventListener?.('business-access-revoked', () => {
      current.revocations += 1;
    });
  }
  return state;
}
type Exchange = (
  data?:
    | Store
    | { contactDraft: Input; contactToken: string }
    | { part: string; index: number; data?: string }
    | { recovery: Input }
    | { quotationDraft: Input }
    | { conditionsCommand: Input }
    | { quotationCommand: Input }
    | { operationDraft: Input }
    | { operationCommand: Input }
    | { projectScheduleDraft: Input }
    | { projectScheduleCommand: Input }
    | { projectGateDraft: Input }
    | { projectGateCommand: Input }
    | { projectStageLifecycleDraft: Input }
    | { projectStageLifecycleCancellation: Input }
    | { projectMarketplaceRequestDraft: Input }
    | { projectMarketplaceRequestCancellation: Input }
    | { projectStageQcDraft: Input }
    | { projectStageFieldDraft: Input }
    | { projectStageQcAttachment: Input }
    | { projectStageFieldAttachment: Input }
    | { projectStageQcCancellation: Input }
    | { projectStageFieldCancellation: Input }
    | { projectMaterialTransitionDraft: Input }
    | { projectMaterialTransitionCancellation: Input }
    | { projectProcurementDraft: Input }
    | { projectProcurementCancellation: Input }
    | { operationRequestDraft: Input }
    | { operationWorkOrderDraft: Input }
    | { operationRequestCancellation: Input }
    | { operationWorkOrderCancellation: Input }
    | { operationHandoverDraft: Input }
    | { operationHandoverCancellation: Input }
    | { operationPlanDraft: Input }
    | { operationPlanCancellation: Input }
    | { operationStructureDraft: Input }
    | { operationStructureCancellation: Input }
    | { operationInspectionDraft: Input }
    | { operationInspectionCancellation: Input }
    | { operationAdminDraft: Input }
    | { operationSnagDraft: Input }
    | { operationSnagCancellation: Input }
    | { operationStockDraft: Input }
    | { operationStockCancellation: Input }
    | { protectedOriginal: Input }
    | { companySettingsDraft: Input }
    | { companySettingsAttachment: Input }
    | { companySettingsCancellation: Input }
    | { projectDailyReportDraft: Input }
    | { projectDailyReportCancellation: Input }
    | { localCutlistDraft: Input; version: number },
) => Promise<
  Store & { data?: string; written?: boolean; stagedBytes?: number }
>;
function transact<T>(task: (send: Exchange) => Promise<T>): Promise<T> {
  const account = owner();
  const run = transaction.then(async () => {
    const bridge = (window as Device).BusinessEditorStore;
    if (!bridge || !account || owner() !== account) throw Error(unavailable);
    let generation: string | undefined;
    const exchange: Exchange = (change) =>
      new Promise<Store>((resolve, reject) => {
        const id = crypto.randomUUID();
        const timeout = window.setTimeout(
          () =>
            reject(
              new StorageTimeout(
                'Save unconfirmed. Reopen to check before retrying.',
              ),
            ),
          15000,
        );
        bridge.onmessage = (event) => {
          const result = JSON.parse(event.data);
          if (result.id !== id) return;
          window.clearTimeout(timeout);
          if (!result.ok || owner() !== account)
            reject(
              Error(
                result.message ||
                  'Could not confirm phone storage. Check available space and reopen the page.',
              ),
            );
          else {
            if (typeof result.generation === 'string') {
              generation = result.generation;
              nativeAuthorization().generations.set(bridge, result.generation);
            }
            resolve(result);
          }
        };
        bridge.postMessage(
          JSON.stringify({
            owner: account,
            id,
            ...(generation ? { generation } : {}),
            ...change,
          }),
        );
      });
    const send: Exchange = async (change) => {
      if (change && !generation) await exchange();
      return exchange(change);
    };
    return task(send);
  });
  transaction = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Keep lifecycle forms on the existing serialized, generation-checked native
 * channel. The caller validates its fixed reply schema; this channel cannot
 * dispatch a server command or adopt another signed-in account. */
export function openProjectStageLifecycleChannel(): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the stage action.');
  };
  return {
    exchange: async (request) => {
      current();
      // Copy before waiting for another form's storage transaction. Mutating
      // an object after the click must not change the retained command.
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          state.projectStageLifecycleDrafts !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error('Update the Android app and reopen the stage action.');
        const reply = await send({ projectStageLifecycleDraft: pinned });
        current();
        return reply.projectStageLifecycleDraft;
      });
    },
  };
}

/** Cancellation is a separate, native-proven operation. This channel cannot
 * send, resolve, remove or rearm a generic queue row. */
export function openProjectStageLifecycleCancellationChannel(): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the retained stage command.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          state.projectStageLifecycleCancellations !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to review cancellation safely. The original stage command remains retained.',
          );
        const reply = await send({
          projectStageLifecycleCancellation: pinned,
        });
        current();
        return reply.projectStageLifecycleCancellation;
      });
    },
  };
}

function openProjectMarketplaceRequestNativeChannel(
  mode: 'draft' | 'cancellation',
): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved supplier request.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        const capability =
          mode === 'draft'
            ? state.projectMarketplaceRequestDrafts
            : state.projectMarketplaceRequestCancellations;
        if (
          capability !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use retained supplier requests. Earlier selected offers remain saved.',
          );
        const reply = await send(
          mode === 'draft'
            ? { projectMarketplaceRequestDraft: pinned }
            : { projectMarketplaceRequestCancellation: pinned },
        );
        current();
        return mode === 'draft'
          ? reply.projectMarketplaceRequestDraft
          : reply.projectMarketplaceRequestCancellation;
      });
    },
  };
}

/** Dedicated native storage only; these channels never dispatch supplier orders. */
export function openProjectMarketplaceRequestChannel() {
  return openProjectMarketplaceRequestNativeChannel('draft');
}
export function openProjectMarketplaceRequestCancellationChannel() {
  return openProjectMarketplaceRequestNativeChannel('cancellation');
}

function openProjectStageQcNativeChannel(
  mode: 'draft' | 'attachment' | 'cancellation',
): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error(
        'The account changed. Reopen the retained QC finding and photograph.',
      );
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        const capability =
          mode === 'draft'
            ? state.projectStageQcDrafts
            : mode === 'attachment'
              ? state.projectStageQcAttachments
              : state.projectStageQcCancellations;
        if (
          capability !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use retained on-site QC. Existing findings and photographs remain saved.',
          );
        const reply = await send(
          mode === 'draft'
            ? { projectStageQcDraft: pinned }
            : mode === 'attachment'
              ? { projectStageQcAttachment: pinned }
              : { projectStageQcCancellation: pinned },
        );
        current();
        return mode === 'draft'
          ? reply.projectStageQcDraft
          : mode === 'attachment'
            ? reply.projectStageQcAttachment
            : reply.projectStageQcCancellation;
      });
    },
  };
}
export function openProjectStageQcChannel() {
  return openProjectStageQcNativeChannel('draft');
}
export function openProjectStageQcAttachmentChannel() {
  return openProjectStageQcNativeChannel('attachment');
}
export function openProjectStageQcCancellationChannel() {
  return openProjectStageQcNativeChannel('cancellation');
}
function openProjectStageFieldNativeChannel(
  mode: 'draft' | 'attachment' | 'cancellation',
): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error(
        'The account changed. Reopen the retained field work and photograph.',
      );
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        const capability =
          mode === 'draft'
            ? state.projectStageFieldDrafts
            : mode === 'attachment'
              ? state.projectStageFieldAttachments
              : state.projectStageFieldCancellations;
        if (
          capability !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use retained field work. Existing work commands and photographs remain saved.',
          );
        const reply = await send(
          mode === 'draft'
            ? { projectStageFieldDraft: pinned }
            : mode === 'attachment'
              ? { projectStageFieldAttachment: pinned }
              : { projectStageFieldCancellation: pinned },
        );
        current();
        return mode === 'draft'
          ? reply.projectStageFieldDraft
          : mode === 'attachment'
            ? reply.projectStageFieldAttachment
            : reply.projectStageFieldCancellation;
      });
    },
  };
}
export function openProjectStageFieldChannel() {
  return openProjectStageFieldNativeChannel('draft');
}
export function openProjectStageFieldAttachmentChannel() {
  return openProjectStageFieldNativeChannel('attachment');
}
export function openProjectStageFieldCancellationChannel() {
  return openProjectStageFieldNativeChannel('cancellation');
}
function openCompanySettingsNativeChannel(
  mode: 'draft' | 'attachment' | 'cancellation',
): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error(
        'The account changed. Reopen the saved company settings and original images.',
      );
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        const capability =
          mode === 'draft'
            ? state.companySettingsDrafts
            : mode === 'attachment'
              ? state.companySettingsAttachments
              : state.companySettingsCancellations;
        if (
          capability !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved company settings. Original settings and images remain saved.',
          );
        const reply = await send(
          mode === 'draft'
            ? { companySettingsDraft: pinned }
            : mode === 'attachment'
              ? { companySettingsAttachment: pinned }
              : { companySettingsCancellation: pinned },
        );
        current();
        return mode === 'draft'
          ? reply.companySettingsDraft
          : mode === 'attachment'
            ? reply.companySettingsAttachment
            : reply.companySettingsCancellation;
      });
    },
  };
}
export function openCompanySettingsChannel() {
  return openCompanySettingsNativeChannel('draft');
}
export function openCompanySettingsAttachmentChannel() {
  return openCompanySettingsNativeChannel('attachment');
}
export function openCompanySettingsCancellationChannel() {
  return openCompanySettingsNativeChannel('cancellation');
}
function openProjectDailyReportNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the retained daily report.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        const capability =
          mode === 'draft'
            ? state.projectDailyReportDrafts
            : state.projectDailyReportCancellations;
        if (
          capability !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use retained daily reports. Earlier work updates remain saved.',
          );
        const reply = await send(
          mode === 'draft'
            ? { projectDailyReportDraft: pinned }
            : { projectDailyReportCancellation: pinned },
        );
        current();
        return mode === 'draft'
          ? reply.projectDailyReportDraft
          : reply.projectDailyReportCancellation;
      });
    },
  };
}
/** The native queue owns report delivery; these pinned channels only store or
 * inspect original entries and request explicit receipt/cancellation review. */
export function openProjectDailyReportChannel() {
  return openProjectDailyReportNativeChannel('draft');
}
export function openProjectDailyReportCancellationChannel() {
  return openProjectDailyReportNativeChannel('cancellation');
}
function openProjectMaterialTransitionNativeChannel(
  mode: 'draft' | 'cancellation',
): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the retained material command.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        const capability =
          mode === 'draft'
            ? state.projectMaterialTransitionDrafts
            : state.projectMaterialTransitionCancellations;
        if (
          capability !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use retained material commands. Earlier work updates remain saved.',
          );
        const reply = await send(
          mode === 'draft'
            ? { projectMaterialTransitionDraft: pinned }
            : { projectMaterialTransitionCancellation: pinned },
        );
        current();
        return mode === 'draft'
          ? reply.projectMaterialTransitionDraft
          : reply.projectMaterialTransitionCancellation;
      });
    },
  };
}
/** The native queue owns material delivery; these pinned channels only store or
 * inspect original entries and request explicit receipt/cancellation review. */
export function openProjectMaterialTransitionChannel() {
  return openProjectMaterialTransitionNativeChannel('draft');
}
export function openProjectMaterialTransitionCancellationChannel() {
  return openProjectMaterialTransitionNativeChannel('cancellation');
}
function openProjectProcurementNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error(
        'The account changed. Reopen the retained procurement command.',
      );
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        const capability =
          mode === 'draft'
            ? state.projectProcurementDrafts
            : state.projectProcurementCancellations;
        if (
          capability !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use retained procurement commands. Earlier authority and cash records remain saved.',
          );
        const reply = await send(
          mode === 'draft'
            ? { projectProcurementDraft: pinned }
            : { projectProcurementCancellation: pinned },
        );
        current();
        return mode === 'draft'
          ? reply.projectProcurementDraft
          : reply.projectProcurementCancellation;
      });
    },
  };
}
/** The native queue alone dispatches procurement commands. These channels
 * preserve preparation and inspect the original outcome or cancellation. */
export function openProjectProcurementChannel() {
  return openProjectProcurementNativeChannel('draft');
}
export function openProjectProcurementCancellationChannel() {
  return openProjectProcurementNativeChannel('cancellation');
}

function openOperationRequestNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationRequestDrafts
      : state.operationRequestCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved material request.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved material requests. Earlier requests remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error(
            'The workspace changed. Reopen the saved material request.',
          );
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationRequestDraft: pinned }
            : { operationRequestCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error(
            'The workspace changed. Reopen the saved material request.',
          );
        return mode === 'draft'
          ? reply.operationRequestDraft
          : reply.operationRequestCancellation;
      });
    },
  };
}
/** Native storage owns request identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationRequestChannel() {
  return openOperationRequestNativeChannel('draft');
}
export function openOperationRequestCancellationChannel() {
  return openOperationRequestNativeChannel('cancellation');
}

function openOperationWorkOrderNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationWorkOrderDrafts
      : state.operationWorkOrderCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved work order.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved work orders. Earlier work orders remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error('The workspace changed. Reopen the saved work order.');
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationWorkOrderDraft: pinned }
            : { operationWorkOrderCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error('The workspace changed. Reopen the saved work order.');
        return mode === 'draft'
          ? reply.operationWorkOrderDraft
          : reply.operationWorkOrderCancellation;
      });
    },
  };
}
/** Native storage owns work order identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationWorkOrderChannel() {
  return openOperationWorkOrderNativeChannel('draft');
}
export function openOperationWorkOrderCancellationChannel() {
  return openOperationWorkOrderNativeChannel('cancellation');
}

function openOperationHandoverNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationHandoverDrafts
      : state.operationHandoverCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved handover.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved handovers. Earlier handovers remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error('The workspace changed. Reopen the saved handover.');
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationHandoverDraft: pinned }
            : { operationHandoverCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error('The workspace changed. Reopen the saved handover.');
        return mode === 'draft'
          ? reply.operationHandoverDraft
          : reply.operationHandoverCancellation;
      });
    },
  };
}
/** Native storage owns handover identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationHandoverChannel() {
  return openOperationHandoverNativeChannel('draft');
}
export function openOperationHandoverCancellationChannel() {
  return openOperationHandoverNativeChannel('cancellation');
}

function openOperationPlanNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationPlanDrafts
      : state.operationPlanCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved execution plan.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved execution plans. Earlier execution plans remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error(
            'The workspace changed. Reopen the saved execution plan.',
          );
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationPlanDraft: pinned }
            : { operationPlanCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error(
            'The workspace changed. Reopen the saved execution plan.',
          );
        return mode === 'draft'
          ? reply.operationPlanDraft
          : reply.operationPlanCancellation;
      });
    },
  };
}
/** Native storage owns execution plan identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationPlanChannel() {
  return openOperationPlanNativeChannel('draft');
}
export function openOperationPlanCancellationChannel() {
  return openOperationPlanNativeChannel('cancellation');
}

function openOperationStructureNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationStructureDrafts
      : state.operationStructureCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved plan structure.');
  };
  return {
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved plan structures. Earlier plan structures remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error(
            'The workspace changed. Reopen the saved plan structure.',
          );
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationStructureDraft: pinned }
            : { operationStructureCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error(
            'The workspace changed. Reopen the saved plan structure.',
          );
        return mode === 'draft'
          ? reply.operationStructureDraft
          : reply.operationStructureCancellation;
      });
    },
  };
}
/** Native storage owns plan structure identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationStructureChannel() {
  return openOperationStructureNativeChannel('draft');
}
export function openOperationStructureCancellationChannel() {
  return openOperationStructureNativeChannel('cancellation');
}

function openOperationInspectionNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
  assertCurrent: () => void;
  confirmCurrent: () => Promise<void>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const authorization = nativeAuthorization();
  const revocations = authorization.revocations;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationInspectionDrafts
      : state.operationInspectionCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved inspection.');
    if (
      authorization.revocations !== revocations ||
      (pinnedGeneration !== undefined &&
        authorization.generations.get(bridge) !== pinnedGeneration)
    )
      throw Error('The workspace changed. Reopen the saved inspection.');
  };
  return {
    assertCurrent: current,
    confirmCurrent: () =>
      transact(async (send) => {
        current();
        if (!pinnedGeneration) throw Error(unavailable);
        const state = await send();
        current();
        if (state.generation !== pinnedGeneration || capability(state) !== 1)
          throw Error('The workspace changed. Reopen the saved inspection.');
      }),
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved inspections. Earlier inspections remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error('The workspace changed. Reopen the saved inspection.');
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationInspectionDraft: pinned }
            : { operationInspectionCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error('The workspace changed. Reopen the saved inspection.');
        return mode === 'draft'
          ? reply.operationInspectionDraft
          : reply.operationInspectionCancellation;
      });
    },
  };
}
/** Native storage owns inspection identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationInspectionChannel() {
  return openOperationInspectionNativeChannel('draft');
}
export function openOperationInspectionCancellationChannel() {
  return openOperationInspectionNativeChannel('cancellation');
}

export function openOperationAdminChannel(): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
  assertCurrent: () => void;
  confirmCurrent: () => Promise<void>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const authorization = nativeAuthorization();
  const revocations = authorization.revocations;
  const capability = (state: Store) => state.operationAdminDrafts;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved administration form.');
    if (
      authorization.revocations !== revocations ||
      (pinnedGeneration !== undefined &&
        authorization.generations.get(bridge) !== pinnedGeneration)
    )
      throw Error(
        'The workspace changed. Reopen the saved administration form.',
      );
  };
  return {
    assertCurrent: current,
    confirmCurrent: () =>
      transact(async (send) => {
        current();
        if (!pinnedGeneration) throw Error(unavailable);
        const state = await send();
        current();
        if (state.generation !== pinnedGeneration || capability(state) !== 1)
          throw Error(
            'The workspace changed. Reopen the saved administration form.',
          );
      }),
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved administration forms. Earlier administration forms remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error(
            'The workspace changed. Reopen the saved administration form.',
          );
        pinnedGeneration = state.generation;
        const reply = await send({ operationAdminDraft: pinned });
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error(
            'The workspace changed. Reopen the saved administration form.',
          );
        return reply.operationAdminDraft;
      });
    },
  };
}
function openOperationSnagNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
  assertCurrent: () => void;
  confirmCurrent: () => Promise<void>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const authorization = nativeAuthorization();
  const revocations = authorization.revocations;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationSnagDrafts
      : state.operationSnagCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved snag.');
    if (
      authorization.revocations !== revocations ||
      (pinnedGeneration !== undefined &&
        authorization.generations.get(bridge) !== pinnedGeneration)
    )
      throw Error('The workspace changed. Reopen the saved snag.');
  };
  return {
    assertCurrent: current,
    confirmCurrent: () =>
      transact(async (send) => {
        current();
        if (!pinnedGeneration) throw Error(unavailable);
        const state = await send();
        current();
        if (state.generation !== pinnedGeneration || capability(state) !== 1)
          throw Error('The workspace changed. Reopen the saved snag.');
      }),
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved snags. Earlier snags remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error('The workspace changed. Reopen the saved snag.');
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationSnagDraft: pinned }
            : { operationSnagCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error('The workspace changed. Reopen the saved snag.');
        return mode === 'draft'
          ? reply.operationSnagDraft
          : reply.operationSnagCancellation;
      });
    },
  };
}
/** Native storage owns snag identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationSnagChannel() {
  return openOperationSnagNativeChannel('draft');
}
export function openOperationSnagCancellationChannel() {
  return openOperationSnagNativeChannel('cancellation');
}

function openOperationStockNativeChannel(mode: 'draft' | 'cancellation'): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
  assertCurrent: () => void;
  confirmCurrent: () => Promise<void>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const authorization = nativeAuthorization();
  const revocations = authorization.revocations;
  const capability = (state: Store) =>
    mode === 'draft'
      ? state.operationStockDrafts
      : state.operationStockCancellations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the saved stock movement.');
    if (
      authorization.revocations !== revocations ||
      (pinnedGeneration !== undefined &&
        authorization.generations.get(bridge) !== pinnedGeneration)
    )
      throw Error('The workspace changed. Reopen the saved stock movement.');
  };
  return {
    assertCurrent: current,
    confirmCurrent: () =>
      transact(async (send) => {
        current();
        if (!pinnedGeneration) throw Error(unavailable);
        const state = await send();
        current();
        if (state.generation !== pinnedGeneration || capability(state) !== 1)
          throw Error(
            'The workspace changed. Reopen the saved stock movement.',
          );
      }),
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          capability(state) !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to use saved stock movements. Earlier stock movements remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error(
            'The workspace changed. Reopen the saved stock movement.',
          );
        pinnedGeneration = state.generation;
        const reply = await send(
          mode === 'draft'
            ? { operationStockDraft: pinned }
            : { operationStockCancellation: pinned },
        );
        current();
        if (reply.generation !== pinnedGeneration || capability(reply) !== 1)
          throw Error(
            'The workspace changed. Reopen the saved stock movement.',
          );
        return mode === 'draft'
          ? reply.operationStockDraft
          : reply.operationStockCancellation;
      });
    },
  };
}
/** Native storage owns stock movement identity, original drafts and one-shot delivery.
 * These channels never send a command over HTTP or replay an uncertain one. */
export function openOperationStockChannel() {
  return openOperationStockNativeChannel('draft');
}
export function openOperationStockCancellationChannel() {
  return openOperationStockNativeChannel('cancellation');
}

/** Older protected originals stay in their original native storage. This
 * channel only inspects them or explicitly requests their read-only receipt.
 * A current-generation change requires a new reader and fresh authorization. */
export function openProtectedOriginalChannel(): {
  exchange: (request: Record<string, unknown>) => Promise<unknown>;
  assertCurrent: () => void;
  confirmCurrent: () => Promise<void>;
} {
  const account = owner();
  const bridge = (window as Device).BusinessEditorStore;
  if (!account || !bridge) throw Error(unavailable);
  let pinnedGeneration: string | undefined;
  const authorization = nativeAuthorization();
  const revocations = authorization.revocations;
  const current = () => {
    if (
      owner() !== account ||
      (window as Device).BusinessEditorStore !== bridge
    )
      throw Error('The account changed. Reopen the original saved work.');
    if (
      authorization.revocations !== revocations ||
      (pinnedGeneration !== undefined &&
        authorization.generations.get(bridge) !== pinnedGeneration)
    )
      throw Error('The workspace changed. Reopen the original saved work.');
  };
  return {
    assertCurrent: current,
    confirmCurrent: () =>
      transact(async (send) => {
        current();
        if (!pinnedGeneration) throw Error(unavailable);
        const state = await send();
        current();
        if (
          state.generation !== pinnedGeneration ||
          state.protectedOriginals !== 1
        )
          throw Error('The workspace changed. Reopen the original saved work.');
      }),
    exchange: async (request) => {
      current();
      const pinned = structuredClone(request);
      return transact(async (send) => {
        current();
        const state = await send();
        current();
        if (
          state.protectedOriginals !== 1 ||
          typeof state.generation !== 'string' ||
          !state.generation
        )
          throw Error(
            'Update the Android app to review older protected work. Its originals remain saved.',
          );
        if (pinnedGeneration && state.generation !== pinnedGeneration)
          throw Error('The workspace changed. Reopen the original saved work.');
        pinnedGeneration = state.generation;
        const reply = await send({ protectedOriginal: pinned });
        current();
        if (
          reply.generation !== pinnedGeneration ||
          reply.protectedOriginals !== 1
        )
          throw Error('The workspace changed. Reopen the original saved work.');
        return reply.protectedOriginal;
      });
    },
  };
}
async function writeContact(
  send: Exchange,
  contactDraft: Input,
  contactToken: string,
) {
  if (!contactToken) throw Error('Reopen this contact form before saving.');
  const result = await send({ contactDraft, contactToken });
  if (!result.contactToken)
    throw Error('Contact save unconfirmed. Reopen to check before retrying.');
  return result.contactToken;
}
export function saveContactDraft(contactDraft: Input, contactToken: string) {
  return transact((send) => writeContact(send, contactDraft, contactToken));
}
export function createContactSession(initial: string) {
  let contactToken = initial;
  let closed = false;
  const account = owner();
  const check = () => {
    if (closed || !account || owner() !== account || !contactToken)
      throw Error('This contact form changed. Reopen it before saving.');
    return contactToken;
  };
  return {
    save: (draft: ContactDraft) =>
      transact(async (send) => {
        contactToken = await writeContact(send, draft, check());
      }),
    submit: async (row: PhoneRow) => {
      await access((rows) => putQuote(rows, row), undefined, {
        token: check,
        written: (next) => {
          contactToken = next;
          closed = true;
        },
      });
    },
  };
}

function quotationDraftReply(result: Store) {
  const value = result.quotationDraft;
  if (
    value?.supported !== true ||
    !value.token ||
    !Number.isSafeInteger(value.version) ||
    value.version <= 0 ||
    !Number.isSafeInteger(value.currentVersion) ||
    value.currentVersion <= 0 ||
    typeof value.conflict !== 'boolean' ||
    !['draft', 'pending', 'sending', 'review', 'done'].includes(value.status) ||
    (value.values !== null &&
      (typeof value.values !== 'object' || Array.isArray(value.values)))
  )
    throw Error(
      'Update the Android app and reopen this quotation to use durable section drafts. Existing phone inputs are retained.',
    );
  return value;
}
export async function openQuotationDraft(
  id: string,
  version: number,
  section: QuotationDraftSection,
): Promise<QuotationDraftSession> {
  const account = owner();
  if (!id || !Number.isSafeInteger(version) || version <= 0)
    throw Error('Reopen the current quotation before editing this section.');
  let current = quotationDraftReply(
    await transact((send) =>
      send({ quotationDraft: { action: 'read', id, version, section } }),
    ),
  );
  let submission: string | undefined;
  let restart: string | undefined;
  function check() {
    if (!account || account !== owner())
      throw Error('The account changed. Reopen the quotation before saving.');
    if (current.conflict || current.status !== 'draft')
      throw Error(
        current.message ||
          'This section is retained for review or awaits confirmation.',
      );
  }
  return {
    get view() {
      return {
        values: current.values,
        version: current.version,
        currentVersion: current.currentVersion,
        conflict: current.conflict,
        status: current.status,
        message: current.message,
      };
    },
    save: (values) =>
      transact(async (send) => {
        check();
        current = quotationDraftReply(
          await send({
            quotationDraft: {
              action: 'save',
              id,
              version,
              section,
              token: current.token,
              values,
            },
          }),
        );
      }),
    submit: () =>
      transact(async (send) => {
        check();
        submission ??= crypto.randomUUID();
        current = quotationDraftReply(
          await send({
            quotationDraft: {
              action: 'submit',
              id,
              version,
              section,
              token: current.token,
              submission,
            },
          }),
        );
        if (current.status === 'draft')
          throw Error(
            'Submission unconfirmed. Reopen to check the saved copy.',
          );
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    startCurrent: (values) =>
      transact(async (send) => {
        if (
          !account ||
          account !== owner() ||
          current.status !== 'done' ||
          current.currentVersion !== version
        )
          throw Error(
            'Refresh the quotation and review the acknowledged copy before starting a new draft.',
          );
        restart ??= crypto.randomUUID();
        current = quotationDraftReply(
          await send({
            quotationDraft: {
              action: 'start',
              id,
              version,
              section,
              token: current.token,
              restart,
              values,
            },
          }),
        );
        if (current.conflict || current.status !== 'draft')
          throw Error(
            'The new draft was not confirmed. Earlier inputs remain retained.',
          );
        submission = undefined;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    history: (cursor = '') =>
      transact(async (send) => {
        if (!account || account !== owner())
          throw Error('The account changed. Reopen the quotation.');
        const result = quotationDraftReply(
          await send({
            quotationDraft: { action: 'history', id, version, section, cursor },
          }),
        );
        if (!result.history || !Array.isArray(result.history.items))
          throw Error(
            'Earlier section history could not be confirmed. Existing copies remain saved.',
          );
        // Inspection never renews the mounted form's write token.
        return result.history;
      }),
  };
}

function operationDraftReply(result: Store) {
  const value = result.operationDraft;
  if (
    value?.supported !== true ||
    !value.token ||
    !Number.isSafeInteger(value.version) ||
    value.version <= 0 ||
    !Number.isSafeInteger(value.currentVersion) ||
    value.currentVersion <= 0 ||
    typeof value.conflict !== 'boolean' ||
    !['draft', 'pending', 'sending', 'review', 'done'].includes(value.status) ||
    (value.values !== null &&
      (typeof value.values !== 'object' || Array.isArray(value.values)))
  )
    throw Error(
      'Update the Android app and reopen this operation to use durable drafts. Existing phone inputs are retained.',
    );
  return value;
}
export async function openOperationDraft(
  id: string,
  version: number,
  operation: OperationDraftAction = 'milestone_progress',
): Promise<OperationDraftSession> {
  const account = owner();
  if (
    !id ||
    !isOperationDraftAction(operation) ||
    !Number.isSafeInteger(version) ||
    version <= 0 ||
    version >= Number.MAX_SAFE_INTEGER
  )
    throw Error('Reopen the current operation before editing this form.');
  let current = operationDraftReply(
    await transact((send) =>
      send({
        operationDraft: {
          operation,
          action: 'read',
          id,
          version,
        },
      }),
    ),
  );
  let submission: string | undefined;
  let restart: string | undefined;
  let fresh: string | undefined;
  function check() {
    if (!account || account !== owner())
      throw Error('The account changed. Reopen the operation before saving.');
    if (current.conflict || current.status !== 'draft')
      throw Error(
        current.message ||
          'This operation is retained for review or awaits confirmation.',
      );
  }
  return {
    get view() {
      return {
        values: current.values,
        version: current.version,
        currentVersion: current.currentVersion,
        conflict: current.conflict,
        status: current.status,
        message: current.message,
        canStartCurrent: current.canStartCurrent === true,
        canStartFresh: current.canStartFresh === true,
      };
    },
    save: (values) =>
      transact(async (send) => {
        check();
        current = operationDraftReply(
          await send({
            operationDraft: {
              action: 'save',
              id,
              version,
              operation,
              token: current.token,
              values,
            },
          }),
        );
      }),
    submit: () =>
      transact(async (send) => {
        check();
        submission ??= crypto.randomUUID();
        current = operationDraftReply(
          await send({
            operationDraft: {
              action: 'submit',
              id,
              version,
              operation,
              token: current.token,
              submission,
            },
          }),
        );
        if (current.status === 'draft')
          throw Error(
            'Submission unconfirmed. Reopen to check the saved copy.',
          );
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    startCurrent: (values) =>
      transact(async (send) => {
        if (
          !account ||
          account !== owner() ||
          current.status !== 'done' ||
          current.canStartCurrent !== true ||
          current.currentVersion !== version
        )
          throw Error(
            'Refresh the record and review the acknowledged copy before starting a new draft.',
          );
        restart ??= crypto.randomUUID();
        current = operationDraftReply(
          await send({
            operationDraft: {
              action: 'start',
              id,
              version,
              operation,
              token: current.token,
              restart,
              values,
            },
          }),
        );
        if (current.conflict || current.status !== 'draft')
          throw Error(
            'The new draft was not confirmed. Earlier inputs remain retained.',
          );
        submission = undefined;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    startFresh: (values) =>
      transact(async (send) => {
        if (
          !account ||
          account !== owner() ||
          current.status !== 'draft' ||
          current.canStartFresh !== true ||
          current.version >= version ||
          current.currentVersion !== version
        )
          throw Error(
            'Reopen the current record and review the unsent copy before starting a fresh draft.',
          );
        fresh ??= crypto.randomUUID();
        const next = operationDraftReply(
          await send({
            operationDraft: {
              action: 'startFresh',
              id,
              version,
              operation,
              token: current.token,
              restart: fresh,
              values,
            },
          }),
        );
        if (
          next.conflict ||
          next.status !== 'draft' ||
          next.version !== version ||
          next.currentVersion !== version
        )
          throw Error(
            'The fresh draft was not confirmed. Earlier inputs remain retained.',
          );
        current = next;
        submission = undefined;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    history: (cursor = '') =>
      transact(async (send) => {
        if (!account || account !== owner())
          throw Error('The account changed. Reopen the operation.');
        const result = operationDraftReply(
          await send({
            operationDraft: {
              operation,
              action: 'history',
              id,
              version,
              cursor,
            },
          }),
        );
        if (
          !result.history ||
          !Array.isArray(result.history.items) ||
          result.history.items.some(
            (item) =>
              !item ||
              typeof item.id !== 'string' ||
              !item.id ||
              !Number.isSafeInteger(item.version) ||
              item.version <= 0 ||
              !['draft', 'done'].includes(item.status) ||
              !item.values ||
              typeof item.values !== 'object' ||
              Array.isArray(item.values),
          )
        )
          throw Error(
            'Earlier operation history could not be confirmed. Existing copies remain saved.',
          );
        // Inspection never renews the mounted form's write token.
        return result.history;
      }),
  };
}

function projectScheduleTarget(value: unknown): value is ProjectScheduleTarget {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const target = value as ProjectScheduleTarget;
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  return (
    typeof target.projectId === 'string' &&
    uuid.test(target.projectId) &&
    typeof target.stageId === 'string' &&
    uuid.test(target.stageId) &&
    ['work', 'check', 'test', 'qc', 'material'].includes(target.kind) &&
    Number.isInteger(target.index) &&
    target.index >= 0 &&
    target.index <= 49 &&
    typeof target.title === 'string' &&
    target.title.length >= 2 &&
    target.title.length <= 180 &&
    target.title === target.title.trim() &&
    Number.isSafeInteger(target.version) &&
    target.version >= 0 &&
    target.version <= 2147483647
  );
}
function sameScheduleTarget(
  a: ProjectScheduleTarget,
  b: ProjectScheduleTarget,
) {
  return (
    a.projectId === b.projectId &&
    a.stageId === b.stageId &&
    a.kind === b.kind &&
    a.index === b.index
  );
}
function projectScheduleReply(result: Store, expected: ProjectScheduleTarget) {
  const value = result.projectScheduleDraft;
  if (
    value?.supported !== true ||
    !value.token ||
    !projectScheduleTarget(value.target) ||
    !projectScheduleTarget(value.currentTarget) ||
    !sameScheduleTarget(value.target, expected) ||
    !sameScheduleTarget(value.currentTarget, expected) ||
    value.version !== value.target.version ||
    value.currentVersion !== value.currentTarget.version ||
    typeof value.conflict !== 'boolean' ||
    !['draft', 'pending', 'sending', 'review', 'done'].includes(value.status) ||
    (value.values !== null &&
      (!value.values ||
        typeof value.values !== 'object' ||
        Array.isArray(value.values))) ||
    (value.currentValues != null &&
      (typeof value.currentValues !== 'object' ||
        Array.isArray(value.currentValues)))
  )
    throw Error(
      'Update the Android app and reopen this item to use saved planning drafts. Earlier dates and notes are retained.',
    );
  return value;
}
export async function openProjectScheduleDraft(
  target: ProjectScheduleTarget,
): Promise<ProjectScheduleDraftSession> {
  if (!projectScheduleTarget(target))
    throw Error('Reopen the exact project item before editing its dates.');
  // A caller's later prop update must not change an already mounted identity.
  const pinned = { ...target };
  const account = owner();
  let current = projectScheduleReply(
    await transact((send) =>
      send({
        projectScheduleDraft: { action: 'read', target: pinned },
      }),
    ),
    pinned,
  );
  let submission: string | undefined;
  let restart: string | undefined;
  let fresh: string | undefined;
  function check() {
    if (!account || account !== owner())
      throw Error(
        'The account changed. Reopen the planning form before saving.',
      );
    if (current.conflict || current.status !== 'draft')
      throw Error(
        current.message ||
          'These dates are retained for review or await confirmation.',
      );
  }
  return {
    get view() {
      return {
        values: current.values,
        version: current.version,
        currentVersion: current.currentVersion,
        target: { ...current.target },
        currentTarget: { ...current.currentTarget },
        currentValues: current.currentValues ?? null,
        conflict: current.conflict,
        status: current.status,
        message: current.message,
        canStartCurrent: current.canStartCurrent === true,
        canStartFresh: current.canStartFresh === true,
      };
    },
    save: (values) =>
      transact(async (send) => {
        check();
        current = projectScheduleReply(
          await send({
            projectScheduleDraft: {
              action: 'save',
              target: pinned,
              token: current.token,
              values,
            },
          }),
          pinned,
        );
      }),
    submit: () =>
      transact(async (send) => {
        check();
        submission ??= crypto.randomUUID();
        const next = projectScheduleReply(
          await send({
            projectScheduleDraft: {
              action: 'submit',
              target: pinned,
              token: current.token,
              submission,
            },
          }),
          pinned,
        );
        if (next.status === 'draft')
          throw Error(
            'Planning submission unconfirmed. Reopen to check the saved copy.',
          );
        current = next;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    startCurrent: (values) =>
      transact(async (send) => {
        if (
          !account ||
          account !== owner() ||
          current.status !== 'done' ||
          current.canStartCurrent !== true ||
          current.currentVersion !== pinned.version
        )
          throw Error(
            'Review the acknowledged copy and the current saved dates before starting another edit.',
          );
        restart ??= crypto.randomUUID();
        const next = projectScheduleReply(
          await send({
            projectScheduleDraft: {
              action: 'start',
              target: pinned,
              token: current.token,
              restart,
              values,
            },
          }),
          pinned,
        );
        if (
          next.conflict ||
          next.status !== 'draft' ||
          next.version !== pinned.version
        )
          throw Error(
            'The new planning draft was not confirmed. Earlier copies remain saved.',
          );
        current = next;
        submission = undefined;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    startFresh: (values) =>
      transact(async (send) => {
        if (
          !account ||
          account !== owner() ||
          current.status !== 'draft' ||
          current.canStartFresh !== true ||
          current.version >= pinned.version ||
          current.currentVersion !== pinned.version
        )
          throw Error(
            'Review the unsent copy and the current saved dates before starting a fresh draft.',
          );
        fresh ??= crypto.randomUUID();
        const next = projectScheduleReply(
          await send({
            projectScheduleDraft: {
              action: 'startFresh',
              target: pinned,
              token: current.token,
              restart: fresh,
              values,
            },
          }),
          pinned,
        );
        if (
          next.conflict ||
          next.status !== 'draft' ||
          next.version !== pinned.version ||
          next.currentVersion !== pinned.version
        )
          throw Error(
            'The fresh planning draft was not confirmed. Earlier copies remain saved.',
          );
        current = next;
        submission = undefined;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    history: (cursor = '') =>
      transact(async (send) => {
        if (!account || account !== owner())
          throw Error('The account changed. Reopen the planning form.');
        const result = projectScheduleReply(
          await send({
            projectScheduleDraft: {
              action: 'history',
              target: pinned,
              cursor,
            },
          }),
          pinned,
        );
        if (
          !result.history ||
          !Array.isArray(result.history.items) ||
          (result.history.next !== null &&
            typeof result.history.next !== 'string') ||
          result.history.items.some(
            (item) =>
              !item ||
              typeof item.id !== 'string' ||
              !item.id ||
              !projectScheduleTarget(item.target) ||
              !sameScheduleTarget(item.target, pinned) ||
              item.version !== item.target.version ||
              !['draft', 'done'].includes(item.status) ||
              !item.values ||
              typeof item.values !== 'object' ||
              Array.isArray(item.values),
          )
        )
          throw Error(
            'Earlier planning history could not be confirmed. Existing copies remain saved.',
          );
        // Inspecting another retained copy cannot refresh this form's write token.
        return result.history;
      }),
  };
}

const gateUuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function gateTextCanEncode(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}
function validGateValues(value: unknown): value is ProjectGateDraftValues {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).join(',') !== 'form'
  )
    return false;
  const form = (value as ProjectGateDraftValues).form;
  return Boolean(
    form &&
    typeof form === 'object' &&
    !Array.isArray(form) &&
    Object.keys(form).sort().join(',') === 'description,kind,notes' &&
    typeof form.kind === 'string' &&
    (form.kind === '' ||
      (PROJECT_GATE_KINDS as readonly string[]).includes(form.kind)) &&
    typeof form.description === 'string' &&
    form.description.length <= 16000 &&
    gateTextCanEncode(form.description) &&
    typeof form.notes === 'string' &&
    form.notes.length <= 16000 &&
    gateTextCanEncode(form.notes),
  );
}
function projectGateReply(result: Store, projectId: string) {
  const value = result.projectGateDraft;
  if (
    !value ||
    value.supported !== true ||
    typeof value.token !== 'string' ||
    !value.token ||
    value.projectId !== projectId ||
    !['draft', 'pending', 'sending', 'review', 'done'].includes(value.status) ||
    typeof value.conflict !== 'boolean' ||
    (value.draftId !== undefined &&
      value.draftId !== null &&
      !gateUuid.test(value.draftId)) ||
    (value.values !== null && !validGateValues(value.values))
  )
    throw Error(
      'Update the Android app and reopen the gate entry form. Earlier text remains saved.',
    );
  return value;
}
function sameGateValues(
  a: ProjectGateDraftValues | null,
  b: ProjectGateDraftValues,
) {
  return (
    a !== null &&
    a.form.kind === b.form.kind &&
    a.form.description === b.form.description &&
    a.form.notes === b.form.notes
  );
}
export async function openProjectGateDraft(
  projectId: string,
): Promise<ProjectGateDraftSession> {
  if (!gateUuid.test(projectId))
    throw Error('Reopen the exact project before recording a gate entry.');
  const account = owner();
  let current = projectGateReply(
    await transact((send) =>
      send({ projectGateDraft: { action: 'read', projectId } }),
    ),
    projectId,
  );
  let submission: string | undefined;
  let restart: string | undefined;
  let nextRequest: string | undefined;
  function check(action?: 'save' | 'submit') {
    if (!account || owner() !== account)
      throw Error('The account changed. Reopen the gate entry form.');
    if (
      action &&
      (current.conflict ||
        current.status !== 'draft' ||
        current.draftId === undefined ||
        (action === 'save'
          ? current.canSaveDraft !== true
          : current.canSubmit !== true || !current.draftId))
    )
      throw Error(
        current.message ||
          'Review the saved gate entry and its current admission before continuing.',
      );
  }
  function nextForm(next: ReturnType<typeof projectGateReply>) {
    return (
      next.status === 'draft' &&
      !next.conflict &&
      next.canSaveDraft === true &&
      typeof next.draftId === 'string' &&
      gateUuid.test(next.draftId) &&
      next.draftId !== current.draftId &&
      next.token !== current.token &&
      sameGateValues(next.values, {
        form: { kind: 'labour', description: '', notes: '' },
      })
    );
  }
  return {
    get view() {
      return {
        projectId,
        draftId: current.draftId ?? null,
        values: current.values ? { form: { ...current.values.form } } : null,
        status: current.status,
        conflict: current.conflict,
        message: current.message || '',
        canSaveDraft:
          current.draftId !== undefined &&
          current.canSaveDraft === true &&
          current.status === 'draft' &&
          !current.conflict,
        canSubmit:
          current.draftId !== undefined &&
          current.canSubmit === true &&
          current.status === 'draft' &&
          !current.conflict,
        canWriteNext:
          Boolean(current.draftId) &&
          current.canWriteNext === true &&
          current.status !== 'draft' &&
          !current.conflict,
        canStartAnother:
          Boolean(current.draftId) &&
          current.canStartAnother === true &&
          current.status === 'done' &&
          !current.conflict,
      };
    },
    save: (values) => {
      if (!validGateValues(values))
        return Promise.reject(
          Error(
            'Keep the entry type, description and notes within their saved-form limits.',
          ),
        );
      const retained = { form: { ...values.form } };
      return transact(async (send) => {
        check('save');
        const next = projectGateReply(
          await send({
            projectGateDraft: {
              action: 'save',
              projectId,
              token: current.token,
              values: retained,
            },
          }),
          projectId,
        );
        if (
          next.status !== 'draft' ||
          next.canSaveDraft !== true ||
          typeof next.draftId !== 'string' ||
          (current.draftId !== null && next.draftId !== current.draftId) ||
          !sameGateValues(next.values, retained)
        )
          throw Error(
            'Gate entry save was not confirmed. Earlier text remains saved.',
          );
        // Raw capture cannot silently renew a previously held Submit capability.
        current = {
          ...next,
          canSubmit: current.canSubmit === true && next.canSubmit === true,
        };
      });
    },
    submit: () =>
      transact(async (send) => {
        check('submit');
        submission ??= crypto.randomUUID();
        const next = projectGateReply(
          await send({
            projectGateDraft: {
              action: 'submit',
              projectId,
              token: current.token,
              submission,
            },
          }),
          projectId,
        );
        if (next.status === 'draft' || next.draftId !== current.draftId)
          throw Error(
            'The gate entry submission was not confirmed. Reopen to review.',
          );
        current = next;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    writeNext: () =>
      transact(async (send) => {
        check();
        if (
          !current.draftId ||
          current.status === 'draft' ||
          current.conflict ||
          current.canWriteNext !== true
        )
          throw Error(
            'Review the durably queued entry before writing the next entry.',
          );
        nextRequest ??= crypto.randomUUID();
        const next = projectGateReply(
          await send({
            projectGateDraft: {
              action: 'writeNext',
              projectId,
              token: current.token,
              next: nextRequest,
            },
          }),
          projectId,
        );
        if (!nextForm(next))
          throw Error(
            'The next entry was not confirmed. Keep this original copy and check the same next-entry request.',
          );
        current = next;
        submission = undefined;
        restart = undefined;
        nextRequest = undefined;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    startAnother: () =>
      transact(async (send) => {
        check();
        if (
          !current.draftId ||
          current.status !== 'done' ||
          current.conflict ||
          current.canStartAnother !== true
        )
          throw Error('Review the acknowledged entry before starting another.');
        restart ??= crypto.randomUUID();
        const next = projectGateReply(
          await send({
            projectGateDraft: {
              action: 'startAnother',
              projectId,
              token: current.token,
              restart,
            },
          }),
          projectId,
        );
        if (!nextForm(next))
          throw Error(
            'The next entry was not confirmed. The original entry remains retained.',
          );
        current = next;
        submission = undefined;
        restart = undefined;
        nextRequest = undefined;
        window.dispatchEvent(new Event('phone-editor-updated'));
      }),
    history: (cursor) =>
      transact(async (send) => {
        check();
        const value = projectGateReply(
          await send({
            projectGateDraft: {
              action: 'history',
              projectId,
              ...(cursor === undefined ? {} : { cursor }),
            },
          }),
          projectId,
        );
        if (
          !value.history ||
          !Array.isArray(value.history.items) ||
          value.history.items.length > 4 ||
          !(
            value.history.next === null ||
            typeof value.history.next === 'string'
          ) ||
          value.history.items.some(
            (entry) =>
              typeof entry.id !== 'string' ||
              (!/^[a-f0-9]{64}$/.test(entry.id) &&
                (!gateUuid.test(entry.id) ||
                  entry.id !== entry.submissionId)) ||
              !['pending', 'sending', 'review', 'done'].includes(
                entry.status,
              ) ||
              !validGateValues(entry.values) ||
              !gateUuid.test(entry.submissionId) ||
              (entry.status === 'done'
                ? typeof entry.entryId !== 'string' ||
                  !gateUuid.test(entry.entryId)
                : entry.entryId !== undefined),
          )
        )
          throw Error(
            'Earlier gate entries could not be confirmed. Existing copies remain saved.',
          );
        // Inspection cannot renew this mounted form's token or its next request.
        return value.history;
      }),
  };
}
export function isProjectGate(row: PhoneRow) {
  return Object.prototype.hasOwnProperty.call(row, 'projectGate');
}
function gateInput(row: PhoneRow) {
  return (
    row.kind === 'site' &&
    row.input.operation === 'gate_add' &&
    typeof row.input.projectId === 'string' &&
    gateUuid.test(row.input.projectId) &&
    Object.keys(row.input).sort().join(',') ===
      'operation,projectId,target,values' &&
    Boolean(
      row.input.target &&
      typeof row.input.target === 'object' &&
      !Array.isArray(row.input.target) &&
      Object.keys(row.input.target).length === 0,
    ) &&
    validGateValues({ form: row.input.values })
  );
}
function sameGateInput(a: PhoneRow, b: PhoneRow) {
  if (!gateInput(a) || !gateInput(b) || a.input.projectId !== b.input.projectId)
    return false;
  const first = a.input.values as ProjectGateForm;
  const second = b.input.values as ProjectGateForm;
  return (
    first.kind === second.kind &&
    first.description === second.description &&
    first.notes === second.notes
  );
}
export function canCheckProjectGateReceipt(row: PhoneRow) {
  return (
    isProjectGate(row) &&
    !row.recovery &&
    gateInput(row) &&
    (row.state === 'sending' || row.state === 'review') &&
    row.projectGate?.format === 1 &&
    row.projectGate.receiptVersion === 1 &&
    row.projectGate.sourceId === `gate_add:${String(row.input.projectId)}` &&
    gateUuid.test(row.key) &&
    gateUuid.test(row.projectGate.epoch)
  );
}

export function isProjectSchedule(row: PhoneRow) {
  return Object.prototype.hasOwnProperty.call(row, 'projectSchedule');
}
function scheduleRowTarget(row: PhoneRow): ProjectScheduleTarget | undefined {
  if (
    row.kind !== 'site' ||
    row.input.operation !== 'schedule' ||
    !row.input.target ||
    typeof row.input.target !== 'object' ||
    Array.isArray(row.input.target)
  )
    return;
  const target = { ...row.input.target, projectId: row.input.projectId };
  return projectScheduleTarget(target) ? target : undefined;
}
function sameScheduleInput(a: PhoneRow, b: PhoneRow) {
  const first = scheduleRowTarget(a);
  const second = scheduleRowTarget(b);
  const fields = ['planned_finish', 'planned_start', 'note'].sort();
  const values = (row: PhoneRow) => row.input.values;
  const left = values(a);
  const right = values(b);
  return Boolean(
    first &&
    second &&
    sameScheduleTarget(first, second) &&
    first.title === second.title &&
    first.version === second.version &&
    [a, b].every(
      (row) =>
        Object.keys(row.input).sort().join(',') ===
          'operation,projectId,target,values' &&
        Object.keys(row.input.target as object)
          .sort()
          .join(',') === 'index,kind,stageId,title,version',
    ) &&
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    !Array.isArray(left) &&
    !Array.isArray(right) &&
    Object.keys(left).sort().join(',') === fields.join(',') &&
    Object.keys(right).sort().join(',') === fields.join(',') &&
    fields.every(
      (field) =>
        typeof (left as Input)[field] === 'string' &&
        (left as Input)[field] === (right as Input)[field],
    ),
  );
}
export function canCheckProjectScheduleReceipt(row: PhoneRow) {
  const target = scheduleRowTarget(row);
  return Boolean(
    isProjectSchedule(row) &&
    !row.recovery &&
    target &&
    (row.state === 'sending' || row.state === 'review') &&
    row.projectSchedule?.format === 1 &&
    row.projectSchedule.receiptVersion === 1 &&
    row.projectSchedule.sourceId ===
      `${target.stageId}:${target.kind}:${target.index}` &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(row.key) &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(
      row.projectSchedule.epoch,
    ),
  );
}
const scheduleReceiptPasses = new WeakMap<
  object,
  { owner: string; after: string; at: number }
>();
async function checkProjectReceipts(account: string) {
  const list = (await access())
    .filter(
      (row) =>
        canCheckProjectScheduleReceipt(row) || canCheckProjectGateReceipt(row),
    )
    .sort((a, b) => a.key.localeCompare(b.key));
  if (!list.length || phoneOffline() || owner() !== account) return;
  const previous = scheduleReceiptPasses.get(window);
  const now = Date.now();
  if (
    previous?.owner === account &&
    now >= previous.at &&
    now - previous.at < 60000
  )
    return;
  const start =
    previous?.owner === account
      ? (list.findIndex((row) => row.key === previous.after) + 1) % list.length
      : 0;
  const items = Array.from(
    { length: Math.min(4, list.length) },
    (_, index) => list[(start + index) % list.length]!,
  );
  scheduleReceiptPasses.set(window, {
    owner: account,
    after: items[items.length - 1]!.key,
    at: now,
  });
  for (const item of items) {
    const gate = isProjectGate(item);
    const field = gate ? 'projectGateCommand' : 'projectScheduleCommand';
    if (phoneOffline() || owner() !== account) return;
    try {
      const ticket = (
        await transact((send) =>
          send(
            gate
              ? {
                  projectGateCommand: {
                    action: 'prepareReceipt',
                    key: item.key,
                  },
                }
              : {
                  projectScheduleCommand: {
                    action: 'prepareReceipt',
                    key: item.key,
                  },
                },
          ),
        )
      )[field];
      if (
        !ticket?.receiptProof ||
        !/^[0-9a-f]{64}$/.test(ticket.receiptProof) ||
        !ticket.row ||
        !(gate
          ? canCheckProjectGateReceipt(ticket.row)
          : canCheckProjectScheduleReceipt(ticket.row)) ||
        ticket.row.key !== item.key ||
        ticket.row.state !== item.state ||
        (gate
          ? ticket.row.projectGate?.epoch !== item.projectGate?.epoch ||
            !sameGateInput(item, ticket.row)
          : ticket.row.projectSchedule?.epoch !== item.projectSchedule?.epoch ||
            !sameScheduleInput(item, ticket.row))
      )
        continue;
      if (phoneOffline() || owner() !== account) return;
      let result: Input = {};
      try {
        const response = await fetch('/api/mobile/editor', {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'X-Business-Editor': '1',
          },
          body: JSON.stringify({
            owner: account,
            kind: gate ? 'project-gate-receipt' : 'project-schedule-receipt',
            input: ticket.row.input,
            submissionId: item.key,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const body: unknown = await response.json().catch(() => null);
        if (body && typeof body === 'object' && !Array.isArray(body))
          result = body as Input;
        if (!response.ok) result = { ...result, ok: false };
      } catch {
        // Read-only misses never rearm or retry the original mutation.
      }
      if (phoneOffline() || owner() !== account) return;
      const checked = (
        await transact((send) =>
          send(
            gate
              ? {
                  projectGateCommand: {
                    action: 'reconcile',
                    key: item.key,
                    receiptProof: ticket.receiptProof,
                    result,
                  },
                }
              : {
                  projectScheduleCommand: {
                    action: 'reconcile',
                    key: item.key,
                    receiptProof: ticket.receiptProof,
                    result,
                  },
                },
          ),
        )
      )[field];
      if (checked?.reconciled === true && checked.acknowledged === true)
        window.dispatchEvent(new Event('phone-editor-updated'));
    } catch {
      // A changed source, scope or grant keeps the original uncertain copy.
    }
  }
}
async function syncProjectGate(account: string, item: PhoneRow) {
  const key = item.key;
  const ticket = (
    await transact((send) =>
      send({ projectGateCommand: { action: 'claim', key } }),
    )
  ).projectGateCommand;
  if (ticket?.held) {
    window.dispatchEvent(new Event('phone-editor-updated'));
    return false;
  }
  if (
    !ticket?.claim ||
    !ticket.row ||
    !canCheckProjectGateReceipt(ticket.row) ||
    ticket.row.state !== 'sending' ||
    ticket.row.key !== key ||
    ticket.row.projectGate?.epoch !== item.projectGate?.epoch ||
    !sameGateInput(item, ticket.row)
  )
    throw Error(
      'The gate entry claim was not confirmed. Its original text remains saved.',
    );
  let result: Input = {};
  if (owner() !== account) return false;
  if (!phoneOffline()) {
    try {
      const response = await fetch('/api/mobile/editor', {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Business-Editor': '1',
        },
        body: JSON.stringify({
          owner: account,
          kind: 'project-gate',
          input: ticket.row.input,
          submissionId: key,
        }),
        signal: AbortSignal.timeout(90000),
      });
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === 'object' && !Array.isArray(body))
        result = body as Input;
      if (!response.ok) result = { ...result, ok: false };
    } catch {
      /* A persisted append is held; only its receipt can resolve a lost response. */
    }
  }
  if (owner() !== account) return false;
  const answer = (
    await transact((send) =>
      send({
        projectGateCommand: {
          action: 'resolve',
          key,
          claim: ticket.claim,
          result,
        },
      }),
    )
  ).projectGateCommand;
  if (answer?.resolved !== true)
    throw Error('Gate entry acknowledgement was not saved. Reopen to review.');
  window.dispatchEvent(new Event('phone-editor-updated'));
  return true;
}
async function syncProjectSchedule(account: string, item: PhoneRow) {
  const key = item.key;
  const ticket = (
    await transact((send) =>
      send({ projectScheduleCommand: { action: 'claim', key } }),
    )
  ).projectScheduleCommand;
  if (ticket?.held) {
    window.dispatchEvent(new Event('phone-editor-updated'));
    return;
  }
  const before = scheduleRowTarget(item);
  const target = ticket?.row && scheduleRowTarget(ticket.row);
  if (
    !ticket?.claim ||
    !ticket.row ||
    !isProjectSchedule(ticket.row) ||
    ticket.row.state !== 'sending' ||
    ticket.row.key !== key ||
    !before ||
    !target ||
    !sameScheduleTarget(before, target) ||
    before.title !== target.title ||
    before.version !== target.version ||
    ticket.row.projectSchedule?.format !== 1 ||
    ticket.row.projectSchedule.receiptVersion !== 1 ||
    ticket.row.projectSchedule.sourceId !==
      `${target.stageId}:${target.kind}:${target.index}` ||
    ticket.row.projectSchedule.epoch !== item.projectSchedule?.epoch ||
    !sameScheduleInput(item, ticket.row)
  )
    throw Error(
      'The planning submission claim was not confirmed. Reopen to review.',
    );
  let result: Input = {};
  if (account !== owner()) return;
  if (!phoneOffline()) {
    try {
      const response = await fetch('/api/mobile/editor', {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Business-Editor': '1',
        },
        body: JSON.stringify({
          owner: account,
          kind: 'project-schedule',
          input: ticket.row.input,
          submissionId: key,
        }),
        signal: AbortSignal.timeout(90000),
      });
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === 'object' && !Array.isArray(body))
        result = body as Input;
      if (!response.ok) result = { ...result, ok: false };
    } catch {
      // A persisted claim stays held after a missing or ambiguous response.
    }
  }
  if (account !== owner()) return;
  const reply = await transact((send) =>
    send({
      projectScheduleCommand: {
        action: 'resolve',
        key,
        claim: ticket.claim,
        result,
      },
    }),
  );
  if (reply.projectScheduleCommand?.resolved !== true)
    throw Error('Planning acknowledgement was not saved. Reopen to review.');
  window.dispatchEvent(new Event('phone-editor-updated'));
}

async function syncQuotation(account: string, item: PhoneRow) {
  const operation = item.key;
  // The conditions-only spelling remains compatible with earlier native apps.
  // New action kinds never fall back to generic row mutation or delivery.
  const field =
    item.kind === 'conditions' ? 'conditionsCommand' : 'quotationCommand';
  const exchange = (send: Exchange, command: Input) =>
    field === 'conditionsCommand'
      ? send({ conditionsCommand: command })
      : send({ quotationCommand: command });
  const ticket = (
    await transact((send) =>
      exchange(send, { action: 'claim', key: operation }),
    )
  )[field];
  if (ticket?.held) {
    window.dispatchEvent(new Event('phone-editor-updated'));
    return;
  }
  if (
    !ticket?.claim ||
    ticket.row?.kind !== item.kind ||
    !isQuotationCommand(ticket.row.kind) ||
    ticket.row.state !== 'sending' ||
    ticket.row.key !== operation
  )
    throw Error(
      'Quotation submission claim was not confirmed. Reopen to review.',
    );
  let result: Input = {};
  if (account !== owner()) return;
  if (!phoneOffline()) {
    try {
      const response = await fetch('/api/mobile/editor', {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Business-Editor': '1',
        },
        body: JSON.stringify({
          owner: account,
          kind: ticket.row.kind,
          input: ticket.row.input,
        }),
        signal: AbortSignal.timeout(90000),
      });
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === 'object' && !Array.isArray(body))
        result = body as Input;
      if (!response.ok) result = { ...result, ok: false };
    } catch {
      // A claimed submission always becomes review after an uncertain reply.
    }
  }
  if (account !== owner()) return;
  const reply = await transact((send) =>
    exchange(send, {
      action: 'resolve',
      key: operation,
      claim: ticket.claim,
      result,
    }),
  );
  if (reply[field]?.resolved !== true)
    throw Error('Quotation acknowledgement was not saved. Reopen to review.');
  window.dispatchEvent(new Event('phone-editor-updated'));
}
function operationTarget(row: PhoneRow): string | undefined {
  const command =
    row.kind === 'operation'
      ? row.input
      : row.kind === 'record' && row.input.section === 'operations'
        ? (row.input.values as Input | undefined)
        : undefined;
  if (!command) return;
  const entity = ['milestone_progress', 'save_project_milestones'].includes(
    String(command.action),
  )
    ? 'project_milestones'
    : [
          'site_note',
          'task_progress',
          'save_project_tasks',
          'dependency_add',
          'dependency_remove',
        ].includes(String(command.action))
      ? 'project_tasks'
      : undefined;
  if (!entity) return;
  const input = command.input as Input | undefined;
  return typeof input?.id === 'string' ? `${entity}:${input.id}` : undefined;
}
async function syncOperation(account: string, item: PhoneRow) {
  const key = item.key;
  const ticket = (
    await transact((send) =>
      send({ operationCommand: { action: 'claim', key } }),
    )
  ).operationCommand;
  if (ticket?.held) {
    window.dispatchEvent(new Event('phone-editor-updated'));
    return;
  }
  if (
    !ticket?.claim ||
    ticket.row?.kind !== 'operation' ||
    ticket.row.state !== 'sending' ||
    ticket.row.key !== key ||
    !isOperationDraftAction(ticket.row.input.action) ||
    ticket.row.input.action !== item.input.action ||
    !operationTarget(ticket.row) ||
    operationTarget(ticket.row) !== operationTarget(item)
  )
    throw Error(
      'Operation submission claim was not confirmed. Reopen to review.',
    );
  let result: Input = {};
  if (account !== owner()) return;
  if (!phoneOffline()) {
    try {
      const response = await fetch('/api/mobile/editor', {
        method: 'POST',
        cache: 'no-store',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Business-Editor': '1',
        },
        body: JSON.stringify({
          owner: account,
          kind: 'operation',
          input: ticket.row.input,
        }),
        signal: AbortSignal.timeout(90000),
      });
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === 'object' && !Array.isArray(body))
        result = body as Input;
      if (!response.ok) result = { ...result, ok: false };
    } catch {
      /* A persisted claim remains held after an uncertain response. */
    }
  }
  if (account !== owner()) return;
  const reply = await transact((send) =>
    send({
      operationCommand: { action: 'resolve', key, claim: ticket.claim, result },
    }),
  );
  if (reply.operationCommand?.resolved !== true)
    throw Error('Operation acknowledgement was not saved. Reopen to review.');
  window.dispatchEvent(new Event('phone-editor-updated'));
}
const contactEditors = new Set<() => Promise<() => void>>();
export function registerContactEditor(prepare: () => Promise<() => void>) {
  contactEditors.add(prepare);
  return () => {
    contactEditors.delete(prepare);
  };
}
export async function freezeContactEditors() {
  const resume: (() => void)[] = [];
  try {
    for (const prepare of contactEditors) resume.push(await prepare());
  } catch (error) {
    resume.forEach((release) => release());
    throw error;
  }
  return () => resume.forEach((release) => release());
}
export async function contactRecoveryPage(cursor = '') {
  const result = await transact((send) =>
    send({ recovery: { action: 'contact_list', cursor } }),
  );
  return result.recovery ?? { items: [], next: null };
}
export async function inspectContactRecovery(item: RecoveryItem) {
  const result = await transact((send) =>
    send({
      recovery: {
        action: 'contact_inspect',
        source: item.source,
        key: item.key,
        fingerprint: item.fingerprint,
      },
    }),
  );
  if (!result.contactRecovery?.contactToken || !result.contactRecovery.draft)
    throw Error('Reopen the saved contact copy to review it.');
  return result.contactRecovery;
}
export async function restoreContactRecovery(
  item: RecoveryItem,
  expectedContactToken: string,
) {
  const result = await transact((send) =>
    send({
      recovery: {
        action: 'contact_restore',
        source: item.source,
        key: item.key,
        fingerprint: item.fingerprint,
        expectedContactToken,
        replaceCurrent: true,
      },
    }),
  );
  if (
    result.recovery?.restored !== true ||
    !result.recovery.contactToken ||
    result.recovery.reopen !== '/dashboard/device-quotation'
  )
    throw Error(
      'Contact recovery unconfirmed. Reopen the contact form to check the saved copy.',
    );
  return result.recovery;
}
export async function recoverContact(
  item: RecoveryItem,
  confirm: (view: ContactInspection) => boolean,
) {
  const resume = await freezeContactEditors();
  let committed = false;
  try {
    const view = await inspectContactRecovery(item);
    if (!confirm(view)) return false;
    const restored = await restoreContactRecovery(item, view.contactToken);
    committed = true;
    window.location.replace(restored.reopen!);
    return true;
  } finally {
    if (!committed) resume();
  }
}
const chunk = 192 * 1024;
async function attachmentHash(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

export function access(
  update?: (rows: PhoneRow[], store: Store) => void,
  file?: {
    key: string;
    blob: File;
    descriptor?: NonNullable<PhoneRow['file']>;
    scope?: unknown[];
  },
  contact?: { token: () => string; written: (token: string) => void },
): Promise<PhoneRow[]> {
  return transact(async (send) => {
    const store = await send();
    if (update) {
      const requests = new Map(
        store.rows
          .filter(isOperationRequest)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const workOrders = new Map(
        store.rows
          .filter(isOperationWorkOrder)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const handovers = new Map(
        store.rows
          .filter(isOperationHandover)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const plans = new Map(
        store.rows
          .filter(isOperationPlan)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const structures = new Map(
        store.rows
          .filter(isOperationStructure)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const inspections = new Map(
        store.rows
          .filter(isOperationInspection)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const snags = new Map(
        store.rows
          .filter(isOperationSnag)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const stocks = new Map(
        store.rows
          .filter(isOperationStock)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      const settings = new Map(
        store.rows
          .filter(isCompanySettings)
          .map((row) => [row.key, JSON.stringify(row)]),
      );
      let shared = false;
      if (file?.descriptor && store.attachmentIntegrity && store.generation) {
        const { descriptor, blob } = file;
        if (!blob.size || blob.size > 16 * 1024 * 1024)
          throw Error('Invalid attachment size.');
        descriptor.sha256 = await attachmentHash(await blob.arrayBuffer());
        // A repeatable address allows re-selection after process death.
        // Keep the operation ID independent of the attachment address.
        const seed = JSON.stringify([
          store.generation,
          file.scope,
          descriptor.sha256,
        ]);
        const hex = await attachmentHash(new TextEncoder().encode(seed).buffer);
        descriptor.key = [
          hex.slice(0, 8),
          hex.slice(8, 12),
          '4' + hex.slice(13, 16),
          '8' + hex.slice(17, 20),
          hex.slice(20, 32),
        ].join('-');
        shared = store.rows.some(
          (r) =>
            r.file?.key === descriptor.key &&
            r.file?.sha256 === descriptor.sha256 &&
            r.file?.size === blob.size,
        );
      }
      update(store.rows, store);
      if (
        store.rows.filter(isOperationRequest).length !== requests.size ||
        store.rows.some(
          (row) =>
            (requests.has(row.key) || isOperationRequest(row)) &&
            requests.get(row.key) !== JSON.stringify(row),
        ) ||
        [...requests.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && requests.has(file.key))
      )
        throw Error(
          'Material requests remain in their dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isOperationWorkOrder).length !== workOrders.size ||
        store.rows.some(
          (row) =>
            (workOrders.has(row.key) || isOperationWorkOrder(row)) &&
            workOrders.get(row.key) !== JSON.stringify(row),
        ) ||
        [...workOrders.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && workOrders.has(file.key))
      )
        throw Error(
          'Work orders remain in their dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isOperationHandover).length !== handovers.size ||
        store.rows.some(
          (row) =>
            (handovers.has(row.key) || isOperationHandover(row)) &&
            handovers.get(row.key) !== JSON.stringify(row),
        ) ||
        [...handovers.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && handovers.has(file.key))
      )
        throw Error(
          'Handovers remain in their dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isOperationPlan).length !== plans.size ||
        store.rows.some(
          (row) =>
            (plans.has(row.key) || isOperationPlan(row)) &&
            plans.get(row.key) !== JSON.stringify(row),
        ) ||
        [...plans.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && plans.has(file.key))
      )
        throw Error(
          'Plans remain in their dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isOperationStructure).length !== structures.size ||
        store.rows.some(
          (row) =>
            (structures.has(row.key) || isOperationStructure(row)) &&
            structures.get(row.key) !== JSON.stringify(row),
        ) ||
        [...structures.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && structures.has(file.key))
      )
        throw Error(
          'Plan structure remains in its dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isOperationInspection).length !== inspections.size ||
        store.rows.some(
          (row) =>
            (inspections.has(row.key) || isOperationInspection(row)) &&
            inspections.get(row.key) !== JSON.stringify(row),
        ) ||
        [...inspections.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && inspections.has(file.key))
      )
        throw Error(
          'Inspection work remains in its dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isOperationSnag).length !== snags.size ||
        store.rows.some(
          (row) =>
            (snags.has(row.key) || isOperationSnag(row)) &&
            snags.get(row.key) !== JSON.stringify(row),
        ) ||
        [...snags.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && snags.has(file.key))
      )
        throw Error(
          'Snag work remains in its dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isOperationStock).length !== stocks.size ||
        store.rows.some(
          (row) =>
            (stocks.has(row.key) || isOperationStock(row)) &&
            stocks.get(row.key) !== JSON.stringify(row),
        ) ||
        [...stocks.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && stocks.has(file.key))
      )
        throw Error(
          'Stock movement work remains in its dedicated review. Original inputs cannot use generic editing or cleanup.',
        );
      if (
        store.rows.filter(isCompanySettings).length !== settings.size ||
        store.rows.some(
          (row) =>
            (settings.has(row.key) || isCompanySettings(row)) &&
            settings.get(row.key) !== JSON.stringify(row),
        ) ||
        [...settings.keys()].some(
          (key) => !store.rows.some((row) => row.key === key),
        ) ||
        (file && settings.has(file.key))
      )
        throw Error(
          'Company settings and earlier saved settings are held in their dedicated review. Original values and images cannot use generic editing or cleanup.',
        );
      if (file && !shared) {
        const { blob } = file;
        const key = file.descriptor?.key ?? file.key;
        const storeOwner = owner();
        let offset = 0;
        while (offset < blob.size) {
          const start = offset;
          const bytes = new Uint8Array(
            await blob.slice(start, start + chunk).arrayBuffer(),
          );
          let binary = '';
          for (let i = 0; i < bytes.length; i += 8192)
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          const part = { part: key, index: start / chunk, data: btoa(binary) };
          // Android only acknowledges an existing offset for identical bytes.
          // Never replay the row commit, an access denial or a provider call.
          const result = await send(part).catch((error: unknown) => {
            if (
              !(error instanceof StorageTimeout) ||
              owner() !== storeOwner ||
              !store.generation
            )
              throw error;
            return send(part);
          });
          if (result.written !== true)
            throw Error('Update the Android app to save attachments.');
          offset = start + bytes.length;
          if (file.descriptor?.sha256 && result.stagedBytes !== undefined) {
            const saved = result.stagedBytes;
            if (
              !Number.isSafeInteger(saved) ||
              saved < offset ||
              saved > blob.size ||
              (saved !== blob.size && saved % chunk !== 0)
            )
              throw Error('Invalid attachment checkpoint.');
            offset = saved;
          }
        }
      }
      const result = await send({
        version: store.version,
        rows: store.rows,
        ...(contact ? { contactToken: contact.token() } : {}),
      });
      if (contact) {
        if (!result.contactToken)
          throw Error('Quotation save unconfirmed. Reopen before retrying.');
        contact.written(result.contactToken);
      }
      window.dispatchEvent(new Event('phone-editor-updated'));
    }
    return store.rows;
  });
}
export function readAttachment(row: PhoneRow) {
  return transact(async (send) => {
    if (!row.file) throw Error('Missing attachment');
    const buffers: ArrayBuffer[] = [];
    for (let start = 0; start < row.file.size; start += chunk) {
      const { data } = await send({
        part: row.file.key ?? row.key,
        index: start / chunk,
      });
      if (!data) throw Error('File not found on this phone.');
      buffers.push(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
    }
    const file = new File(buffers, row.file.name, { type: row.file.type });
    if (file.size !== row.file.size) throw Error('Incomplete attachment');
    if (
      row.file.sha256 &&
      (await attachmentHash(await file.arrayBuffer())) !== row.file.sha256
    )
      throw Error(
        'Attachment verification failed. The saved copy was retained.',
      );
    return file;
  });
}
export function phoneRows() {
  return hasPhone() ? access() : Promise.resolve([] as PhoneRow[]);
}
export function phoneState(): Promise<Store> {
  return hasPhone()
    ? transact((send) => send())
    : Promise.resolve({ rows: [], version: 0 });
}
export async function recoveryPage(cursor = '') {
  const result = await transact((send) =>
    send({ recovery: { action: 'list', cursor } }),
  );
  return result.recovery ?? { items: [], next: null };
}
export async function inspectRecovery(item: RecoveryItem) {
  const result = await transact((send) =>
    send({
      recovery: {
        action: 'inspect',
        source: item.source,
        key: item.key,
        fingerprint: item.fingerprint,
      },
    }),
  );
  if (!result.recoveryRow) throw Error('Reopen the earlier phone copy.');
  return {
    row: result.recoveryRow,
    conflict: result.recovery?.conflict === true,
  };
}
export async function restoreRecovery(item: RecoveryItem) {
  const result = await transact((send) =>
    send({
      recovery: {
        action: 'restore',
        source: item.source,
        key: item.key,
        fingerprint: item.fingerprint,
      },
    }),
  );
  if (result.recovery?.restored !== true)
    throw Error('Recovery was not confirmed. Reopen to check the saved copy.');
  window.dispatchEvent(new Event('phone-editor-updated'));
  return result.recovery;
}
export async function continueRecovered(key: string, handle: string) {
  const result = await transact((send) =>
    send({ recovery: { action: 'release', key, handle } }),
  );
  if (result.recovery?.continued !== true)
    throw Error('Continuation was not confirmed. Reopen the saved copy.');
  window.dispatchEvent(new Event('phone-editor-updated'));
}
function writable(row: PhoneRow) {
  if (row.recovery) throw Error('Review recovered work before continuing.');
  if (row.state === 'sending' || row.state === 'review')
    throw Error(
      row.error || 'Sync needs confirmation. Check the online record first.',
    );
}
export async function storeQuote(row: PhoneRow) {
  await access((rows) => putQuote(rows, row));
}
function putQuote(rows: PhoneRow[], row: PhoneRow) {
  const old = rows.find((item) => item.key === row.key);
  if (old) {
    writable(old);
    if (old.state !== 'draft')
      throw Error('Already saved. Open Quotations to review this document.');
    Object.assign(old, row);
  } else rows.push(row);
}
// Unconfirmed dimensions belong to a draft. Only storeEstimate can queue them.
export function savePricingDraft(id: string, draft: Input) {
  return access((rows) => {
    const old = rows.find((row) => row.key === id);
    if (!old || old.kind !== 'quote' || old.state !== 'draft' || old.remote)
      throw Error('Quotation is no longer a local draft.');
    old.pricingDraft = draft;
  });
}
function savedSft(rows: PhoneRow[], id: string, version: number) {
  if (!id || !Number.isSafeInteger(version) || version <= 0)
    throw Error('Reopen the current quotation before saving measurements.');
  const matching = rows.filter(
    (row) => row.key === id || (row.kind === 'sft' && row.input.id === id),
  );
  const unfinished = matching.filter((row) => row.state !== 'done');
  if (unfinished.length > 1)
    throw Error(
      'Several phone copies need review before changing these measurements.',
    );
  const row = unfinished[0];
  if (
    row &&
    (row.kind !== 'sft' ||
      row.input.id !== id ||
      row.state !== 'draft' ||
      row.recovery ||
      Number(row.input.version) !== version)
  )
    throw Error(
      'Saved measurements changed or await confirmation. Review the phone copy before editing this version.',
    );
  return row;
}
export async function readSavedSftDraft(
  id: string,
  version: number,
): Promise<Input | null> {
  const row = savedSft(await phoneRows(), id, version);
  const input = row?.input.input;
  if (!row) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error(
      'Saved measurements could not be read. Keep the phone copy for review.',
    );
  return input as Input;
}
export async function saveSavedSftDraft(
  id: string,
  version: number,
  label: string,
  input: Input,
): Promise<void> {
  await access((rows) => {
    const old =
      savedSft(rows, id, version) ??
      rows.find(
        (row) => row.key === id && row.kind === 'sft' && row.state === 'done',
      );
    if (!old && rows.some((row) => row.key === id))
      throw Error('Another phone copy uses this document ID.');
    const draft: PhoneRow = {
      key: old?.key ?? id,
      kind: 'sft',
      state: 'draft',
      label,
      input: { id, version, input },
    };
    if (old) rows[rows.indexOf(old)] = draft;
    else rows.push(draft);
  });
}
export async function storeEstimate(
  id: string,
  label: string,
  version: number,
  input: Input,
) {
  await access((rows) => {
    const candidates = rows.filter(
      (item) =>
        item.key === id ||
        (item.kind === 'sft' && item.input.id === id && item.state !== 'done'),
    );
    if (candidates.length > 1)
      throw Error(
        'Several phone copies need review before saving measurements.',
      );
    const old = candidates[0];
    if (old) writable(old);
    if (
      old?.kind === 'sft' &&
      old.state !== 'done' &&
      (old.state !== 'draft' || Number(old.input.version) !== version)
    )
      throw Error(
        'Saved measurements changed or await confirmation. Reopen the current quotation before submitting.',
      );
    if (old?.kind === 'quote' && !old.remote) {
      delete old.pricingDraft;
      old.estimate = input;
      old.state = 'pending';
      return;
    }
    const next: PhoneRow = {
      key: old?.key ?? id,
      kind: 'sft',
      label,
      input: {
        id: old?.remote ?? id,
        version:
          old?.state === 'done'
            ? Math.max(version, Number(old.input.version))
            : (old?.input.version ?? version),
        input,
      },
      state: 'pending',
    };
    if (old) Object.assign(old, next);
    else rows.push(next);
  });
  if (!phoneOffline()) void syncEditors();
}
export async function storeBoq(input: Input) {
  const key = String(input.id || crypto.randomUUID());
  await access((rows) => {
    const old = rows.find((item) => item.key === key);
    if (old) writable(old);
    if (
      !old &&
      rows.some(
        (item) =>
          item.kind === 'boq' &&
          item.state !== 'done' &&
          item.input.projectId === input.projectId,
      )
    )
      throw Error('Open the pending BOQ for this project first.');
    const next: PhoneRow = {
      key,
      kind: 'boq',
      label: String(input.title),
      state: 'pending',
      input: {
        ...input,
        id: old ? old.input.id : input.id,
        version:
          old?.state === 'done' && old.remote === input.id
            ? Math.max(Number(input.version), Number(old.input.version))
            : old
              ? old.input.version
              : input.version,
      },
    };
    if (old) Object.assign(old, next);
    else rows.push(next);
  });
  if (!phoneOffline()) void syncEditors();
  return { ok: true, id: key, message: 'Saved on this phone. Pending sync.' };
}
export function isProjectStageLifecycle(row: PhoneRow): boolean {
  // Legacy/unmarked copies of this new operation cannot use a generic send or
  // discard path either. Only its dedicated native protocol owns the command.
  return (
    row.projectStageLifecycle !== undefined ||
    (row.kind === 'site' && row.input.operation === 'stage_execution')
  );
}
export function isProjectMarketplaceRequest(row: PhoneRow): boolean {
  return (
    row.projectMarketplaceRequest !== undefined ||
    (row.kind === 'site' && row.input.operation === 'marketplace_request')
  );
}
export function isProjectStageQc(row: PhoneRow): boolean {
  return (
    row.projectStageQc !== undefined ||
    (row.kind === 'site' && row.input.operation === 'stage_qc')
  );
}
export function isProjectStageField(row: PhoneRow): boolean {
  return (
    row.projectStageField !== undefined ||
    (row.kind === 'site' &&
      ['stage_field', 'work', 'checklist'].includes(
        String(row.input.operation),
      ))
  );
}
export function isProjectDailyReport(row: PhoneRow): boolean {
  return (
    row.projectDailyReport !== undefined ||
    (row.kind === 'site' &&
      ['site_report', 'report_add'].includes(String(row.input.operation)))
  );
}
export function isProjectMaterialTransition(row: PhoneRow): boolean {
  return (
    row.projectMaterialTransition !== undefined ||
    (row.kind === 'site' &&
      [
        'material_transition',
        'material_update',
        'delivery',
        'order_amount',
      ].includes(String(row.input.operation)))
  );
}
export function isProjectProcurement(row: PhoneRow): boolean {
  return (
    row.projectProcurement !== undefined ||
    (row.kind === 'site' &&
      [
        'material_order_permission',
        'material_homeowner_cash',
        'material_permission',
        'cash',
      ].includes(String(row.input.operation)))
  );
}
function hasRetainedOperationAction(
  command: unknown,
  actions: readonly string[],
): boolean {
  if (!command || typeof command !== 'object' || Array.isArray(command))
    return false;
  const input = command as Input;
  // A conflicting or malformed alias cannot hide a recognizable original.
  return [input.operation, input.action].some(
    (value) => typeof value === 'string' && actions.includes(value),
  );
}
export function isOperationRequest(row: PhoneRow): boolean {
  if (row.operationRequest !== undefined) return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create'].includes(String(row.input.section))
        ? row.input.values
        : undefined;
  return hasRetainedOperationAction(command, [
    'request_create',
    'request_submit',
    'request_approve',
    'request_reject',
    'request_cancel',
  ]);
}
export function isOperationWorkOrder(row: PhoneRow): boolean {
  if (row.operationWorkOrder !== undefined) return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create'].includes(String(row.input.section))
        ? row.input.values
        : undefined;
  return hasRetainedOperationAction(command, [
    'work_order_create',
    'work_order_issue',
    'work_order_cancel',
    'work_order_progress',
    'work_order_measure',
    'measurement_verify',
    'measurement_reject',
    'measurement_certify',
  ]);
}

export function isOperationHandover(row: PhoneRow): boolean {
  if (row.operationHandover !== undefined) return true;
  if (row.kind === 'record' && row.input.section === 'operation_handover')
    return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create', 'operation_handover'].includes(
            String(row.input.section),
          )
        ? row.input.values
        : undefined;
  return hasRetainedOperationAction(command, [
    'handover_create',
    'handover_save',
    'handover_approve',
  ]);
}

export function isOperationPlan(row: PhoneRow): boolean {
  if (row.operationPlan !== undefined) return true;
  if (row.kind === 'record' && row.input.section === 'operation_plan')
    return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create', 'operation_plan'].includes(
            String(row.input.section),
          )
        ? row.input.values
        : undefined;
  return hasRetainedOperationAction(command, [
    'plan_create',
    'plan_revise',
    'plan_refresh',
    'plan_approve',
    'plan_status',
  ]);
}

export function isOperationStructure(row: PhoneRow): boolean {
  if (row.operationStructure !== undefined) return true;
  if (row.kind === 'record' && row.input.section === 'operation_structure')
    return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create', 'operation_structure'].includes(
            String(row.input.section),
          )
        ? row.input.values
        : undefined;
  return hasRetainedOperationAction(command, [
    'save_work_packages',
    'save_project_milestones',
    'save_project_tasks',
    'dependency_add',
    'dependency_remove',
  ]);
}

export function isOperationInspection(row: PhoneRow): boolean {
  if (row.operationInspection !== undefined) return true;
  if (row.kind === 'record' && row.input.section === 'operation_inspection')
    return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create', 'operation_inspection'].includes(
            String(row.input.section),
          )
        ? row.input.values
        : undefined;
  return hasRetainedOperationAction(command, [
    'inspection_create',
    'inspection_save',
    'inspection_approve',
  ]);
}

export function isOperationStock(row: PhoneRow): boolean {
  if (row.operationStock !== undefined) return true;
  if (row.kind === 'record' && row.input.section === 'operation_stock')
    return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create', 'operation_stock'].includes(
            String(row.input.section),
          )
        ? row.input.values
        : undefined;
  if (
    command &&
    typeof command === 'object' &&
    !Array.isArray(command) &&
    (command as Input).kind === 'stock'
  )
    return true;
  return hasRetainedOperationAction(command, [
    'stock_purchase_receipt',
    'stock_transfer',
    'stock_issue_to_site',
    'stock_return_from_site',
    'stock_consumption',
    'stock_scrap',
    'stock_damage',
    'stock_adjustment',
    'stock_count',
    'stock_reversal',
  ]);
}

export function isOperationSnag(row: PhoneRow): boolean {
  if (row.operationSnag !== undefined) return true;
  if (row.kind === 'record' && row.input.section === 'operation_snag')
    return true;
  const command =
    row.kind === 'operation' || row.kind === 'site'
      ? row.input
      : row.kind === 'record' &&
          ['operations', 'operation_create', 'operation_snag'].includes(
            String(row.input.section),
          )
        ? row.input.values
        : undefined;
  if (
    command &&
    typeof command === 'object' &&
    !Array.isArray(command) &&
    (command as Input).kind === 'snag'
  )
    return true;
  return hasRetainedOperationAction(command, [
    'snag_create',
    'snag_assign',
    'snag_in_progress',
    'snag_ready_for_review',
    'snag_verified',
    'snag_closed',
    'snag_reopened',
  ]);
}

export function isLegacyCompanySettings(row: PhoneRow): boolean {
  return (
    row.kind === 'workflow' ||
    (row.kind === 'record' && row.input.section === 'branding')
  );
}
export function isCompanySettings(row: PhoneRow): boolean {
  return (
    row.companySettings !== undefined ||
    row.input.operation === 'settings_save' ||
    isLegacyCompanySettings(row)
  );
}

export async function removeReviewed(key: string) {
  if (running) throw Error('Wait for the current sync to finish.');
  await access((rows) => {
    if (
      rows.some(
        (row) =>
          row.key === key && row.reviewedProjectRole && row.state !== 'done',
      )
    )
      throw Error(
        'The original project-role submission remains saved for receipt review.',
      );
    if (rows.some((row) => row.key === key && isOperationRequest(row)))
      throw Error(
        'The original material request remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isOperationWorkOrder(row)))
      throw Error(
        'The original work order remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isOperationHandover(row)))
      throw Error(
        'The original handover remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isOperationPlan(row)))
      throw Error(
        'The original execution plan remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isOperationStructure(row)))
      throw Error(
        'The original plan structure remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isOperationStock(row)))
      throw Error(
        'The original stock movement remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isOperationSnag(row)))
      throw Error(
        'The original snag remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isOperationInspection(row)))
      throw Error(
        'The original inspection remains retained. Review its receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isProjectProcurement(row)))
      throw Error(
        'The original procurement command remains retained. Review its exact receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isCompanySettings(row)))
      throw Error(
        'These settings remain retained. Review their original receipt or proven-unsent cancellation in Settings.',
      );
    if (
      rows.some(
        (row) =>
          localCutlistParent(row) === key ||
          (row.key === key && localCutlistParent(row)),
      )
    )
      throw Error(
        'This cutlist remains saved with its original creation. Open its local editor to review it.',
      );
    if (rows.some((row) => row.key === key && isProjectStageLifecycle(row)))
      throw Error(
        'The stage command remains retained. Review its original copy and receipt in the project timeline.',
      );
    if (rows.some((row) => row.key === key && isProjectMarketplaceRequest(row)))
      throw Error(
        'The original supplier request remains saved. Use its native receipt or proven-unsent cancellation review.',
      );
    if (rows.some((row) => row.key === key && isProjectStageField(row)))
      throw Error(
        'The original field work remains retained. Review its exact source, receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isProjectStageQc(row)))
      throw Error(
        'The original QC finding remains saved. Use its dedicated receipt or proven-unsent cancellation review.',
      );
    if (rows.some((row) => row.key === key && isProjectMaterialTransition(row)))
      throw Error(
        'The original material command remains retained. Review its exact receipt or proven-unsent cancellation.',
      );
    if (rows.some((row) => row.key === key && isProjectDailyReport(row)))
      throw Error(
        'The original daily report remains saved. Use its dedicated receipt or proven-unsent cancellation review.',
      );
    if (
      rows.some(
        (row) =>
          row.key === key &&
          row.input.section === 'operation_create' &&
          row.state !== 'done',
      )
    )
      throw Error('The original creation remains saved for confirmation.');
    const retained = rows.find(
      (row) =>
        row.key === key &&
        (isQuotationCommand(row.kind) ||
          row.kind === 'operation' ||
          isProjectGate(row) ||
          (row.kind === 'site' && row.input.operation === 'gate_add') ||
          isProjectSchedule(row) ||
          (row.kind === 'site' && row.input.operation === 'schedule')),
    );
    if (retained)
      throw Error(
        isProjectGate(retained) ||
          (retained.kind === 'site' && retained.input.operation === 'gate_add')
          ? 'Gate entry text remains saved for receipt review. Open the project gate entry form.'
          : isProjectSchedule(retained) ||
              (retained.kind === 'site' &&
                retained.input.operation === 'schedule')
            ? 'Planning dates and notes remain saved for review. Check the current project schedule before another submission.'
            : 'Submitted section inputs remain saved for review. Check the current quotation before another submission.',
      );
    const index = rows.findIndex(
      (item) =>
        item.key === key && ['review', 'sending', 'draft'].includes(item.state),
    );
    if (index >= 0) rows.splice(index, 1);
  });
}
let running = false;
function siteReceiptKind(row: PhoneRow) {
  if (row.kind !== 'site') return;
  switch (row.input.operation) {
    case 'plan':
    case 'curing':
      return 'project-curing';
    case 'materials':
      return 'project-material-request';
  }
}

function siteAcknowledged(row: PhoneRow, response: unknown) {
  if (!response || typeof response !== 'object') return false;
  const r = response as Record<string, unknown>;
  if (
    r.ok !== true ||
    r.submissionId !== row.key ||
    r.operation !== row.input.operation ||
    r.projectId !== row.input.projectId ||
    typeof r.projectId !== 'string' ||
    !gateUuid.test(r.projectId)
  )
    return false;
  if (r.operation !== 'materials')
    return typeof r.id === 'string' && gateUuid.test(r.id);
  const target = row.input.target as Record<string, unknown> | undefined;
  if (
    !target ||
    typeof r.stageId !== 'string' ||
    !gateUuid.test(r.stageId) ||
    r.stageId !== target.stageId ||
    !Number.isSafeInteger(r.index) ||
    r.index !== target.index
  )
    return false;
  const ids = r.materialIds;
  try {
    const items: unknown = JSON.parse(
      String((row.input.values as Input).items),
    );
    return (
      Array.isArray(items) &&
      items.length > 0 &&
      Array.isArray(ids) &&
      ids.length === items.length &&
      new Set(ids).size === ids.length &&
      ids.every((id: unknown) => typeof id === 'string' && gateUuid.test(id))
    );
  } catch {
    return false;
  }
}

async function sendSiteCommand(
  account: string,
  row: PhoneRow,
  file: File | null,
) {
  const kind = siteReceiptKind(row);
  if (!kind || !gateUuid.test(row.key)) return { ok: false };
  const send = async (lookup: boolean) => {
    if (phoneOffline() || owner() !== account) throw Error('Workspace changed');
    const envelope = JSON.stringify({
      owner: account,
      kind: lookup ? kind + '-receipt' : kind,
      input: row.input,
      submissionId: row.key,
    });
    const form = new FormData();
    if (file) {
      form.set('envelope', envelope);
      form.set('file', file);
    }
    const response = await fetch('/api/mobile/editor', {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        ...(!file ? { 'Content-Type': 'application/json' } : {}),
        'X-Business-Editor': '1',
      },
      body: file ? form : envelope,
      signal: AbortSignal.timeout(90000),
    });
    if (response.status >= 500) throw Error('Unconfirmed response');
    if (!response.ok) return { ok: false };
    const value: unknown = await response.json();
    return { ok: siteAcknowledged(row, value) };
  };
  try {
    return await send(false);
  } catch {
    // The round receipt cannot prove that the photograph was saved.
    if (file) return { ok: false };
    return send(true);
  }
}

export async function syncEditors() {
  if (running || !hasPhone() || phoneOffline()) return;
  running = true;
  (window as Device).businessEditorBusy = true;
  const account = owner();
  const deferredGateEntries = new Set<string>();
  try {
    if (account) await checkProjectReceipts(account);
    while (account && account === owner() && !phoneOffline()) {
      const state = await phoneState();
      const list = state.rows;
      const item = list.find(
        (row) =>
          row.state === 'pending' &&
          !row.reviewedProcurement &&
          !row.reviewedProjectRole &&
          row.input.section !== 'operation_create' &&
          row.input.localPreparation !== true &&
          !isProjectStageLifecycle(row) &&
          !isProjectMarketplaceRequest(row) &&
          !isProjectStageQc(row) &&
          !isProjectStageField(row) &&
          !isProjectMaterialTransition(row) &&
          !isProjectProcurement(row) &&
          !isOperationWorkOrder(row) &&
          !isOperationRequest(row) &&
          !isOperationHandover(row) &&
          !isOperationPlan(row) &&
          !isOperationStructure(row) &&
          !isOperationInspection(row) &&
          !isOperationStock(row) &&
          !isOperationSnag(row) &&
          !isProjectDailyReport(row) &&
          !isCompanySettings(row) &&
          // The native dispatcher owns new cutlist creation. A renderer cannot
          // attest to its receipt or safely replay its non-idempotent request.
          !(
            state.localCutlistDrafts === 1 &&
            row.kind === 'cutlist' &&
            typeof row.input.id !== 'string'
          ) &&
          !deferredGateEntries.has(row.key) &&
          !row.recovery &&
          !(
            row.kind === 'operation' &&
            list.some(
              (other) =>
                other.key !== row.key &&
                other.state !== 'done' &&
                operationTarget(other) !== undefined &&
                operationTarget(other) === operationTarget(row),
            )
          ) &&
          !list.some(
            (other) =>
              (other.state === 'review' || other.state === 'sending') &&
              ((row.kind === 'project' &&
                other.kind === 'project' &&
                other.input.leadId === row.input.leadId) ||
                (row.kind === 'site' &&
                  other.kind === 'site' &&
                  other.input.projectId === row.input.projectId) ||
                (row.kind === 'media' &&
                  other.kind === 'media' &&
                  other.input.to === row.input.to &&
                  other.input.connectionId === row.input.connectionId) ||
                (quotationRevision(row.kind) &&
                  quotationRevision(other.kind) &&
                  other.input.id === row.input.id)),
          ),
      );
      if (!item) break;
      if (isQuotationCommand(item.kind)) {
        await syncQuotation(account, item);
        continue;
      }
      if (item.kind === 'operation') {
        await syncOperation(account, item);
        continue;
      }
      if (isProjectSchedule(item)) {
        await syncProjectSchedule(account, item);
        continue;
      }
      if (isProjectGate(item)) {
        if (!(await syncProjectGate(account, item)))
          deferredGateEntries.add(item.key);
        continue;
      }
      // Persist the claim before transmitting. A lost response must never
      // replay a non-idempotent create on the next launch.
      const claimed = await access((rows) => {
        const current = rows.find((row) => row.key === item.key);
        if (current?.state !== 'pending') throw Error('Document changed');
        current.state = 'sending';
      });
      const row = claimed.find((r) => r.key === item.key)!;
      if (account !== owner()) break;
      let result: {
        ok?: boolean;
        id?: string;
        revisionId?: string;
        projectId?: string;
        version?: number;
        message?: string;
      } = {};
      try {
        const file = row.file ? await readAttachment(row) : null;
        if (account !== owner()) break;
        if (phoneOffline()) {
          await access((rows) => {
            const saved = rows.find((x) => x.key === row.key);
            if (saved?.state === 'sending') {
              if (row.kind === 'cutlist' && typeof row.input.id !== 'string') {
                saved.state = 'review';
                saved.error =
                  'Creation remains held after Sync was turned off. Check the saved project before continuing.';
              } else saved.state = 'pending';
            }
          });
          break;
        }
        if (row.kind === 'media') {
          if (!file) throw Error('Attachment missing');
          result = await deliverAttachment(account, row, file);
        } else if (siteReceiptKind(row)) {
          result = await sendSiteCommand(account, row, file);
        } else {
          const envelope = JSON.stringify({
            owner: account,
            kind: row.kind,
            input: row.input,
          });
          const form = new FormData();
          if (file) {
            form.set('envelope', envelope);
            form.set('file', file);
          }
          const response = await fetch('/api/mobile/editor', {
            method: 'POST',
            cache: 'no-store',
            redirect: 'error',
            headers: {
              ...(!file ? { 'Content-Type': 'application/json' } : {}),
              'X-Business-Editor': '1',
            },
            body: file ? form : envelope,
            signal: AbortSignal.timeout(90000),
          });
          if (response.ok || response.status === 422)
            result = await response.json();
          if ([401, 403].includes(response.status))
            result = {
              message:
                'Sign in with the original account and review this change.',
            };
        }
      } catch {
        /* An interrupted reply leaves the durable copy for review. */
      }
      if (account !== owner()) break;
      await access((rows) => {
        const current = rows.find((r) => r.key === row.key);
        if (!current || current.state !== 'sending') return;
        const remote =
          row.kind === 'project'
            ? result.ok === true &&
              typeof result.projectId === 'string' &&
              gateUuid.test(result.projectId)
              ? result.projectId
              : undefined
            : row.kind === 'quote'
              ? result.revisionId
              : row.kind === 'boq' || row.kind === 'cutlist'
                ? result.id
                : row.kind === 'sft'
                  ? String(row.input.id)
                  : row.key;
        if (!result.ok || !remote) {
          current.state = 'review';
          current.error =
            result.message ||
            'Sync unconfirmed. Check the online record before retrying.';
          return;
        }
        current.remote = remote;
        if (row.kind === 'quote' && row.estimate) {
          current.kind = 'sft';
          current.input = { id: remote, version: 1, input: row.estimate };
          delete current.estimate;
          current.state = 'pending';
          return;
        }
        current.state = 'done';
        delete current.file;
        if (
          row.kind !== 'project' &&
          (row.kind !== 'record' || row.input.section !== 'attendance')
        )
          current.input = {
            id: remote,
            version: result.version ?? Number(row.input.version ?? 0) + 1,
          };
        const parents = new Set(rows.map(localCutlistParent).filter(Boolean));
        const done = rows.filter(
          (r) =>
            r.state === 'done' &&
            !parents.has(r.key) &&
            !isCompanySettings(r) &&
            !isOperationWorkOrder(r) &&
            !isOperationRequest(r) &&
            !isOperationHandover(r) &&
            !isOperationPlan(r) &&
            !isOperationStructure(r) &&
            !isOperationInspection(r) &&
            !isOperationStock(r) &&
            !isOperationSnag(r),
        );
        for (const expired of done.slice(0, -10))
          rows.splice(rows.indexOf(expired), 1);
      });
    }
  } catch {
    /* The encrypted copy is retained for the next foreground check. */
  } finally {
    running = false;
    (window as Device).businessEditorBusy = false;
  }
}

// Issuing a tax invoice is a separate, explicit online operation.
export function billRevision(row: PhoneRow) {
  const version = row.input.billVersion;
  return typeof version === 'string' && version
    ? version
    : JSON.stringify([row.input, row.file]);
}

export async function storeBill(
  key: string,
  kind: 'sales_invoice' | 'purchase_bill',
  fields: Record<string, string>,
  state: Input,
  file?: File,
  expected?: string | null,
) {
  const billVersion = crypto.randomUUID();
  const blobKey = crypto.randomUUID();
  const descriptor = file
    ? { key: blobKey, name: file.name, type: file.type, size: file.size }
    : undefined;
  await access(
    (rows) => {
      const row: PhoneRow = {
        key,
        kind: 'bill',
        ...(descriptor ? { file: descriptor } : {}),
        state: 'draft',
        label:
          (kind === 'sales_invoice' ? 'Sales invoice' : 'Supplier bill') +
          ' · ' +
          (fields.partyName || fields.date || 'Draft'),
        input: { kind, fields, state, billVersion },
      };
      const old = rows.find((r) => r.key === key);
      if (
        expected !== undefined &&
        expected !== (old ? billRevision(old) : null)
      )
        throw Error(
          'This bill changed or was discarded. Reopen saved changes before saving.',
        );
      if (old?.recovery)
        throw Error('Review recovered work before continuing.');
      if (!old) rows.push(row);
      else if (
        old.kind === 'bill' &&
        old.input.kind === kind &&
        old.state === 'draft'
      ) {
        delete old.file;
        Object.assign(old, row);
      } else throw Error('Draft changed');
    },
    file && descriptor
      ? { key: blobKey, blob: file, descriptor, scope: ['bill', key] }
      : undefined,
  );
  return billVersion;
}

async function deliverAttachment(account: string, row: PhoneRow, file: File) {
  if (
    !row.created ||
    Date.now() - row.created >= 86400000 ||
    Date.now() < row.created
  )
    return {
      ok: false,
      message: 'Check the conversation before sending this older file.',
    };
  const { connectionId, to, caption } = row.input;
  const form = new FormData();
  form.set('connectionId', String(connectionId));
  form.set('file', file);
  const headers = { 'X-Workspace-Scope': account };
  const upload = await fetch('/api/whatsapp/media', {
    method: 'POST',
    headers,
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
  });
  const media = await upload.json();
  if (!upload.ok || !media.mediaId || !media.mediaType)
    return { ok: false, message: media.message || 'Attachment upload failed.' };
  if (phoneOffline() || owner() !== account) throw Error();
  const response = await fetch('/api/whatsapp/messages', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      messageType: 'media',
      ...(row.input.replyToId ? { replyToId: row.input.replyToId } : {}),
      connectionId,
      to,
      caption,
      mediaId: media.mediaId,
      mediaType: media.mediaType,
      filename: media.fileName,
    }),
  });
  const result = await response.json();
  return { ok: response.ok && result.sent === true, message: result.message };
}

export async function saveWork(row: PhoneRow, file?: File) {
  if (isOperationRequest(row))
    throw Error(
      'Use the saved material request form and its exact current source. Earlier requests remain held.',
    );
  if (isOperationWorkOrder(row))
    throw Error(
      'Use the saved work order form and its exact current source. Earlier originals remain held.',
    );
  if (isOperationHandover(row))
    throw Error(
      'Use the saved handover form and its exact current source. Earlier handovers remain held.',
    );
  if (isOperationPlan(row))
    throw Error(
      'Use the saved execution plan form and its exact current source. Earlier execution plans remain held.',
    );
  if (isOperationStructure(row))
    throw Error(
      'Use the saved plan structure form and its exact current source. Earlier structure commands remain held.',
    );
  if (isOperationInspection(row))
    throw Error(
      'Use the saved inspection form and its exact current source. Earlier inspection commands remain held.',
    );
  if (isOperationStock(row))
    throw Error(
      'Use the saved stock movement form and its exact current source. Earlier stock movement commands remain held.',
    );
  if (isOperationSnag(row))
    throw Error(
      'Use the saved snag form and its exact current source. Earlier snag commands remain held.',
    );
  if (isProjectProcurement(row))
    throw Error(
      'Use the retained procurement editor and its exact current authority. Earlier permission and cash records remain held.',
    );
  if (isCompanySettings(row))
    throw Error(
      'Use the retained Settings editor and its exact current section source. Earlier settings remain held.',
    );
  if (isProjectStageField(row))
    throw Error(
      'Use the retained field work and its exact work or checklist source.',
    );
  if (isProjectMaterialTransition(row))
    throw Error(
      'Use the retained material command and its current canonical source.',
    );
  if (isProjectDailyReport(row))
    throw Error('Use the retained daily report and its original eight fields.');
  if (isProjectStageQc(row))
    throw Error(
      'Use the retained QC finding and its isolated inspection photograph.',
    );
  if (isProjectMarketplaceRequest(row))
    throw Error('Use the retained supplier request in the project.');
  if (isProjectStageLifecycle(row))
    throw Error('Use the retained stage command in its project timeline.');
  if (file) {
    if (!file.size || file.size > (row.kind === 'media' ? 16 : 8) * 1024 * 1024)
      throw Error('File is empty or too large for this form.');
    row.file = { name: file.name, size: file.size, type: file.type };
  }
  row.created = Date.now();
  await access(
    (rows) => {
      if (
        rows.some(
          (other) =>
            other.key === row.key ||
            (other.state !== 'done' &&
              other.kind === row.kind &&
              JSON.stringify(other.input) === JSON.stringify(row.input) &&
              JSON.stringify(other.file) === JSON.stringify(row.file)),
        )
      )
        throw Error('Already saved on this phone. Review the existing entry.');
      rows.push(row);
    },
    file && row.file
      ? {
          key: row.key,
          blob: file,
          descriptor: row.file,
          scope: [
            row.kind,
            row.input.projectId,
            row.input.connectionId,
            row.input.to,
          ],
        }
      : undefined,
  );
  if (
    !phoneOffline() &&
    row.state === 'pending' &&
    row.input.section !== 'operation_create'
  )
    void syncEditors();
}
// These commands always require explicit online confirmation in Phone saves.
export async function stageRecord(
  section: 'operations' | 'catalog' | 'branding' | 'lead' | 'proof',
  label: string,
  values: Input,
) {
  try {
    await saveWork({
      kind: 'record',
      key: crypto.randomUUID(),
      state: 'draft',
      label,
      input: { section, values },
    });
    return 'Saved on this phone. Review and submit from Settings when online.';
  } catch (error) {
    return error instanceof Error
      ? error.message
      : 'Could not save on this phone.';
  }
}
const siteRoles = new Set([
  'project_director',
  'project_manager',
  'architect',
  'structural_engineer',
  'site_engineer',
  'supervisor',
  'quality_inspector',
  'watchman',
  'procurement',
  'storekeeper',
  'electrical_engineer',
  'plumbing_engineer',
  'mep_engineer',
  'quantity_surveyor',
  'accounts_officer',
  'contractor',
]);
export function isProjectRoleDraft(row: PhoneRow) {
  if (
    row.kind !== 'site' ||
    row.state !== 'draft' ||
    row.file ||
    row.recovery ||
    row.reviewedProjectRole ||
    !gateUuid.test(row.key)
  )
    return false;
  const { projectId, operation, values, target } = row.input;
  if (
    typeof projectId !== 'string' ||
    !gateUuid.test(projectId) ||
    Object.keys(row.input).length !== 4 ||
    !values ||
    typeof values !== 'object' ||
    Array.isArray(values) ||
    !target ||
    typeof target !== 'object' ||
    Array.isArray(target)
  )
    return false;
  const fields = values as Input;
  const ref = target as Input;
  if (operation === 'role')
    return (
      Object.keys(ref).length === 0 &&
      Object.keys(fields).length === 2 &&
      typeof fields.user_id === 'string' &&
      gateUuid.test(fields.user_id) &&
      typeof fields.role === 'string' &&
      siteRoles.has(fields.role)
    );
  return (
    operation === 'remove_role' &&
    Object.keys(fields).length === 0 &&
    Object.keys(ref).length === 2 &&
    typeof ref.id === 'string' &&
    gateUuid.test(ref.id) &&
    typeof ref.version === 'number' &&
    Number.isInteger(ref.version) &&
    ref.version > 0 &&
    ref.version <= 2147483647
  );
}

export function draftReview(row: PhoneRow) {
  return JSON.stringify([row.key, row.kind, row.label, row.input]);
}

export async function submitDraft(key: string, reviewed?: string) {
  const bundled = (window as Device).businessBundledWorkspace === true;
  // Bundled screens intentionally keep using local writers, even online.
  // Check the native owner's real Sync and network state, not that UI flag.
  if (!bundled && phoneOffline())
    throw Error('Turn on Sync and connect to submit.');
  await access((rows, store) => {
    if (bundled && store.syncConnected !== true)
      throw Error('Turn on Sync and connect to submit.');
    const retained = rows.find((row) => row.key === key);
    if (retained && isOperationRequest(retained))
      throw Error(
        'Review the saved material request and its original receipt in Operations.',
      );
    if (retained && isOperationWorkOrder(retained))
      throw Error(
        'Review the saved work order and its original receipt in Operations.',
      );
    if (retained && isOperationHandover(retained))
      throw Error(
        'Review the saved handover and its original receipt in Operations.',
      );
    if (retained && isOperationPlan(retained))
      throw Error(
        'Review the saved execution plan and its original receipt in Operations.',
      );
    if (retained && isOperationStructure(retained))
      throw Error(
        'Review the saved plan structure and its original receipt in Operations.',
      );
    if (retained && isOperationInspection(retained))
      throw Error(
        'Review the saved inspection and its original receipt in Operations.',
      );
    if (retained && isOperationStock(retained))
      throw Error(
        'Review the saved stock movement and its original receipt in Operations.',
      );
    if (retained && isOperationSnag(retained))
      throw Error(
        'Review the saved snag and its original receipt in Operations.',
      );
    if (retained?.input.localPreparation === true)
      throw Error('This workflow is saved on the phone for review only.');
    if (retained && isProjectProcurement(retained))
      throw Error(
        'Review the retained procurement command and its original receipt in the project.',
      );
    if (retained && isCompanySettings(retained))
      throw Error(
        'Review the retained settings and original receipt in their dedicated Settings editor.',
      );
    if (retained && isProjectMaterialTransition(retained))
      throw Error(
        'Review the retained material command and its original receipt in the project.',
      );
    if (retained && isProjectDailyReport(retained))
      throw Error(
        'Review the retained daily report and its original receipt in the project.',
      );
    if (retained && isProjectStageField(retained))
      throw Error(
        'Review the retained field command and its original evidence in the project.',
      );
    if (retained && isProjectStageQc(retained))
      throw Error(
        'Review the retained QC finding and original evidence in the project.',
      );
    if (retained && isProjectMarketplaceRequest(retained))
      throw Error(
        'Review the retained supplier request and its original offer in the project.',
      );
    if (retained && isProjectStageLifecycle(retained))
      throw Error('Review the retained stage command in its project timeline.');
    if (retained?.kind === 'record' && retained.input.section === 'attendance')
      throw Error('Review attendance in Employees before recording it.');
    if (
      retained?.kind === 'finance' &&
      retained.input.action === 'receipt_draft'
    )
      throw Error('Review this receipt in Finance before recording payment.');
    if (
      retained &&
      (isProjectGate(retained) ||
        (retained.kind === 'site' && retained.input.operation === 'gate_add'))
    )
      throw Error(
        'Review the current phone copy in its project gate entry form.',
      );
    const row = rows.find(
      (x) =>
        x.key === key &&
        x.state === 'draft' &&
        ['record', 'site', 'crm', 'workflow', 'finance', 'defaults'].includes(
          x.kind,
        ),
    );
    if (
      !row ||
      isProjectSchedule(row) ||
      (row.kind === 'site' && row.input.operation === 'schedule')
    )
      throw Error('Review the current phone copy in its planning editor.');
    if (bundled && (!isProjectRoleDraft(row) || store.projectRoleReview !== 1))
      throw Error(
        'This phone copy requires its dedicated review form. It remains saved.',
      );
    if (
      (bundled || reviewed !== undefined) &&
      (rows.filter((item) => item.key === key).length !== 1 ||
        draftReview(row) !== reviewed)
    )
      throw Error(
        'The saved draft changed. Reopen it and review before submitting.',
      );
    row.state = 'pending';
  });
  // The native storage commit schedules the worker. Do not send through a
  // hosted endpoint from the packaged UI or run competing delivery loops.
  if (!bundled) await syncEditors();
}

export function cutlistWriter() {
  return phoneDraftWriter();
}

export function localCutlistParent(row: PhoneRow): string | null {
  const parent = row.input.localCutlistParent;
  return row.kind === 'cutlist' && typeof parent === 'string' ? parent : null;
}
const localCutlistUnavailable =
  'Update the Android app before editing this new phone cutlist. Its saved creation is retained.';
function requireLocalCutlists(store: Store) {
  if (store.localCutlistDrafts !== 1 || !store.generation)
    throw Error(localCutlistUnavailable);
}
export function readLocalCutlists() {
  return transact(async (send) => {
    const store = await send();
    requireLocalCutlists(store);
    return store.rows;
  });
}
export function localCutlistWriter() {
  const account = owner();
  return (update: (rows: PhoneRow[]) => void) => {
    if (!account || owner() !== account || !hasPhone())
      throw Error(unavailable);
    return transact(async (send) => {
      const store = await send();
      requireLocalCutlists(store);
      update(store.rows);
      await send({ version: store.version, rows: store.rows });
      window.dispatchEvent(new Event('phone-editor-updated'));
      return store.rows;
    });
  };
}
export function promoteLocalCutlist(input: {
  key: string;
  parent: string;
  editToken: string;
  remote: string;
  version: number;
}) {
  return transact(async (send) => {
    const store = await send();
    requireLocalCutlists(store);
    const result = await send({
      version: store.version,
      localCutlistDraft: { action: 'promote', ...input },
    });
    const moved = result.localCutlistDraft;
    if (
      moved?.promoted !== true ||
      moved.key !== input.key ||
      moved.remote !== input.remote ||
      moved.version !== input.version ||
      typeof moved.editToken !== 'string' ||
      !gateUuid.test(moved.editToken) ||
      moved.editToken === input.editToken
    )
      throw Error(
        'Cutlist handoff unconfirmed. Reopen the phone copy before continuing.',
      );
    window.dispatchEvent(new Event('phone-editor-updated'));
    return { remote: moved.remote };
  });
}
export function localCutlistPromoter() {
  const account = owner();
  return (input: Parameters<typeof promoteLocalCutlist>[0]) => {
    if (!account || owner() !== account || !hasPhone())
      throw Error(unavailable);
    return promoteLocalCutlist(input);
  };
}
export function phoneDraftWriter() {
  const account = owner();
  return (update: (rows: PhoneRow[], store: Store) => void) => {
    if (!account || owner() !== account || !hasPhone())
      throw Error(unavailable);
    return access(update);
  };
}
export async function storeCutlist(
  key: string,
  document: Input,
  version?: number,
) {
  await access((rows) => {
    const old = rows.find((x) => x.key === key);
    if (
      rows.some(
        (row) =>
          localCutlistParent(row) === key ||
          (row.key === key && localCutlistParent(row)),
      )
    )
      throw Error(
        'Open this cutlist’s local editor. The original creation and later draft must stay separate.',
      );
    if (old) {
      writable(old);
      if (old.kind !== 'cutlist') throw Error('Document conflict.');
    }
    const target = old?.remote ?? (version ? key : undefined);
    const row: PhoneRow = {
      key,
      kind: 'cutlist',
      state: 'pending',
      label: String(document.projectName),
      input: {
        document,
        ...(target
          ? { id: target, version: old?.input.version ?? version }
          : {}),
      },
    };
    if (old) Object.assign(old, row);
    else rows.push(row);
  });
  if (!phoneOffline()) void syncEditors();
}
