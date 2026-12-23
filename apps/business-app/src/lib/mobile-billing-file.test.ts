import { it, expect } from 'vitest';
import {
  billingFileRequest,
  billingDigest,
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
