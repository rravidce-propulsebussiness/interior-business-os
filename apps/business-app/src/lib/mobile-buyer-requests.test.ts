import { expect, it } from 'vitest';
import { buyerRequests } from '../app/dashboard/marketplace/orders/request-list';
const rows = Array.from({ length: 52 }, (_, index) => ({
  id: 'request-' + index,
  productName: 'Granite & tile',
  sellerName: index === 51 ? 'Stone Supplies' : 'Builder',
  currency: 'INR',
  unitPrice: 55,
  quantity: 2,
  total: 110,
  status: index === 51 ? ('accepted' as const) : ('requested' as const),
}));
it('keeps server order, request-time rates and filters across purchase detail and Back', () => {
  const page = buyerRequests(rows, {
    status: 'requested',
    q: '  GRANITE & TILE ',
    page: '2',
  });
  expect(page.total).toBe(51);
  expect(page.rows).toEqual(rows.slice(25, 50));
  expect(page.href(2, 'request-25')).toBe(
    '/dashboard/marketplace/orders?q=GRANITE+%26+TILE&status=requested&page=2&order=request-25',
  );
  const detail = buyerRequests(rows, {
    status: 'accepted',
    q: 'stone',
    order: 'request-51',
  });
  expect(detail.selected).toEqual(rows[51]);
  expect(detail.href(1)).toBe(
    '/dashboard/marketplace/orders?q=stone&status=accepted',
  );
  expect(buyerRequests(rows, { page: '4' }).rows).toHaveLength(2);
});
it('does not open missing or filtered requests', () => {
  expect(buyerRequests(rows, { order: 'removed' }).selected).toBeUndefined();
  expect(
    buyerRequests(rows, { order: 'request-51', status: 'requested' }).selected,
  ).toBeUndefined();
  expect(buyerRequests([], { order: 'request-51' }).selected).toBeUndefined();
  expect(buyerRequests(rows, { q: 'request-51' }).rows).toEqual([rows[51]]);
});
