// Public certificate of the signed Business OS apps. Explicit environment
// values override it, including an empty string to disable an association.
const releaseCertificate =
  'AC:9A:03:85:8A:FA:09:3E:6D:12:86:42:78:D1:CD:2D:DC:96:2F:76:B4:5F:F9:72:8D:C2:BA:21:C7:BF:69:47';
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
      value: process.env.ANDROID_HYBRID_SHA256_FINGERPRINTS ?? fallback,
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
