import assert from 'node:assert/strict';
import test from 'node:test';
import { materialApprovalIssues } from './material-approval.ts';

const request = {
  link: { id: 'request-a', version: '3' },
  data: { project_id: 'project-a' },
  status: 'submitted',
};
const row = (id, quantity, approved_quantity = null, patch = {}) => ({
  id,
  module: 'material_issue_request_items',
  confirmation: 'server',
  data: {
    request_id: request.link.id,
    project_id: request.data.project_id,
    quantity,
    approved_quantity,
    ...patch,
  },
});
const original = [
  row('line-a', '9999999999999999999.999999', '0.000001'),
  row('line-b', '3.000001'),
];
const payload = (items) => ({ ...request.link, items });
const item = (id, approved_quantity) => ({ id, approved_quantity });
const fixture = (rows = original) => ({
  mode: 'fixture',
  async list(module, options) {
    assert.equal(module, 'material_issue_request_items');
    assert.deepEqual(options, { search: request.link.id, limit: 101 });
    return rows;
  },
});
const review = (items, store = fixture(), source = request) =>
  materialApprovalIssues(store, source, payload(items), () => true);

test('reviews every exact item and preserves decimal precision', async () => {
  assert.deepEqual(
    await review([
      item('line-a', '9999999999999999999.999999'),
      item('line-b', '0'),
    ]),
    {},
  );
  assert.match(
    (await review([item('line-a', '0.000001')])).items,
    /every item/,
  );
  assert.match(
    (
      await review([
        item('line-a', '10000000000000000000'),
        item('line-b', '0'),
      ])
    )['items.0.approved_quantity'],
    /exceed/,
  );
});

test('cross-request, duplicate and decreasing approvals are not accepted', async () => {
  const foreign = row('foreign', '5', null, { request_id: 'request-b' });
  assert.match(
    (
      await review(
        [item('line-a', '1'), item('foreign', '1')],
        fixture([...original, foreign]),
      )
    )['items.1.id'],
    /selected request/,
  );
  assert.match(
    (await review([item('line-a', '1'), item('line-a', '2')]))['items.1.id'],
    /selected request/,
  );
  assert.match(
    (await review([item('line-a', '0'), item('line-b', '1')]))[
      'items.0.approved_quantity'
    ],
    /already approved/,
  );
});

test('individual zero is valid, but an entirely zero approval is not', async () => {
  const store = fixture([row('line-a', '4'), row('line-b', '3')]);
  assert.match(
    (await review([item('line-a', '0'), item('line-b', '0.000000')], store))
      .items,
    /positive quantity/,
  );
  assert.deepEqual(
    await review([item('line-a', '0'), item('line-b', '0.000001')], store),
    {},
  );
});

test('incomplete or retired authority fails closed', async () => {
  const items = [item('line-a', '1'), item('line-b', '0')];
  for (const store of [
    fixture([]),
    fixture([row('line-a', '3', null, { project_id: 'wrong' })]),
    fixture([row('line-a', '3', 'invalid')]),
    fixture(Array.from({ length: 101 }, (_, i) => row('line-' + i, '1'))),
    { ...fixture(), mode: 'verified' },
  ])
    assert.match((await review(items, store)).items, /complete, authorized/);
  assert.match(
    (await review(items, fixture(), { ...request, status: 'cancelled' })).id,
    /not available/,
  );
  let active = true;
  const retired = await materialApprovalIssues(
    {
      mode: 'fixture',
      async list() {
        active = false;
        return original;
      },
    },
    request,
    payload(items),
    () => active,
  );
  assert.match(retired.items, /complete, authorized/);
});
