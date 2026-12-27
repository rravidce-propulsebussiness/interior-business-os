import assert from 'node:assert/strict';
import test from 'node:test';
import {
  conversationMatches,
  messageDirection,
  messageText,
} from './whatsapp-presentation.ts';

const row = {
  name: 'Test Customer',
  wa_id: '910000012345',
  last_message: 'కోటేషన్ [[WA_MEDIA:private-123:document]]',
  unread: false,
};

test('search matches visible names, formatted numbers and message text', () => {
  for (const query of ['CUSTOMER', '+91 (00000) 12345', 'కోటేషన్', 'document'])
    assert.equal(conversationMatches(row, query, false), true);
  for (const query of ['private-123', 'another', '---'])
    assert.equal(conversationMatches(row, query, false), false);
});

test('unread filter applies together with search', () => {
  assert.equal(conversationMatches(row, '', true), false);
  const unread = { ...row, unread: true };
  assert.equal(conversationMatches(unread, 'customer', true), true);
  assert.equal(conversationMatches(unread, 'another', true), false);
});

test('attachment tokens are hidden and direction does not claim delivery', () => {
  assert.equal(messageText(row.last_message), 'కోటేషన్ [document attachment]');
  assert.equal(messageText('[[WA_MEDIA:unknown token]]'), '[attachment]');
  assert.equal(messageDirection('outbound'), 'Outgoing');
  assert.equal(messageDirection('inbound'), 'Incoming');
});

test('truncated inbox media identifiers stay out of display and search', () => {
  const last = 'Photo [[WA_MEDIA:internal-ref';
  assert.equal(messageText(last), 'Photo [attachment]');
  assert.equal(
    conversationMatches({ ...row, last_message: last }, 'internal', false),
    false,
  );
});
