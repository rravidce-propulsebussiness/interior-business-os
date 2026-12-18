import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const fingerprint = Array.from({ length: 32 }, () => 'AB').join(':');
const request = (host = 'sghomesinterior.in') =>
  new Request('https://sghomesinterior.in/.well-known/assetlinks.json', {
    headers: { host },
  });

afterEach(() => vi.unstubAllEnvs());

describe('Android Digital Asset Links', () => {
  it('binds both production apps only to the configured release host', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', undefined);
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', undefined);
    const links = await GET(request()).json();
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.target.sha256_cert_fingerprints).toEqual([
        'AC:9A:03:85:8A:FA:09:3E:6D:12:86:42:78:D1:CD:2D:DC:96:2F:76:B4:5F:F9:72:8D:C2:BA:21:C7:BF:69:47',
      ]);
    }
    vi.stubEnv('APP_ORIGIN', 'https://staging.example.com');
    expect(GET(request('staging.example.com')).status).toBe(404);
  });

  it('lets the production operator disable both release associations', () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', '');
    expect(GET(request()).status).toBe(404);
  });

  it('fails closed without a valid signing certificate', () => {
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', '');
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', 'invalid');
    expect(GET(request()).status).toBe(404);
  });

  it('publishes only the configured Lite package on the central host', async () => {
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', '');
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', fingerprint);
    expect(GET(request('other.sghomesinterior.in')).status).toBe(404);
    const response = GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.propulse.businessos.lite',
          sha256_cert_fingerprints: [fingerprint],
        },
      },
    ]);
  });
  it('publishes a separate hybrid app-link statement', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', fingerprint);
    expect(await GET(request()).json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.propulse.businessos',
          sha256_cert_fingerprints: [fingerprint],
        },
      },
    ]);
  });
});
