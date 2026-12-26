import { operationStockUuidSchema } from './operation-stock-schema';
import type {
  OperationStockAction,
  OperationStockForm,
  OperationStockIdentity,
} from './operation-stock-types';

export const OPERATION_STOCK_USAGE_ACTIONS = [
  'stock_consumption',
  'stock_scrap',
  'stock_damage',
] as const;
export type OperationStockUsageAction =
  (typeof OPERATION_STOCK_USAGE_ACTIONS)[number];
export type OperationStockUsageSeed = {
  projectId: string;
  lotId: string;
  sourceLocationId: string;
};
export function isOperationStockUsageAction(
  operation: OperationStockAction,
): operation is OperationStockUsageAction {
  return (OPERATION_STOCK_USAGE_ACTIONS as readonly string[]).includes(
    operation,
  );
}
export function validOperationStockUsageSeed(
  seed: OperationStockUsageSeed,
): boolean {
  return [seed.projectId, seed.lotId, seed.sourceLocationId].every(
    (id) => operationStockUuidSchema.safeParse(id).success,
  );
}
/** This projection only chooses an editor. It never changes saved fields or grants stock access. */
export function matchesOperationStockUsage(
  identity: OperationStockIdentity,
  values: OperationStockForm,
  seed: OperationStockUsageSeed,
): boolean {
  if (
    !validOperationStockUsageSeed(seed) ||
    identity.projectId !== seed.projectId ||
    !isOperationStockUsageAction(identity.operation) ||
    !('lot_id' in values) ||
    !('source_location_id' in values)
  )
    return false;
  return (
    values.project_id.toLowerCase() === seed.projectId &&
    values.lot_id.toLowerCase() === seed.lotId &&
    values.source_location_id.toLowerCase() === seed.sourceLocationId &&
    values.area_id === '' &&
    values.task_id === '' &&
    values.work_package_id === '' &&
    values.estimate_line_id === '' &&
    values.movement_date === ''
  );
}
