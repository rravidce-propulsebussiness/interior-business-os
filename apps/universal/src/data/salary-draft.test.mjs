import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewSalary, salaryDraftId } from './salary-draft.ts';
import { registerPresentation } from './record-presentation.ts';

const draft = {
  employeeName: 'Sample staff',
  salaryMonth: '2026-12',
  gross: '35800.10',
  deductions: '700.11',
  notes: 'Internal only',
};

test('net pay stays exact and internal payroll notes stay private', () => {
  const { document, total } = reviewSalary(draft);
  assert.equal(total, 'INR 35,099.99');
  assert.ok(!JSON.stringify(document).includes('Internal only'));
  const row = registerPresentation('salaries', draft);
  assert.equal(row.title, draft.employeeName);
  assert.equal(row.subtitle, draft.salaryMonth);
  const zero = reviewSalary({ ...draft, deductions: draft.gross });
  assert.equal(zero.total, 'INR 0.00');
});

test('invalid salary inputs and ordinary ledger IDs are rejected', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(salaryDraftId(id), false);
  assert.equal(salaryDraftId('salary-' + id), true);
  for (const patch of [
    { gross: '0' },
    { gross: '999999999999.01' },
    { gross: '1e5' },
    { deductions: '35800.11' },
    { deductions: '0.001' },
    { employeeName: ' ' },
    { salaryMonth: '2026-13' },
    { notes: 'x'.repeat(801) },
  ])
    assert.equal(reviewSalary({ ...draft, ...patch }).document, null);
});
