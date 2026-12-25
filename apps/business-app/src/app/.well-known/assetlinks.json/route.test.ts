import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const fingerprint = Array.from({ length: 32 }, () => 'AB').join(':');
const legacyCertificate =
  'AC:9A:03:85:8A:FA:09:3E:6D:12:86:42:78:D1:CD:2D:DC:96:2F:76:B4:5F:F9:72:8D:C2:BA:21:C7:BF:69:47';
const issuedHybridCertificate =
  '9A:A8:AB:6F:DC:73:56:42:3E:18:DA:B3:E7:4E:5C:DE:F2:BB:83:D9:03:3A:18:53:67:97:81:01:73:74:5F:9D';
const request = (host = 'sghomesinterior.in') =>
  new Request('https://sghomesinterior.in/.well-known/assetlinks.json', {
    headers: { host },
  });

beforeEach(() => {
  vi.stubEnv('ANDROID_STABLE_SHA256_FINGERPRINTS', '');
  vi.stubEnv('ANDROID_STABLE_TEST_SHA256_FINGERPRINTS', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('Android Digital Asset Links', () => {
  it('associates the permanent certificate only with Stable in production', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_STABLE_SHA256_FINGERPRINTS', undefined);
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', '');
    const links = await GET(request()).json();
    expect(links).toHaveLength(1);
    expect(links[0].target).toEqual({
      namespace: 'android_app',
      package_name: 'com.propulse.businessos.stable',
      sha256_cert_fingerprints: [
        '78:89:3C:1E:BA:EF:74:38:80:0B:9B:68:5B:DB:72:27:AB:07:9B:AB:4C:93:56:11:90:AF:AF:28:2F:B8:83:78',
      ],
    });
    vi.stubEnv('APP_ORIGIN', 'https://staging.example.com');
    expect(GET(request('staging.example.com')).status).toBe(404);
  });

  it('trusts the issued 1.0.13 signer only for Hybrid and retains the legacy associations', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', undefined);
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', undefined);
    const links = await GET(request()).json();
    expect(links).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.propulse.businessos.lite',
          sha256_cert_fingerprints: [legacyCertificate],
        },
      },
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.propulse.businessos',
          sha256_cert_fingerprints: [
            legacyCertificate,
            issuedHybridCertificate,
          ],
        },
      },
    ]);
    expect(GET(request('other.sghomesinterior.in')).status).toBe(404);
    vi.stubEnv('APP_ORIGIN', 'https://staging.example.com');
    expect(GET(request('staging.example.com')).status).toBe(404);
  });

  it('does not restore the issued Hybrid signer after an explicit disable', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', undefined);
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', '');
    const links = await GET(request()).json();
    expect(links).toHaveLength(1);
    expect(links[0].target).toEqual({
      namespace: 'android_app',
      package_name: 'com.propulse.businessos.lite',
      sha256_cert_fingerprints: [legacyCertificate],
    });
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

  it('does not fall back to a release signer when the Hybrid override is invalid', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', '');
    vi.stubEnv(
      'ANDROID_HYBRID_SHA256_FINGERPRINTS',
      `${issuedHybridCertificate},invalid`,
    );
    expect(GET(request()).status).toBe(404);
  });
  it('never associates the temporary test package unless the operator opts in', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_STABLE_TEST_SHA256_FINGERPRINTS', undefined);
    const statements = await GET(request()).json();
    expect(
      statements.some(
        (entry: { target: { package_name: string } }) =>
          entry.target.package_name === 'com.propulse.businessos.stable.test',
      ),
    ).toBe(false);
  });

  it('associates only the exact, explicitly configured test signer', async () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_STABLE_SHA256_FINGERPRINTS', '');
    vi.stubEnv(
      'ANDROID_STABLE_TEST_SHA256_FINGERPRINTS',
      fingerprint.toLowerCase(),
    );
    const response = GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.propulse.businessos.stable.test',
          sha256_cert_fingerprints: [fingerprint],
        },
      },
    ]);
    expect(GET(request('untrusted.sghomesinterior.in')).status).toBe(404);
  });

  it('rejects an invalid test fingerprint rather than granting a test association', () => {
    vi.stubEnv('APP_ORIGIN', 'https://sghomesinterior.in');
    vi.stubEnv('ANDROID_TWA_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_HYBRID_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_STABLE_SHA256_FINGERPRINTS', '');
    vi.stubEnv('ANDROID_STABLE_TEST_SHA256_FINGERPRINTS', 'not-a-fingerprint');
    expect(GET(request()).status).toBe(404);
  });

});
