import type { OperationField } from '@business-os/core/operations-command';
import type { DocumentSpec } from '../platform/device-types.ts';
import type { WorkspaceData } from './workspace-types.ts';
import { money, paise } from './finance-draft.ts';

export const salaryFields: OperationField[] = [
  { key: 'employeeName', label: 'Employee name', required: true },
  { key: 'salaryMonth', label: 'Salary month (YYYY-MM)', required: true },
  { key: 'gross', label: 'Gross pay (INR)', type: 'decimal', required: true },
  {
    key: 'deductions',
    label: 'Deductions (INR)',
    type: 'decimal',
    required: true,
  },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

export function salaryDraftId(id: string) {
  return /^salary-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    id,
  );
}

export function reviewSalary(data: WorkspaceData) {
  const issues: Record<string, string> = {};
  const text = (value: unknown) =>
    typeof value === 'string' ? value.trim() : '';
  const name = text(data.employeeName);
  const month = text(data.salaryMonth);
  const gross = paise(text(data.gross));
  const deductions = paise(text(data.deductions));
  const limit = 99999999999900;
  if (name.length < 2 || name.length > 160)
    issues.employeeName = 'Enter an employee name of 2 to 160 characters.';
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))
    issues.salaryMonth = 'Use YYYY-MM for the salary month.';
  if (gross === null || gross <= 0 || gross > limit)
    issues.gross = 'Enter positive gross pay with up to two decimal places.';
  if (deductions === null || deductions > limit)
    issues.deductions = 'Enter deductions with up to two decimals or zero.';
  else if (gross !== null && deductions > gross)
    issues.deductions = 'Deductions cannot exceed gross pay.';
  if (
    data.notes != null &&
    (typeof data.notes !== 'string' || data.notes.length > 800)
  )
    issues.notes = 'Use up to 800 characters.';
  if (Object.keys(issues).length || gross === null || deductions === null)
    return { issues, document: null, total: null };
  const total = money(gross - deductions);
  const document: DocumentSpec = {
    title: 'Salary draft',
    subtitle: 'For review only · No payment recorded',
    sections: [
      {
        heading: month,
        columns: ['Item', 'Value'],
        rows: [
          ['Employee', name],
          ['Gross pay', money(gross)],
          ['Deductions', money(deductions)],
          ['Net pay', total],
        ],
      },
    ],
    footer: 'Local draft only. This is not a payslip or proof of payment.',
  };
  return { issues, document, total };
}
