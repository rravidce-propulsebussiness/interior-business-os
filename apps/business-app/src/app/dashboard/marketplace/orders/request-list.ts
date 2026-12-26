import type { MarketplaceOrder } from '@business-os/database/marketplace';

export type BuyerRequest = Omit<MarketplaceOrder, 'buyerName' | 'createdAt'> & {
  createdAt?: string;
};
export type RequestFilters = {
  q?: string;
  status?: string;
  page?: string;
  order?: string;
};
export const requestStatuses = ['requested', 'accepted', 'rejected'] as const;
export function buyerRequests(orders: BuyerRequest[], params: RequestFilters) {
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, 80) : '';
  const needle = q.toLowerCase();
  const status = requestStatuses.find((s) => s === params.status) ?? '';
  const matches = orders.filter(
    (row) =>
      (!status || row.status === status) &&
      (!needle ||
        [row.productName, row.sellerName, row.id].some((value) =>
          value.toLowerCase().includes(needle),
        )),
  );
  const last = Math.max(1, Math.ceil(matches.length / 25));
  const page = Math.min(
    last,
    Math.max(1, Number.parseInt(params.page ?? '', 10) || 1),
  );
  const selected = params.order
    ? matches.find((row) => row.id === params.order)
    : undefined;
  function href(target: number, id?: string) {
    const query = new URLSearchParams();
    if (q) query.set('q', q);
    if (status) query.set('status', status);
    if (target > 1) query.set('page', String(target));
    if (id) query.set('order', id);
    return (
      '/dashboard/marketplace/orders' +
      (query.size ? '?' + query.toString() : '')
    );
  }
  return {
    q,
    status,
    page,
    last,
    selected,
    href,
    total: matches.length,
    rows: matches.slice((page - 1) * 25, page * 25),
  };
}
