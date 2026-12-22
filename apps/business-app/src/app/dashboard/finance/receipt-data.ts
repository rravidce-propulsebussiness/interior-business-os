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
  return { contracts, payments };
}
