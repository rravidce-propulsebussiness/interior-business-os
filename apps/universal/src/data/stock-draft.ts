import { matchesReference } from './operation-source.ts';
import { siteQuantityUnits } from './site-quantities.ts';
import type { ScopedWorkspaceStore, WorkspaceData } from './workspace-types.ts';

// Local preparation only. Never replace a retained submission identity.
export function stockPatch(
  data: WorkspaceData,
  patch: WorkspaceData,
  create: () => string,
): WorkspaceData {
  return {
    ...patch,
    idempotency_key: data.idempotency_key ?? create(),
  };
}

export function stockIssues(
  action: string,
  input: Readonly<Record<string, unknown>>,
) {
  const issues: { path: string; message: string }[] = [];
  const { source_location_id: source, destination_location_id: destination } =
    input;
  if (
    typeof source === 'string' &&
    source &&
    typeof destination === 'string' &&
    source.toLowerCase() === destination.toLowerCase()
  )
    issues.push({
      path: 'destination_location_id',
      message: 'Choose a destination different from the source.',
    });
  const count = action === 'stock_count';
  const key = count ? 'physical_quantity' : 'quantity';
  const value = input[key];
  if (typeof value === 'string' && /^-?\d+(\.\d{1,6})?$/.test(value)) {
    const zero = !/[1-9]/.test(value);
    if (count && value.startsWith('-'))
      issues.push({
        path: key,
        message: 'A physical count cannot be negative.',
      });
    else if (!count && action === 'stock_adjustment' && zero)
      issues.push({ path: key, message: 'Enter a non-zero adjustment.' });
    else if (
      !count &&
      action !== 'stock_adjustment' &&
      (zero || value.startsWith('-'))
    )
      issues.push({
        path: key,
        message: 'Enter a positive movement quantity.',
      });
  }
  return issues;
}

export async function stockIssueIssues(
  store: Pick<ScopedWorkspaceStore, 'get'>,
  input: Readonly<Record<string, unknown>>,
  current: () => boolean,
): Promise<Record<string, string>> {
  const itemId = input.request_item_id;
  const lotId = input.lot_id;
  const unavailable = 'Review an available approved request item.';
  if (
    !current() ||
    typeof itemId !== 'string' ||
    typeof lotId !== 'string' ||
    typeof input.project_id !== 'string' ||
    !input.project_id
  )
    return { request_item_id: unavailable };
  try {
    const entity = 'material_issue_request_items';
    const item = await store.get(entity, itemId);
    if (!current() || !matchesReference(item, entity, itemId))
      return { request_item_id: unavailable };
    const requestId = item.data.request_id;
    if (typeof requestId !== 'string' || !requestId)
      return { request_item_id: unavailable };
    const [request, lot] = await Promise.all([
      store.get('material_issue_requests', requestId),
      store.get('inventory_lots', lotId),
    ]);
    if (
      !current() ||
      !matchesReference(request, 'material_issue_requests', requestId) ||
      !['approved', 'partially_issued'].includes(request.status)
    )
      return { request_item_id: unavailable };
    if (
      request.data.project_id !== input.project_id ||
      item.data.project_id !== input.project_id
    )
      return { request_item_id: 'Choose an item from the selected project.' };
    const source = request.data.source_location_id;
    const destination = request.data.destination_location_id;
    const issues: Record<string, string> = {};
    if (!source || source !== input.source_location_id)
      issues.source_location_id = 'Choose the source on the approved request.';
    if (!destination || destination !== input.destination_location_id)
      issues.destination_location_id =
        'Choose the destination on the approved request.';
    if (
      !matchesReference(lot, 'inventory_lots', lotId) ||
      typeof item.data.variant_id !== 'string' ||
      !item.data.variant_id ||
      typeof item.data.unit !== 'string' ||
      !item.data.unit ||
      lot.data.variant_id !== item.data.variant_id ||
      lot.data.unit !== item.data.unit
    )
      issues.lot_id = 'Choose a lot with the requested material and unit.';
    const requested = siteQuantityUnits(item.data.quantity);
    const approved = siteQuantityUnits(item.data.approved_quantity);
    const issued = siteQuantityUnits(item.data.issued_quantity);
    const quantity = siteQuantityUnits(input.quantity);
    if (
      requested === null ||
      approved === null ||
      issued === null ||
      requested <= 0n ||
      approved > requested ||
      issued < 0n ||
      issued > approved
    )
      issues.request_item_id = 'Review the approved and issued quantities.';
    else if (
      quantity === null ||
      quantity <= 0n ||
      quantity > approved - issued
    )
      issues.quantity = 'Use a positive quantity within the approved balance.';
    return issues;
  } catch {
    return { request_item_id: unavailable };
  }
}
