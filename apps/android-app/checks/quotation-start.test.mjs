import { test } from 'node:test';
import assert from 'node:assert/strict';
import { studioTarget, studioSelection } from '../runtime/quotation-start.mjs';
const origin = 'https://local.test';
const start = origin + '/dashboard/quotations/new';
const studio = origin + '/dashboard/device-quotation';
const id = '00000000-0000-4000-8000-000000000001';
const query = '?package=' + id + '&industry=construction';
const options = {
  industries: [{ key: 'construction' }],
  pricing: { packages: [{ id, status: 'active' }] },
};
test('bare and package links use only the local studio and current active pricing', () => {
  assert.equal(studioTarget(new URL(start), origin), studio);
  const target = studioTarget(new URL(start + query), origin);
  assert.equal(target, studio + query);
  assert.deepEqual(studioSelection(new URL(target), options), {
    initialPackageId: id,
    initialPackageIndustry: 'construction',
  });
  assert.deepEqual(
    studioSelection(new URL(target + '#phone-existing'), options),
    {},
  );
});
test('reject unsupported handoffs and stale or disabled package selections', () => {
  for (const path of [
    start + query + '&package=' + id,
    start + '?package=' + id,
    start + query + '&lead=x',
    start + query + '#fragment',
    start + query.replace('construction', 'interior'),
    start + query.replace(id, 'bad'),
    start.replace('local', 'external') + query,
  ]) {
    assert.equal(studioTarget(new URL(path), origin), null);
  }
  for (const choice of [
    {},
    { ...options, industries: [] },
    { ...options, pricing: { packages: [{ id, status: 'inactive' }] } },
  ]) {
    assert.equal(studioSelection(new URL(studio + query), choice), null);
  }
});

test('lead links preselect only an authorized saved choice and preserve unfinished work', () => {
  const target = studioTarget(new URL(start + '?lead=' + id), origin);
  assert.equal(target, studio + '?lead=' + id);
  const url = new URL(target);
  const data = { leads: [{ id }] };
  assert.deepEqual(studioSelection(url, data), { initialLeadId: id });
  assert.deepEqual(
    studioSelection(url, { ...data, contactDraft: { leadId: id } }),
    { initialLeadId: id },
  );
  assert.equal(studioSelection(url, { leads: [] }), null);
  for (const leadId of ['', 'another'])
    assert.equal(
      studioSelection(url, { ...data, contactDraft: { leadId } }),
      null,
    );
  for (const search of [
    '?lead=bad',
    '?lead=' + id + '&lead=' + id,
    '?lead=' + id + '&customer=' + id,
    '?lead=' + id + '&mode=custom',
  ]) {
    assert.equal(studioTarget(new URL(start + search), origin), null);
    assert.equal(studioSelection(new URL(studio + search), data), null);
  }
});
