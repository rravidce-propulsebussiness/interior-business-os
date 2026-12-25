// Public certificates of the signed Business OS apps. Explicit environment
// values override the defaults, including an empty string to disable an association.
const releaseCertificate =
  'AC:9A:03:85:8A:FA:09:3E:6D:12:86:42:78:D1:CD:2D:DC:96:2F:76:B4:5F:F9:72:8D:C2:BA:21:C7:BF:69:47';
// The issued 1.0.13 APK uses this certificate for com.propulse.businessos.
// It must not grant the same association to the separate Lite package.
const hybridCertificate13 =
  '9A:A8:AB:6F:DC:73:56:42:3E:18:DA:B3:E7:4E:5C:DE:F2:BB:83:D9:03:3A:18:53:67:97:81:01:73:74:5F:9D';
const stableCertificate =
  '78:89:3C:1E:BA:EF:74:38:80:0B:9B:68:5B:DB:72:27:AB:07:9B:AB:4C:93:56:11:90:AF:AF:28:2F:B8:83:78';
export const dynamic = 'force-dynamic';

const fingerprintPattern = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

export function GET(request: Request) {
  const origin = process.env.APP_ORIGIN;
  let host: string;
  let production: boolean;
  try {
    const parsed = new URL(origin ?? '');
    if (parsed.protocol !== 'https:') throw new Error('Invalid origin');
    host = parsed.host.toLowerCase();
    production = parsed.origin === 'https://sghomesinterior.in';
  } catch {
    return new Response(null, { status: 404 });
  }
  if (request.headers.get('host')?.toLowerCase() !== host)
    return new Response(null, { status: 404 });

  const fallback = production ? releaseCertificate : '';

  const statements = [
    {
      packageName: 'com.propulse.businessos.lite',
      value: process.env.ANDROID_TWA_SHA256_FINGERPRINTS ?? fallback,
    },
    {
      packageName: 'com.propulse.businessos',
      value:
        process.env.ANDROID_HYBRID_SHA256_FINGERPRINTS ??
        (production ? `${releaseCertificate},${hybridCertificate13}` : ''),
    },
    {
      packageName: 'com.propulse.businessos.stable',
      value:
        process.env.ANDROID_STABLE_SHA256_FINGERPRINTS ??
        (production ? stableCertificate : ''),
    },
    {
      // Test-only signer must be enabled explicitly on the trusted server.
      // Never associate an arbitrary debug APK with the production domain.
      packageName: 'com.propulse.businessos.stable.test',
      value: process.env.ANDROID_STABLE_TEST_SHA256_FINGERPRINTS ?? '',
    },
  ].flatMap(({ packageName, value }) => {
    const fingerprints = [
      ...new Set(
        (value ?? '')
          .split(',')
          .map((entry) => entry.trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
    if (
      fingerprints.length === 0 ||
      fingerprints.some((entry) => !fingerprintPattern.test(entry))
    )
      return [];
    return [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: packageName,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ];
  });
  if (!statements.length) return new Response(null, { status: 404 });

  return Response.json(statements, {
    headers: { 'Cache-Control': 'public, max-age=300' },
  });
}
