import assert from 'node:assert/strict';
import test from 'node:test';
import {
  contactIssues,
  contactNameField,
  normalizePhoneNumber,
} from './contact-review.ts';
import { registerPresentation } from './record-presentation.ts';
import { leadFollowUpDue } from './lead-follow-up.ts';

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

test('only a valid local follow-up date appears on the lead register', () => {
  const row = { name: 'Lead A', local_follow_up_date: ' 2028-02-29 ' };
  assert.equal(
    registerPresentation('leads', row).subtitle,
    'Follow-up 2028-02-29',
  );
  const invalid = { ...row, local_follow_up_date: '2027-02-29' };
  assert.equal(registerPresentation('leads', invalid).subtitle, '');
  assert.equal(registerPresentation('customers', row).subtitle, '');
});

test('completion applies only to the follow-up date that was completed', () => {
  const completed = {
    name: 'Lead A',
    local_follow_up_date: '2028-02-29',
    local_follow_up_completed_for: '2028-02-29',
  };
  assert.equal(
    registerPresentation('leads', completed).subtitle,
    'Completed follow-up 2028-02-29',
  );
  assert.equal(
    leadFollowUpDue('2028-02-29', '2028-03-02', '2028-02-29'),
    false,
  );
  assert.equal(leadFollowUpDue('2028-03-01', '2028-03-02', '2028-02-29'), true);
});
