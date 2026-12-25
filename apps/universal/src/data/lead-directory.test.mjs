import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeLeadDirectory,
  decodeLeadSummary,
  filterLeads,
} from './lead-directory.ts';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const row = {
  id: id(3),
  version: 1,
  name: 'Sample customer',
  number: 'DEMO-001',
  phone: '',
  location: 'Hyderabad',
  category: 'construction',
  requirement: 'Villa',
  stageName: 'New',
  lifecycle: 'open',
  priority: 'normal',
  assignedName: '',
};
const second = {
  ...row,
  id: id(4),
  name: 'Another sample',
  number: 'DEMO-002',
  category: null,
  lifecycle: 'won',
  location: 'Secunderabad',
};
const envelope = (rows = [row, second]) => ({
  mobileScope: scope.userId + ':' + scope.organizationId,
  version: 'a'.repeat(64),
  options: {
    module: 'leads',
    shell: { accountEmail: 'fixture@example.invalid' },
    props: { directoryComplete: true, count: rows.length, rows },
  },
});

test('decodes complete authorized lead projection without storing extraneous account fields', () => {
  const decoded = decodeLeadDirectory(
    envelope([{ ...row, notes: 'private', extra: true }]),
    scope,
  );
  assert.deepEqual(decoded.rows, [row]);
  assert.equal(decoded.version, 'a'.repeat(64));
});

test('rejects wrong tenant, wrong module, missing directory and malformed digest', () => {
  assert.throws(() =>
    decodeLeadDirectory(envelope(), { ...scope, organizationId: id(9) }),
  );
  const wrong = envelope();
  wrong.options.module = 'projects';
  assert.throws(() => decodeLeadDirectory(wrong, scope));
  const partial = envelope();
  partial.options.props.directoryComplete = false;
  assert.throws(() => decodeLeadDirectory(partial, scope));
  assert.throws(() =>
    decodeLeadDirectory({ ...envelope(), version: 'bad' }, scope),
  );
  assert.throws(() =>
    decodeLeadDirectory(
      { mobileScope: envelope().mobileScope, version: 'a'.repeat(64) },
      scope,
    ),
  );
});

test('rejects incomplete, duplicate, or invalid records without coercion', () => {
  const partial = envelope();
  partial.options.props.count = 3;
  assert.throws(() => decodeLeadDirectory(partial, scope));
  assert.throws(() => decodeLeadDirectory(envelope([row, row]), scope));
  for (const bad of [
    { id: 'bad' },
    { name: '' },
    { version: '1' },
    { category: 'unknown' },
    { stageName: null },
  ]) {
    assert.throws(() => decodeLeadSummary({ ...row, ...bad }));
  }
});

test('local search supports combined terms and lifecycle without category inference', () => {
  const { rows } = decodeLeadDirectory(envelope(), scope);
  assert.deepEqual(filterLeads(rows, '  SAMPLE villa '), rows);
  assert.deepEqual(filterLeads(rows, 'hyderabad construction'), [row]);
  assert.deepEqual(filterLeads(rows, 'sample', 'won'), [second]);
  assert.deepEqual(filterLeads(rows, 'construction', 'won'), []);
  assert.equal(rows[1].category, null);
});

test('empty complete directory is valid, unlike an absent response', () => {
  assert.deepEqual(decodeLeadDirectory(envelope([]), scope).rows, []);
  assert.throws(() => decodeLeadDirectory(null, scope));
});
