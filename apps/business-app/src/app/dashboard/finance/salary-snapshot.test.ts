import { expect, it } from 'vitest';
import { salarySnapshot } from './salary-snapshot';
import type { SalaryRow } from './salary-service';
const row: SalaryRow = {
  id: 'test',
  employeeName: 'Synthetic',
  salaryMonth: '2026-12-01',
  gross: 500,
  deductions: 20,
  net: 480,
  status: 'paid',
  paymentMethod: 'cash',
  paymentReference: 'private',
  paidAt: 'private',
  notes: 'private',
};
it('sends only displayed salary fields', () => {
  expect(salarySnapshot([row], '2026-12')).toEqual({
    selected: '2026-12',
    rows: [
      {
        id: 'test',
        employeeName: 'Synthetic',
        gross: 500,
        deductions: 20,
        net: 480,
        status: 'paid',
        paymentMethod: 'cash',
      },
    ],
  });
  expect(
    salarySnapshot([{ ...row, status: 'pending' }], '2026-12').rows[0]
      ?.paymentMethod,
  ).toBeNull();
});
it('rejects wrong months, duplicates and invalid totals', () => {
  expect(() => salarySnapshot([row], '2026-11')).toThrow();
  expect(() => salarySnapshot([], '2026-13')).toThrow();
  expect(() => salarySnapshot([row, row], '2026-12')).toThrow();
  expect(() => salarySnapshot([{ ...row, net: NaN }], '2026-12')).toThrow();
});
