import type {
  OperationStockAction,
  OperationStockCommand,
} from '../app/dashboard/operations/operation-stock-types';
import {
  stockIds,
  stockPreparation,
  stockReceiptFor,
} from '../app/dashboard/operations/operation-stock.test-fixtures';
export const user = stockIds.actor,
  org = stockIds.organization,
  project = stockIds.project,
  stock = stockIds.original,
  submissionId = stockIds.submission,
  member = stockIds.request;
export const inputFor = (
  action: OperationStockAction,
  projectId: string | null = project,
) => stockPreparation(action, projectId).command;
export const receiptFor = (input: OperationStockCommand) =>
  stockReceiptFor(
    input,
    stockPreparation(input.operation, input.projectId).source,
  );
export const input = inputFor('stock_transfer'),
  receipt = receiptFor(input);
