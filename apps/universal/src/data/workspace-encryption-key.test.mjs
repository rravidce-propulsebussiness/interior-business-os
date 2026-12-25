import test from 'node:test';
import assert from 'node:assert/strict';
import { withWorkspaceEncryptionKey } from './workspace-encryption-key.ts';

const key = 'a'.repeat(64);
function fixture({ stored = null, files = false, failSave = false } = {}) {
  const calls = [];
  return {
    calls,
    options: {
      readKey: async () => (calls.push('read'), stored),
      hasLocalFiles: () => (calls.push('files'), files),
      generateKey: async () => (calls.push('generate'), key),
      saveKey: async (value) => {
        calls.push('save');
        assert.equal(value, key);
        if (failSave) throw new Error('Storage unavailable');
      },
      open: async (value) => {
        calls.push('open');
        assert.equal(value, key);
        return 'workspace';
      },
    },
  };
}

test('missing key and any existing database or journal fails before opening', async () => {
  const { calls, options } = fixture({ files: true });
  await assert.rejects(withWorkspaceEncryptionKey(options), /key is missing/);
  assert.deepEqual(calls, ['read', 'files']);
});

test('first initialization saves the valid key before any database access', async () => {
  const { calls, options } = fixture();
  assert.equal(await withWorkspaceEncryptionKey(options), 'workspace');
  assert.deepEqual(calls, ['read', 'files', 'generate', 'save', 'open']);
});

test('existing key is reused, never rotated during an open', async () => {
  const { calls, options } = fixture({ stored: key, files: true });
  await withWorkspaceEncryptionKey(options);
  assert.deepEqual(calls, ['read', 'open']);
});

test('key storage failure cannot create an unkeyed database', async () => {
  const { calls, options } = fixture({ failSave: true });
  await assert.rejects(withWorkspaceEncryptionKey(options), /Storage unavailable/);
  assert.deepEqual(calls, ['read', 'files', 'generate', 'save']);
});

test('invalid keys and unreadable metadata fail closed before database access', async () => {
  const { calls, options } = fixture({ stored: 'invalid' });
  await assert.rejects(withWorkspaceEncryptionKey(options), /Invalid workspace/);
  assert.deepEqual(calls, ['read']);
  const unreadable = fixture();
  unreadable.options.hasLocalFiles = () => {
    throw new Error('Cannot inspect database path');
  };
  await assert.rejects(withWorkspaceEncryptionKey(unreadable.options), /Cannot inspect/);
  assert.deepEqual(unreadable.calls, ['read']);
});
