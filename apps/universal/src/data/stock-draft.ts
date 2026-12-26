import type { WorkspaceData } from './workspace-types.ts';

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
