import type { OperationField } from '@business-os/core/operations-command';
import type { DocumentSpec } from '../platform/device-types.ts';
import { calendarDate } from './calendar-date.ts';
import type { WorkspaceData } from './workspace-types.ts';

export function financeKind(module: string) {
  if (module === 'expenses') return 'Expense';
  if (module === 'payments') return 'Payment';
  if (module === 'finance') return 'Invoice';
  return null;
}

export function financeFields(module: string): OperationField[] {
  const kind = financeKind(module);
  if (!kind) return [];
  const fields: OperationField[] = [
    { key: 'document_number', label: 'Draft reference', required: true },
    { key: 'partyName', label: 'Party name', required: true },
    { key: 'date', label: 'Date', type: 'date', required: true },
    { key: 'description', label: 'Description', required: true },
  ];
  if (kind === 'Payment')
    fields.push(
      {
        key: 'direction',
        label: 'Direction',
        options: ['Incoming', 'Outgoing'],
        required: true,
      },
      {
        key: 'payment_method',
        label: 'Method',
        options: ['Cash', 'UPI', 'Bank', 'Card', 'Cheque', 'Other'],
        required: true,
      },
    );
  fields.push({
    key: 'amount',
    label: kind === 'Payment' ? 'Amount (INR)' : 'Before tax (INR)',
    type: 'decimal',
    required: true,
  });
  if (kind !== 'Payment')
    fields.push({
      key: 'tax',
      label: 'Tax amount (INR, enter 0 if none)',
      type: 'decimal',
      required: true,
    });
  return fields;
}

export function paise(value: string) {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function money(value: number) {
  const absolute = Math.abs(value);
  const fraction = absolute % 100;
  const whole = ((absolute - fraction) / 100).toLocaleString('en-IN');
  const sign = value < 0 ? '-' : '';
  return `INR ${sign}${whole}.${String(fraction).padStart(2, '0')}`;
}

export function reviewFinance(module: string, data: WorkspaceData) {
  const kind = financeKind(module);
  if (!kind) return null;
  const issues: Record<string, string> = {};
  const rows: string[][] = [];
  let total = 0;
  for (const field of financeFields(module)) {
    const raw = data[field.key];
    let value = typeof raw === 'string' ? raw.trim() : '';
    if (!value || value.length > 500)
      issues[field.key] = 'Enter between 1 and 500 characters.';
    else if (field.options && !field.options.includes(value))
      issues[field.key] = 'Choose a listed option.';
    else if (field.type === 'date' && !calendarDate(value))
      issues[field.key] = 'Enter a valid date in YYYY-MM-DD format.';
    else if (field.type === 'decimal') {
      const amount = paise(value);
      if (amount === null || (field.key === 'amount' && amount === 0))
        issues[field.key] =
          field.key === 'amount'
            ? 'Enter a positive amount with up to two decimal places.'
            : 'Enter zero or a positive tax amount with up to two decimals.';
      else {
        total += amount;
        value = money(amount);
      }
    }
    rows.push([field.label, value]);
  }
  const valid = !Object.keys(issues).length;
  const document: DocumentSpec | null = valid
    ? {
        title: kind + ' draft',
        subtitle: 'For review only · No transaction recorded',
        sections: [
          {
            heading: 'Draft details',
            columns: ['Field', 'Value'],
            rows: [...rows, ['Total', money(total)]],
          },
        ],
        footer: 'Not a tax invoice, receipt or proof of payment.',
      }
    : null;
  return {
    issues,
    document,
    total: valid ? money(total) : null,
    paise: valid ? total : null,
  };
}
