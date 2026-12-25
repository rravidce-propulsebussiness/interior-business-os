import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attachmentAdditionalData,
  attachmentMimeType,
  createDeviceScope,
  documentHtml,
  isSandboxCacheUri,
  normalizePhoneNumber,
  safeAttachmentName,
  validateAttachment,
  validateAttachmentBytes,
} from './device-policy.ts';

const scope = { userId: 'fixture-user', organizationId: 'fixture-org' };
const owner = () => createDeviceScope({ scope, access: { kind: 'fixture' } });
const attachment = () => ({
  version: 1,
  id: '00000000-0000-0000-0000-000000000001',
  scope,
  mode: 'fixture',
  name: 'quotation.pdf',
  mimeType: 'application/pdf',
  byteLength: 20,
});

test('normal dialer accepts ordinary numbers and rejects URI, USSD and parameter injection', () => {
  assert.equal(normalizePhoneNumber('+91 (98765) 43210'), '+919876543210');
  assert.equal(normalizePhoneNumber('080-1234-5678'), '08012345678');
  for (const value of [
    'tel:+919876543210',
    '*123#',
    '1234567;ext=9',
    '1234567?x=1',
    '++1234567',
    '1234',
    'https://example.com',
  ]) {
    assert.throws(() => normalizePhoneNumber(value));
  }
});

test('attachment identity binds account, organization and fixture namespace', () => {
  const device = owner();
  validateAttachment(attachment(), device);
  for (const change of [
    { scope: { ...scope, userId: 'other-user' } },
    { scope: { ...scope, organizationId: 'other-org' } },
    { mode: 'verified' },
    { id: '../../secrets' },
    { name: '/private/file.pdf' },
    { mimeType: 'text/html' },
    { byteLength: 0 },
  ]) {
    assert.throws(() =>
      validateAttachment({ ...attachment(), ...change }, device),
    );
  }
  device.close();
  assert.throws(() => validateAttachment(attachment(), device), /closed/);
});

test('attachment authenticated metadata changes with the scope and document metadata', () => {
  const before = attachmentAdditionalData(attachment());
  for (const change of [
    { name: 'other.pdf' },
    { byteLength: 21 },
    { mode: 'verified' },
    { scope: { ...scope, organizationId: 'other' } },
  ]) {
    assert.notDeepEqual(
      attachmentAdditionalData({ ...attachment(), ...change }),
      before,
    );
  }
});

test('attachment size, PDF signature and accepted MIME types are enforced', () => {
  validateAttachmentBytes(
    new TextEncoder().encode('%PDF-1.7 sample'),
    'application/pdf',
  );
  assert.throws(
    () =>
      validateAttachmentBytes(
        new TextEncoder().encode('<html>'),
        'application/pdf',
      ),
    /not a PDF/,
  );
  assert.throws(
    () => validateAttachmentBytes(new Uint8Array(0), 'image/png'),
    /between/,
  );
  assert.throws(
    () =>
      validateAttachmentBytes(
        new Uint8Array(10 * 1024 * 1024 + 1),
        'image/png',
      ),
    /between/,
  );
  assert.throws(
    () => validateAttachmentBytes(new Uint8Array([1]), 'image/svg+xml'),
    /not supported/,
  );
  assert.equal(attachmentMimeType(undefined, 'Report.PDF'), 'application/pdf');
  assert.equal(attachmentMimeType('image/jpeg', 'photo'), 'image/jpeg');
  assert.throws(
    () => attachmentMimeType('text/html', 'index.html'),
    /not supported/,
  );
});

test('cache cleanup is limited to normalized app cache paths', () => {
  const root = 'file:///private/app/cache/';
  assert.equal(
    isSandboxCacheUri('file:///private/app/cache/photo.jpg', root),
    true,
  );
  for (const uri of [
    'file:///private/app/cache/../secret',
    'file:///private/app/cache-other/photo.jpg',
    'https://example.com/private/app/cache/photo.jpg',
    'file://other/private/app/cache/photo.jpg',
  ]) {
    assert.equal(isSandboxCacheUri(uri, root), false);
  }
  assert.equal(
    safeAttachmentName('../../receipt\u0000.pdf'),
    '.._.._receipt_.pdf',
  );
});

test('structured documents escape all text and cannot introduce scripts or remote resources', () => {
  const html = documentHtml({
    title: '<script>test()</script>',
    subtitle: 'A & B',
    sections: [
      {
        heading: '"Totals"',
        columns: ['<img src=https://example.com>'],
        rows: [['</td><iframe src=x>']],
      },
    ],
    footer: "Customer's copy",
  });
  assert.ok(html.includes('&lt;script&gt;test()&lt;/script&gt;'));
  assert.ok(html.includes('A &amp; B'));
  assert.ok(html.includes('&lt;/td&gt;&lt;iframe src=x&gt;'));
  assert.ok(html.includes("default-src 'none'"));
  assert.equal(/<script|<img|<iframe|<link/i.test(html), false);
});

test('invalid document tables and oversized data fail before a print dialog is requested', () => {
  const document = {
    title: 'Quote',
    sections: [{ heading: 'Items', columns: ['Name'], rows: [['Valid']] }],
  };
  assert.throws(() =>
    documentHtml({
      ...document,
      sections: [{ heading: 'Bad', columns: ['A'], rows: [['A', 'B']] }],
    }),
  );
  assert.throws(() => documentHtml({ ...document, title: 'x'.repeat(4001) }));
  assert.throws(() =>
    documentHtml({
      ...document,
      sections: [{ heading: 'Bad', columns: ['A'], rows: [[Infinity]] }],
    }),
  );
});

test('a verified lead-read authority cannot authorize device operations or exports and expiry remains final', () => {
  const scope = {
    userId: '00000000-0000-0000-0000-000000000001',
    organizationId: '00000000-0000-0000-0000-000000000002',
  };
  const lease = {
    scope,
    fingerprint: 'a'.repeat(64),
    issuedAt: 0,
    expiresAt: 2000,
    capabilities: [
      {
        module: 'leads',
        domain: 'lead',
        projection: 'lead-root-v1',
        scope: { kind: 'organization' },
        actions: ['record:read', 'projection:replace'],
      },
    ],
  };
  let now = 1000;
  const device = createDeviceScope({
    scope,
    access: {
      kind: 'verified',
      fingerprint: lease.fingerprint,
      getAuthority: () => lease,
    },
    now: () => now,
  });
  assert.throws(() => device.check(), /No verified/);
  assert.throws(() => device.check('workspace:draft'), /No verified/);
  now = 2000;
  assert.throws(() => device.check(), /expired/);
  now = 1000;
  assert.throws(() => device.check(), /closed/);
});
