import { describe, expect, it } from 'vitest';
import { GET } from './route';

const endpoint = 'https://sghomesinterior.in/auth/android/callback';

describe('browser-resident Android callback recovery', () => {
  it('offers an explicit return to the test package for a single opaque authorization code', async () => {
    const response = GET(new Request(`${endpoint}?code=abc_123.z-XYZ`));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    );
    expect(html).toContain('Open Business OS 2.0 Test');
    expect(html).toContain(
      'intent://sghomesinterior.in/auth/android/callback?code=abc_123.z-XYZ#Intent;scheme=https;',
    );
    expect(html).toContain('package=com.propulse.businessos.stable.test;end');
    expect(html).not.toContain('access_token');
    expect(html).not.toContain('refresh_token');
  });

  it.each([
    '',
    '?code=',
    '?code=a&code=b',
    '?code=a&state=b',
    '?code=%3Cscript%3E',
    '?code=contains%3Bsemi',
    '?error=access_denied',
  ])('does not emit an app intent for unsupported query %s', async (query) => {
    const response = GET(new Request(endpoint + query));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).not.toContain('intent://');
    expect(html).not.toContain('Open Business OS 2.0 Test');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('never renders user supplied query parameters as HTML or app targets', async () => {
    const html = await GET(
      new Request(`${endpoint}?code=a&package=com.evil&next=https://evil.example`),
    ).text();
    expect(html).not.toContain('com.evil');
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('intent://');
  });

  it('cannot redirect a callback hosted on an untrusted domain into the app', async () => {
    const html = await GET(
      new Request('https://attacker.example/auth/android/callback?code=abc'),
    ).text();
    expect(html).not.toContain('intent://');
  });

  it('rejects non-https requests for an app intent', async () => {
    const html = await GET(
      new Request('http://sghomesinterior.in/auth/android/callback?code=abc'),
    ).text();
    expect(html).not.toContain('intent://');
  });
});
