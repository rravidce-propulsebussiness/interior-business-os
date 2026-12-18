import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const fingerprint = Array.from({ length: 32 }, () => 'AB').join(':');
const request = (host = 'sghomesinterior.in') =>
  new Request('https://sghomesinterior.in/.well-known/assetlinks.json', {
    headers: { host },
  });

afterEach(() => vi.unstubAllEnvs());

describe('Android Digital Asset Links', () => {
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
