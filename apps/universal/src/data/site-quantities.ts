// Compare decimal strings at the command schema's six-place precision.
// The submitted values stay untouched, including large material quantities.
function units(value: unknown) {
  if (typeof value !== 'string' || !/^-?\d{1,26}(\.\d{1,6})?$/.test(value))
    return null;
  const [whole = '', fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

export { units as siteQuantityUnits };

export function siteQuantityIssues(
  action: string,
  input: Readonly<Record<string, unknown>>,
) {
  const issues: { path: string; message: string }[] = [];
  const positive = (path: string, value: unknown) => {
    const quantity = units(value);
    if (quantity !== null && quantity <= 0n)
      issues.push({ path, message: 'Enter a quantity greater than zero.' });
  };
  if (action === 'request_create') {
    const source = input.source_location_id;
    const destination = input.destination_location_id;
    if (
      typeof source === 'string' &&
      source &&
      typeof destination === 'string' &&
      source.toLowerCase() === destination.toLowerCase()
    )
      issues.push({
        path: 'destination_location_id',
        message: 'Choose a site different from the issuing store.',
      });
    if (Array.isArray(input.items))
      input.items.forEach((item, index) =>
        positive('items.' + index + '.quantity', item?.quantity),
      );
  }
  if (action === 'request_approve' && Array.isArray(input.items)) {
    const seen = new Set<string>();
    input.items.forEach((item, index) => {
      const path = 'items.' + index + '.';
      const id = typeof item?.id === 'string' ? item.id.toLowerCase() : '';
      if (id && seen.has(id))
        issues.push({
          path: path + 'id',
          message: 'Include each requested item only once.',
        });
      if (id) seen.add(id);
      const quantity = units(item?.approved_quantity);
      if (quantity !== null && quantity < 0n)
        issues.push({
          path: path + 'approved_quantity',
          message: 'The approved quantity cannot be negative.',
        });
    });
  }
  if (action === 'work_order_create' || action === 'work_order_measure')
    positive('quantity', input.quantity);
  if (action === 'work_order_create') {
    const amount = units(input.agreed_amount);
    if (amount !== null && amount < 0n)
      issues.push({
        path: 'agreed_amount',
        message: 'The agreed amount cannot be negative.',
      });
  }
  const percentage = (path: string, value: bigint | null) => {
    if (value !== null && (value < 0n || value > 100000000n))
      issues.push({ path, message: 'Enter a percentage from 0 to 100.' });
  };
  if (action === 'milestone_progress')
    percentage('completion_percentage', units(input.completion_percentage));
  if (action === 'work_order_progress') {
    const completed = units(input.completed_percentage);
    const accepted = units(input.accepted_percentage);
    percentage('completed_percentage', completed);
    percentage('accepted_percentage', accepted);
    if (
      !issues.length &&
      completed !== null &&
      accepted !== null &&
      accepted > completed
    )
      issues.push({
        path: 'accepted_percentage',
        message: 'Accepted work cannot exceed completed work.',
      });
  }
  return issues;
}
