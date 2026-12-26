import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeQuotationDirectory,
  decodeQuotationRecord,
  filterQuotations,
} from './quotation-directory.ts';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const q1 = {
  id: id(30),
  quotationNumber: 'Q-2026-000010',
  createdAt: '2026-12-01T00:00:00Z',
  customerId: id(40),
  hasIssued: true,
  issuedShared: true,
  latest: {
    row: {
      id: id(50),
      status: 'issued',
      customer_name: 'Sharma Family',
      project_name: 'Villa',
      amount: '1250000',
      currency: 'INR',
      revision_number: 2,
    },
    revision: {
      id: id(50),
      quotation_id: id(30),
      version: 2,
      project_id: id(60),
      created_at: '2026-12-01T00:00:00Z',
    },
    customerId: id(40),
    industry: 'construction',
    createdAt: '2026-12-01T00:00:00Z',
    preview: '/preview',
    editor: '/edit',
    shared: true,
  },
  issued: null,
};
const q2 = {
  id: id(31),
  quotationNumber: 'Q-2026-000011',
  createdAt: '2026-12-02T00:00:00Z',
  customerId: id(41),
  hasIssued: false,
  issuedShared: false,
  latest: {
    row: {
      id: id(51),
      status: 'draft',
      customer_name: 'Reddy Studio',
      amount: null,
      currency: 'INR',
    },
    revision: {
      id: id(51),
      quotation_id: id(31),
      version: 1,
      project_id: id(61),
      created_at: '2026-12-02T00:00:00Z',
    },
    customerId: id(41),
    industry: 'interior',
    createdAt: '2026-12-02T00:00:00Z',
    preview: '/preview',
    editor: '/edit',
    shared: false,
  },
  issued: null,
};
const envelope = (records = [q1, q2]) => ({
  mobileScope: scope.userId + ':' + scope.organizationId,
  version: 'c'.repeat(64),
  options: {
    module: 'quotations',
    props: {
      organizationId: scope.organizationId,
      directoryComplete: true,
      records,
    },
  },
});

test('decodes complete quotation directory without retaining private preview or editor paths', () => {
  const { rows } = decodeQuotationDirectory(envelope(), scope);
  assert.equal(rows.length, 2);
  assert.equal('preview' in rows[0], false);
  assert.equal('editor' in rows[0], false);
  assert.equal(rows[0].amount, '1250000');
  assert.equal(rows[1].amount, null);
});

test('rejects cross-tenant, incomplete, duplicate, or invalid quotation records', () => {
  const wrongOrg = envelope();
  wrongOrg.options.props.organizationId = id(99);
  assert.throws(() => decodeQuotationDirectory(wrongOrg, scope));
  const partial = envelope();
  partial.options.props.directoryComplete = false;
  assert.throws(() => decodeQuotationDirectory(partial, scope));
  assert.throws(() => decodeQuotationDirectory(envelope([q1, q1]), scope));
  assert.throws(() => decodeQuotationRecord({ ...q1, quotationNumber: '' }));
  assert.throws(() =>
    decodeQuotationRecord({
      ...q1,
      latest: { ...q1.latest, row: { status: 'draft', amount: 123 } },
    }),
  );
});

test('filters quotations locally by query, shared, issued, and status', () => {
  const { rows } = decodeQuotationDirectory(envelope(), scope);
  assert.deepEqual(
    filterQuotations(rows, 'sharma villa').map((r) => r.id),
    [q1.id],
  );
  assert.deepEqual(
    filterQuotations(rows, '', 'shared').map((r) => r.id),
    [q1.id],
  );
  assert.deepEqual(
    filterQuotations(rows, '', 'issued').map((r) => r.id),
    [q1.id],
  );
  assert.deepEqual(
    filterQuotations(rows, '', 'draft').map((r) => r.id),
    [q2.id],
  );
});
