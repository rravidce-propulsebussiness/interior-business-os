import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeEmployeeDirectory,
  decodeEmployeeSummary,
  filterEmployees,
} from './employee-directory.ts';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const e1 = {
  id: id(10),
  code: 'EMP-001',
  name: 'Aarav Kumar',
  role: 'Site Engineer',
  department: 'Execution',
  workLocation: 'Hyderabad',
  status: 'active',
  salary: '45000',
  emergencyPhone: 'PRIVATE',
  documents: [{ id: 'DOC' }],
};
const env = (employees, canViewSalary) => ({
  mobileScope: scope.userId + ':' + scope.organizationId,
  version: 'e'.repeat(64),
  options: { module: 'employees', props: { employees, canViewSalary } },
});

test('strips salary without payment.view and never retains private emergency contacts or documents', () => {
  const hidden = decodeEmployeeDirectory(env([e1], false), scope);
  assert.equal(hidden.rows[0].salary, null);
  assert.equal('emergencyPhone' in hidden.rows[0], false);
  assert.equal('documents' in hidden.rows[0], false);

  const visible = decodeEmployeeDirectory(env([e1], true), scope);
  assert.equal(visible.rows[0].salary, '45000');
});

test('rejects wrong scope, duplicates, and malformed employee rows', () => {
  assert.throws(() =>
    decodeEmployeeDirectory(env([e1], false), { ...scope, userId: id(9) }),
  );
  assert.throws(() => decodeEmployeeDirectory(env([e1, e1], false), scope));
  assert.throws(() => decodeEmployeeSummary({ ...e1, name: '' }, false));
  assert.throws(() => decodeEmployeeSummary({ ...e1, salary: {} }, true));
});

test('filters employees locally by query and status', () => {
  const { rows } = decodeEmployeeDirectory(env([e1], false), scope);
  assert.deepEqual(filterEmployees(rows, 'aarav engineer'), rows);
  assert.deepEqual(filterEmployees(rows, 'hyderabad', 'inactive'), []);
});
