import type {
  OperationSnagAction,
  OperationSnagCommand,
} from '../app/dashboard/operations/operation-snag-types';
import {
  snagIds,
  snagPreparation,
  snagReceiptFor,
} from '../app/dashboard/operations/operation-snag.test-fixtures';
export const user = snagIds.actor,
  org = snagIds.organization,
  project = snagIds.project,
  snag = snagIds.record,
  submissionId = snagIds.submission,
  member = snagIds.peer;
export const inputFor = (action: OperationSnagAction) =>
  snagPreparation(action).command;
export const receiptFor = (input: OperationSnagCommand) =>
  snagReceiptFor({ ...snagPreparation(input.operation), command: input });
export const input = inputFor('snag_create'),
  receipt = receiptFor(input);
