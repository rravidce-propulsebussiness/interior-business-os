import type { FinanceField } from './form';

export type ReceiptMethod = { id: string; name: string };

export function receiptFields(methods: ReceiptMethod[]): FinanceField[] {
  return [
    {
      key: 'payment_date',
      label: 'Date received',
      type: 'date',
      required: true,
    },
    {
      key: 'amount',
      label: 'Amount actually received (₹)',
      required: true,
    },
    {
      key: 'method_id',
      label: 'Received through',
      required: true,
      options: methods.map((method) => ({
        value: method.id,
        label: method.name,
      })),
    },
    {
      key: 'external_reference',
      label: 'Bank / UPI / cheque reference',
    },
    {
      key: 'notes',
      label: 'Payment notes',
      type: 'textarea',
    },
  ];
}
