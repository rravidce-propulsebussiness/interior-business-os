/** Preserve supported receipt filters when opening an old Finance bookmark. */
export function legacyReceiptListHref(
  entity: string,
  canViewFinance: boolean,
  query: Record<string, unknown>,
): string | null {
  if (entity !== 'payments' || !canViewFinance) return null;
  // The generic register still serves restricted Finance roles and filters
  // which the shared Payments view cannot represent. Do not discard them.
  if (
    Object.entries(query).some(
      ([key, value]) =>
        value !== undefined &&
        value !== '' &&
        (!['q', 'contract_id', 'page'].includes(key) ||
          typeof value !== 'string'),
    )
  )
    return null;
  const params = new URLSearchParams({ tab: 'payments' });
  const contract = query.contract_id;
  if (typeof contract === 'string' && contract) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        contract,
      )
    )
      return null;
    params.set('contract_id', contract);
  }
  if (typeof query.q === 'string' && query.q)
    params.set('q', query.q.slice(0, 100));
  const page = Math.max(
    1,
    Math.min(10_000, Math.floor(Number(query.page)) || 1),
  );
  if (page > 1) params.set('payment_page', String(page));
  return '/dashboard/finance?' + params;
}
