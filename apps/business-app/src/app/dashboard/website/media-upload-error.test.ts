import { describe, expect, it } from 'vitest';
import { classifyWebsiteMediaSaveFailure as classify } from './media-upload-error';

describe('website media upload error categories', () => {
  it('identifies signing mismatches without exposing proof material', () => {
    const result = classify('Invalid or expired build proof');
    expect(result.code).toBe('WEBSITE_BUILD_SIGNATURE_MISMATCH');
    expect(result.status).toBe(503);
    expect(result.message).not.toContain('secret=');
  });
  it('identifies absent RPCs and quota failures', () => {
    expect(classify('Could not find function', 'PGRST202').code).toBe(
      'WEBSITE_MEDIA_RPC_MISSING',
    );
    expect(classify('Media storage limit reached').status).toBe(413);
  });
  it('identifies MIME schema failures without echoing database details', () => {
    const reason =
      'new row for relation "website_assets" violates check constraint "website_assets_mime_check"';
    const result = classify(reason, '23514');
    expect(result.code).toBe('WEBSITE_MEDIA_MIME_SCHEMA');
    expect(result.status).toBe(503);
    expect(result.message).toContain('MIME migration');
    expect(result.message).not.toContain(reason);
  });
  it('keeps unrelated check constraints generic and redacted', () => {
    const result = classify('other check constraint failed', '23514');
    expect(result.code).toBe('WEBSITE_MEDIA_CONSTRAINT');
    expect(result.status).toBe(422);
    expect(result.message).not.toContain('other check constraint failed');
  });
  it('keeps earlier errors and requires the constraint SQLSTATE', () => {
    expect(classify('website_assets_mime_check').code).toBe(
      'WEBSITE_MEDIA_REJECTED',
    );
    expect(
      classify('permission denied: website_assets_mime_check', '42501').code,
    ).toBe('WEBSITE_MEDIA_PERMISSION');
    expect(classify('Media storage limit reached', '23514').code).toBe(
      'WEBSITE_MEDIA_QUOTA',
    );
    expect(classify('Invalid media proof', '23514').code).toBe(
      'WEBSITE_BUILD_SIGNATURE_MISMATCH',
    );
  });
  it('identifies permission issues and defaults to generic safe error', () => {
    expect(classify('permission denied', '42501').status).toBe(403);
    const unexpected = classify('unexpected token in proof input');
    expect(unexpected.code).toBe('WEBSITE_MEDIA_REJECTED');
    expect(unexpected.message).not.toContain('proof input');
  });
});
