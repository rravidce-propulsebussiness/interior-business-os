import assert from 'node:assert/strict';
import test from 'node:test';
import { textPreview } from './text-preview.ts';

test('CSV preview bounds rendering without splitting a rupee sign', async () => {
  const prefix = 'a'.repeat(32767);
  const bytes = new TextEncoder().encode(prefix + '₹500');
  const file = { mimeType: 'text/csv', byteLength: bytes.length };
  const result = await textPreview(
    file,
    async () => bytes,
    () => {},
  );
  assert.deepEqual(result, { text: prefix, truncated: true });
});

test('preview requires a current scope after the vault read', async () => {
  let open = true;
  const check = () => assert.ok(open);
  const read = async () => {
    open = false;
    return new Uint8Array(1);
  };
  const file = { mimeType: 'text/plain', byteLength: 1 };
  await assert.rejects(
    textPreview({ ...file, mimeType: 'text/html' }, read, check),
  );
  assert.ok(open);
  await assert.rejects(textPreview(file, read, check));
  assert.equal(open, false);
});
