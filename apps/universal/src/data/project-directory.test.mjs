import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeProjectDirectory,
  decodeProjectSummary,
  filterProjects,
} from './project-directory.ts';

const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const scope = { userId: id(1), organizationId: id(2) };
const p1 = {
  id: id(10),
  name: 'Sharma Residence',
  code: 'PRJ-001',
  status: 'ongoing',
  projectType: 'turnkey',
  address: 'Jubilee Hills, Hyderabad',
  createdAt: '2026-12-01T00:00:00Z',
  client: 'Sharma Family',
  industry: 'construction',
  progress: 65,
  customerId: id(20),
};
const p2 = {
  id: id(11),
  name: 'Reddy Studio',
  code: 'PRJ-002',
  status: 'completed',
  projectType: 'interior',
  address: 'Gachibowli',
  createdAt: '2026-11-10T00:00:00Z',
  client: 'Reddy Co',
  industry: 'interior',
  progress: null,
  customerId: null,
};
const envelope = (projects = [p1, p2]) => ({
  mobileScope: scope.userId + ':' + scope.organizationId,
  version: 'b'.repeat(64),
  options: { module: 'projects', props: { projects, customers: [] } },
});

test('decodes valid project directory without retaining extraneous fields', () => {
  const decoded = decodeProjectDirectory(
    envelope([{ ...p1, secret: 'ignore' }]),
    scope,
  );
  assert.deepEqual(decoded.rows, [p1]);
  assert.equal(decoded.version, 'b'.repeat(64));
});

test('rejects wrong scope, wrong module, invalid digest, duplicates, and bad bounds', () => {
  assert.throws(() =>
    decodeProjectDirectory(envelope(), { ...scope, userId: id(9) }),
  );
  const wrong = envelope();
  wrong.options.module = 'leads';
  assert.throws(() => decodeProjectDirectory(wrong, scope));
  assert.throws(() =>
    decodeProjectDirectory({ ...envelope(), version: 'short' }, scope),
  );
  assert.throws(() => decodeProjectDirectory(envelope([p1, p1]), scope));
  for (const bad of [
    { id: 'bad' },
    { name: '  ' },
    { progress: 101 },
    { progress: -1 },
    { customerId: 'bad' },
    { status: 1 },
  ]) {
    assert.throws(() => decodeProjectSummary({ ...p1, ...bad }));
  }
});

test('filters projects locally by combined query tokens and status', () => {
  const { rows } = decodeProjectDirectory(envelope(), scope);
  assert.deepEqual(filterProjects(rows, 'sharma hyderabad'), [p1]);
  assert.deepEqual(filterProjects(rows, 'PRJ-002'), [p2]);
  assert.deepEqual(filterProjects(rows, '', 'completed'), [p2]);
  assert.deepEqual(filterProjects(rows, 'sharma', 'completed'), []);
});
