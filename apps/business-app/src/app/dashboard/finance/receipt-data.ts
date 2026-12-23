import { financeServices } from './service';
import { collectRegister } from '../operations/collect-register';

export async function loadReceipts(user: string, org: string) {
  const s = await financeServices('payment.view');
  if (s.org !== org || s.context.userId !== user) return null;
  const contracts = s.allowed('contract.view')
    ? await collectRegister(
        (page) => s.finance.search('contracts', { q: '' }, page),
        new Set(['id', 'contract_number', 'customer_name']),
      )
    : [];
  const payments = await collectRegister(
    (page) => s.finance.search('payments', { q: '' }, page),
    new Set([
      'id',
      'contract_id',
      'payment_number',
      'payment_date',
      'amount',
      'status',
    ]),
  );
  const active = [];
  if (contracts.length && s.allowed('payment.record')) {
    const result = await s.finance
      .search('payment_methods', {}, 1)
      .catch(() => null);
    for (const row of result?.rows ?? []) {
      if (
        row.active === true &&
        typeof row.id === 'string' &&
        typeof row.name === 'string'
      )
        active.push({ id: row.id, name: row.name });
    }
  }
  return {
    contracts,
    payments,
    methods: active,
    draftContractIds: active.length ? contracts.map((c) => c.id) : [],
  };
}
