import {
  newOperationRequestForm,
  operationRequestReceiptSchema,
} from './operation-request-schema';
import {
  operationRequestCommand,
  operationRequestIndex,
  type OperationRequestWorkspaceProps,
} from './operation-request-model';
import {
  requestPayload,
  requestId,
  requestProject,
  requestSubmission,
  requestCreate,
  requestApproval,
} from './operation-request.test-fixtures';
import type {
  OperationRequestAction,
  OperationRequestForm,
} from './operation-request-types';
import type {
  OperationRequestIdentity,
  OperationRequestView,
} from './operation-request-native';

export const requestLocalId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const requestSecondLocalId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export function requestWorkspace(): OperationRequestWorkspaceProps {
  const p = requestPayload();
  return operationRequestIndex({
    organizationId: p.organization_id,
    projectId: p.project_id,
    access: {
      schemaVersion: 1,
      complete: p.complete,
      view: true,
      submit: p.can_submit,
    },
    creation: p.creation,
    sources: p.sources,
    choices: p.choices,
    reason: p.reason,
  })!;
}
export function requestIdentity(
  operation: OperationRequestAction = 'request_create',
): OperationRequestIdentity {
  return {
    operation,
    projectId: requestProject,
    recordId: operation === 'request_create' ? requestLocalId : requestId,
  };
}
export function requestCompleteValues(
  operation: OperationRequestAction,
): OperationRequestForm {
  return operation === 'request_create'
    ? requestCreate().values
    : operation === 'request_approve'
      ? requestApproval().values
      : operation === 'request_submit'
        ? {}
        : { reason: '  Original detailed reason  ' };
}
export function requestNativeView(
  operation: OperationRequestAction = 'request_create',
  values: OperationRequestForm | null = null,
): OperationRequestView {
  const workspace = requestWorkspace();
  const source = structuredClone(
    operation === 'request_create'
      ? workspace.creation!
      : workspace.sources[0]!,
  );
  if (operation === 'request_submit') {
    source.status = 'draft';
    source.target.version = 1;
    source.actions = ['request_submit', 'request_reject', 'request_cancel'];
  }
  const identity = requestIdentity(operation);
  return {
    supported: true,
    ...identity,
    token: 'a'.repeat(64),
    target: structuredClone(source.target),
    currentTarget: structuredClone(source.target),
    source,
    currentSource: structuredClone(source),
    choices: structuredClone(workspace.choices),
    currentChoices: structuredClone(workspace.choices),
    values: structuredClone(values),
    currentValues: newOperationRequestForm(operation, source),
    status: 'draft',
    conflict: false,
    message: '',
    canSave: true,
    canSubmit:
      !!values &&
      !!operationRequestCommand(
        operation,
        identity.projectId,
        source.target,
        values,
        source,
        workspace.choices,
      ),
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
  };
}
export function requestSubmittedView(
  operation: OperationRequestAction = 'request_create',
): OperationRequestView {
  return {
    ...requestNativeView(operation, requestCompleteValues(operation)),
    status: 'pending',
    canSave: false,
    canSubmit: false,
    submissionId: requestSubmission,
  };
}
export function requestExactReceipt(
  view: OperationRequestView = requestSubmittedView(),
) {
  return operationRequestReceiptSchema.parse({
    ok: true,
    operation: view.operation,
    projectId: view.projectId,
    target: view.target,
    values: view.values,
    submissionId: view.submissionId,
    result: {
      id: view.target.requestId ?? requestId,
      entity: 'material_issue_requests',
      version: view.target.version + 1,
      status:
        view.operation === 'request_create'
          ? 'draft'
          : view.operation === 'request_submit'
            ? 'submitted'
            : view.operation === 'request_reject'
              ? 'rejected'
              : view.operation === 'request_cancel'
                ? 'cancelled'
                : 'approved',
    },
  });
}

export function requestLegacyProtectedView() {
  const identity = requestIdentity();
  return {
    supported: true as const,
    ref: {
      family: 'legacy_request_creation' as const,
      sourceMenu: 'e'.repeat(64),
      projectId: identity.projectId,
      key: requestSubmission,
    },
    token: 'f'.repeat(64),
    status: 'done' as const,
    target: null,
    values: null,
    submissionId: requestSubmission,
    receipt: null,
    attachments: null,
    readOnly: true as const,
    canSave: false as const,
    canSubmit: false as const,
    canCancel: false as const,
    canCheckReceipt: false,
    canRestore: false as const,
    canRequeue: false as const,
    hasHistory: false,
    message: 'Stored legacy request from an earlier workspace',
    legacyInput: {
      section: 'operation_create' as const,
      projectId: identity.projectId,
      values: {
        action: 'request_create' as const,
        input: {
          project_id: identity.projectId,
          reason: '  Original legacy request input  ',
          items: [
            { quantity: '7.000000', unit: 'sheet', variant_id: requestId },
          ],
          extra_original: { exact: '  retained\n' },
        },
      },
    },
    legacyAcknowledgment: {
      kind: 'stored_legacy_evidence' as const,
      remoteId: requestId,
      acknowledgedVersion: 0,
      receipt: { original_status: 'stored legacy result' },
    },
  };
}
