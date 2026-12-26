import test from 'node:test';
import assert from 'node:assert/strict';
import { withWorkspaceEncryptionKey } from './workspace-encryption-key.ts';

const key = 'a'.repeat(64);
function fixture({ stored = null, files = false, failSave = false } = {}) {
  const calls = [];
  return {
    calls,
    options: {
      assertCurrent: () => {},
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
  await assert.rejects(
    withWorkspaceEncryptionKey(options),
    /Storage unavailable/,
  );
  assert.deepEqual(calls, ['read', 'files', 'generate', 'save']);
});

test('invalid keys and unreadable metadata fail closed before database access', async () => {
  const { calls, options } = fixture({ stored: 'invalid' });
  await assert.rejects(
    withWorkspaceEncryptionKey(options),
    /Invalid workspace/,
  );
  assert.deepEqual(calls, ['read']);
  const unreadable = fixture();
  unreadable.options.hasLocalFiles = () => {
    throw new Error('Cannot inspect database path');
  };
  await assert.rejects(
    withWorkspaceEncryptionKey(unreadable.options),
    /Cannot inspect/,
  );
  assert.deepEqual(unreadable.calls, ['read']);
});

test('retired authority cannot access native keys', async () => {
  const { calls, options } = fixture({ stored: key, files: true });
  options.assertCurrent = () => {
    throw new Error('Workspace retired');
  };
  await assert.rejects(
    withWorkspaceEncryptionKey(options),
    /Workspace retired/,
  );
  assert.deepEqual(calls, []);
});

for (const boundary of ['readKey', 'generateKey', 'saveKey']) {
  test(
    'retirement during ' + boundary + ' prevents database opening',
    async () => {
      const { calls, options } = fixture();
      let active = true;
      options.assertCurrent = () => {
        if (!active) throw new Error('Workspace retired');
      };
      const operation = options[boundary];
      options[boundary] = async (...args) => {
        const result = await operation(...args);
        active = false;
        return result;
      };
      await assert.rejects(
        withWorkspaceEncryptionKey(options),
        /Workspace retired/,
      );
      assert.equal(calls.includes('open'), false);
      if (boundary !== 'saveKey') assert.equal(calls.includes('save'), false);
      if (boundary === 'readKey') assert.deepEqual(calls, ['read']);
    },
  );
}

test('failed initial database open retries the same stored key', async () => {
  const { calls, options } = fixture();
  let stored = null;
  options.readKey = async () => stored;
  options.saveKey = async (value) => {
    calls.push('save');
    stored = value;
  };
  options.open = async () => {
    throw new Error('Native database unavailable');
  };
  await assert.rejects(
    withWorkspaceEncryptionKey(options),
    /Native database unavailable/,
  );
  options.open = async (value) => value;
  options.hasLocalFiles = () => true;
  assert.equal(await withWorkspaceEncryptionKey(options), key);
  assert.equal(calls.filter((entry) => entry === 'generate').length, 1);
  assert.equal(calls.filter((entry) => entry === 'save').length, 1);
});
