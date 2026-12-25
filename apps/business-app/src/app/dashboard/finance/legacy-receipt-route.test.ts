import { describe, expect, it } from 'vitest';
import { legacyReceiptListHref } from './legacy-receipt-route';

const contract = 'e87799ed-29eb-44d4-b15d-12dacb602e84';

describe('legacy receipt list navigation', () => {
  it('opens the canonical Payments tab only with Finance access', () => {
    expect(legacyReceiptListHref('payments', true, {})).toBe(
      '/dashboard/finance?tab=payments',
    );
    expect(legacyReceiptListHref('payments', false, {})).toBeNull();
    for (const entity of [
      'contracts',
      'invoices',
      'receipts',
      'payment_methods',
    ])
      expect(legacyReceiptListHref(entity, true, {})).toBeNull();
  });

  it('preserves contract, literal search and receipt pagination', () => {
    const href = legacyReceiptListHref('payments', true, {
      contract_id: contract,
      q: 'A&B / receipt #2',
      page: '3',
    });
    const target = new URL(href!, 'https://example.invalid');
    expect(target.pathname).toBe('/dashboard/finance');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      tab: 'payments',
      contract_id: contract,
      q: 'A&B / receipt #2',
      payment_page: '3',
    });
    expect(target.hash).toBe('');
  });

  it('retains the generic register for filters unsupported by the shared view', () => {
    for (const field of [
      'status',
      'customer_id',
      'project_id',
      'lookup',
      'tab',
    ])
      expect(
        legacyReceiptListHref('payments', true, { [field]: 'selected' }),
      ).toBeNull();
    expect(
      legacyReceiptListHref('payments', true, {
        status: '',
        lookup: undefined,
      }),
    ).toBe('/dashboard/finance?tab=payments');
  });

  it('never forwards malformed or multivalued scope selectors', () => {
    for (const value of [
      'invalid',
      contract + '&tab=expenses',
      [contract],
      null,
    ])
      expect(
        legacyReceiptListHref('payments', true, { contract_id: value }),
      ).toBeNull();
    expect(
      legacyReceiptListHref('payments', true, { q: ['one', 'two'] }),
    ).toBeNull();
  });

  it('uses the same search and pagination bounds as the Payments panel', () => {
    const href = legacyReceiptListHref('payments', true, {
      q: 'x'.repeat(101),
      page: '20000',
    });
    const target = new URL(href!, 'https://example.invalid');
    expect(target.searchParams.get('q')).toBe('x'.repeat(100));
    expect(target.searchParams.get('payment_page')).toBe('10000');
    for (const page of ['', 'invalid', '0', '-3'])
      expect(legacyReceiptListHref('payments', true, { page })).toBe(
        '/dashboard/finance?tab=payments',
      );
    expect(legacyReceiptListHref('payments', true, { page: '2.8' })).toBe(
      '/dashboard/finance?tab=payments&payment_page=2',
    );
  });
});
