import { it, expect } from 'vitest';
import {
  billingFileRequest,
  billingDigest,
  phoneBillingResponse,
} from '../app/dashboard/billing/billing-file';
const context = { userId: 'alice', organizationId: 'company' };
const request = (scope: string, version: string) =>
  new Request('https://local.test', {
    headers: { 'X-Workspace-Scope': scope, 'X-Billing-Version': version },
  });
it('requires exact scope and revision for phone invoice downloads', () => {
  expect(
    billingFileRequest(new Request('https://local.test'), context, 3),
  ).toBe('website');
  expect(billingFileRequest(request('alice:company', '3'), context, 3)).toBe(
    'phone',
  );
  for (const [owner, version] of [
    ['alice:other', '3'],
    ['bob:company', '3'],
    ['alice:company', '2'],
    ['alice:company', '03'],
    ['', '3'],
  ] as const)
    expect(billingFileRequest(request(owner, version), context, 3)).toBe(
      'denied',
    );
});
it('hashes the exact binary response', () => {
  const original = new Uint8Array([0, 1, 255]);
  expect(billingDigest(original)).toMatch(/^[0-9a-f]{64}$/);
  expect(billingDigest(original)).not.toBe(billingDigest(original.slice(0, 2)));
});

it('resumes only an exact original and restarts when the bytes changed', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 5]);
  const read = (range: string, tag: string) =>
    phoneBillingResponse(
      new Request('https://local.test', {
        headers: { Range: range, 'If-Range': tag },
      }),
      bytes,
      {},
    );
  const tag = '"' + billingDigest(bytes) + '"';
  const tail = read('bytes=2-', tag);
  expect(tail.status).toBe(206);
  expect(tail.headers.get('Content-Range')).toBe('bytes 2-4/5');
  expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([3, 4, 5]);
  expect(read('bytes=5-', tag).status).toBe(416);
  expect(read('bytes=2-3,4-', tag).status).toBe(416);
  const full = read('bytes=2-', '"old"');
  expect(full.status).toBe(200);
  expect([...new Uint8Array(await full.arrayBuffer())]).toEqual([...bytes]);
});
