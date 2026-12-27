import { expect, it } from 'vitest';
import { attachmentResponse } from './mobile-file';

it('resumes a verified attachment and restarts if cloud contents changed', async () => {
  const get = (offset: string, tag: string) =>
    attachmentResponse(
      new Request('https://test.invalid', {
        headers: { Range: offset, 'If-Range': tag },
      }),
      new Blob(['abc']),
      true,
      { 'Cache-Control': 'private, no-store' },
    );
  const original = await get('bytes=1-', '"old"');
  expect(original.status).toBe(200);
  expect(await original.text()).toBe('abc');
  const tag = original.headers.get('etag')!;
  expect(tag).toBe(
    '"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"',
  );
  const partial = await get('bytes=1-', tag);
  expect(partial.status).toBe(206);
  for (const response of [original, partial]) {
    expect(response.headers.get('x-content-sha256')).toBe(tag.slice(1, -1));
    expect(response.headers.get('x-cloud-copy')).toBe('yes');
  }
  expect(partial.headers.get('content-length')).toBe('2');
  expect(partial.headers.get('content-range')).toBe('bytes 1-2/3');
  expect(partial.headers.get('cache-control')).toContain('no-store');
  expect(await partial.text()).toBe('bc');
  for (const range of ['bytes=3-', 'bytes=1-2,4-', 'bytes=-1', 'invalid'])
    expect((await get(range, tag)).status).toBe(416);
});
