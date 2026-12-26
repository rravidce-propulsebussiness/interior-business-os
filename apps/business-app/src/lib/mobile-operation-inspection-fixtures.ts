import type {
  OperationInspectionAction,
  OperationInspectionCommand,
} from '../app/dashboard/operations/operation-inspection-types';
import {
  inspectionIds,
  inspectionPreparation,
  inspectionReceiptFor,
} from '../app/dashboard/operations/operation-inspection.test-fixtures';
export const user = inspectionIds.actor,
  org = inspectionIds.organization,
  project = inspectionIds.project,
  inspection = inspectionIds.inspection,
  submissionId = inspectionIds.submission;
export const inputFor = (action: OperationInspectionAction) =>
  inspectionPreparation(action).command;
export const receiptFor = (input: OperationInspectionCommand) =>
  inspectionReceiptFor(input, inspectionPreparation(input.operation).source);
export const input = inputFor('inspection_create'),
  receipt = receiptFor(input);

export const member = inspectionIds.template;
