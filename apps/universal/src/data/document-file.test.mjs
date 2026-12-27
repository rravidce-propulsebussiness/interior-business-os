import assert from 'node:assert/strict';
import test from 'node:test';
import { documentFile } from './document-file.ts';

const scope = { userId: 'user', organizationId: 'org' };
const owner = { scope, mode: 'fixture' };
const file = {
  ...owner,
  id: '00000000-0000-4000-8000-000000000001',
  version: 1,
  name: 'note.pdf',
  mimeType: 'application/pdf',
  byteLength: 100,
};

test('only files owned by the current user, organization and mode open', () => {
  assert.equal(documentFile(file, file.id, owner), file);
  for (const patch of [
    { mode: 'verified' },
    { scope: { ...scope, userId: 'other' } },
    { scope: { ...scope, organizationId: 'other' } },
    { scope: null },
    { id: 'another' },
  ])
    assert.equal(documentFile({ ...file, ...patch }, file.id, owner), null);
});

test('unreadable metadata never reaches document controls', () => {
  for (const patch of [
    { version: 2 },
    { name: [] },
    { name: ' note.pdf' },
    { name: 'site/note.pdf' },
    { mimeType: null },
    { mimeType: 'text/html' },
    { byteLength: 0 },
    { byteLength: -1 },
    { byteLength: 1.5 },
    { byteLength: 10 * 1024 * 1024 + 1 },
    { byteLength: '0' },
  ])
    assert.equal(documentFile({ ...file, ...patch }, file.id, owner), null);
  assert.equal(documentFile({ ...file, id: 'note' }, 'note', owner), null);
});
