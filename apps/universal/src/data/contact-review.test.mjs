import assert from 'node:assert/strict';
import test from 'node:test';
import {
  contactIssues,
  contactNameField,
  normalizePhoneNumber,
} from './contact-review.ts';

test('optional contact details and multilingual names remain editable', () => {
  assert.deepEqual(contactIssues('leads', { name: 'రవి', phone: '' }), {});
  const data = { display_name: 'Site A', phone: '+91 (90000) 01234' };
  assert.deepEqual(contactIssues('customers', data), {});
  assert.equal(normalizePhoneNumber(data.phone), '+919000001234');
  assert.equal(data.phone, '+91 (90000) 01234');
});

test('contact warnings use the actual register keys', () => {
  const row = { name: ' ', phone: '123', email: 'missing@' };
  assert.deepEqual(Object.keys(contactIssues('leads', row)), ['name', 'phone']);
  assert.deepEqual(Object.keys(contactIssues('customers', row)), [
    'display_name',
    'phone',
    'email',
  ]);
  assert.deepEqual(contactIssues('projects', row), {});
});

test('verbatim contact inputs use the same keys as name validation', () => {
  assert.equal(contactNameField('leads'), 'name');
  assert.equal(contactNameField('customers'), 'display_name');
  assert.equal(contactNameField('projects'), null);
});
