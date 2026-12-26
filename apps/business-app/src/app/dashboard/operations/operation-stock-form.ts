import {
  OPERATION_STOCK_FORM_KEYS,
  parseOperationStockForm,
} from './operation-stock-command';
import type {
  OperationStockAction,
  OperationStockForm,
  OperationStockForms,
} from './operation-stock-types';
export { parseOperationStockForm } from './operation-stock-command';
/** Initial navigation hints never replace an already retained raw preparation. */
export function newOperationStockForm<A extends OperationStockAction>(
  operation: A,
  projectId: string | null,
  seed: Partial<OperationStockForms[A]> = {},
): OperationStockForms[A] {
  const values = Object.fromEntries(
    OPERATION_STOCK_FORM_KEYS[operation].map((key) => [key, '']),
  );
  const parsed = parseOperationStockForm(operation, {
    ...values,
    ...seed,
    project_id: projectId ?? '',
  });
  if (!parsed) throw Error('Use the exact initial stock fields.');
  return parsed;
}
export function editOperationStockField(
  operation: OperationStockAction,
  original: OperationStockForm,
  key: string,
  value: string,
): OperationStockForm | null {
  const parsed = parseOperationStockForm(operation, original);
  if (!parsed || key === 'project_id' || !Object.hasOwn(parsed, key))
    return null;
  return parseOperationStockForm(operation, { ...parsed, [key]: value });
}
