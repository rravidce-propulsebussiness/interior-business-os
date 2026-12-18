// The certificate fingerprints are public, but must be supplied by the
// release operator. Never authorize a placeholder or a debug signing key.
export const dynamic = 'force-dynamic';

const fingerprintPattern = /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/;

export function GET(request: Request) {
  const origin = process.env.APP_ORIGIN;
  let host: string;
  try {
    const parsed = new URL(origin ?? '');
    if (parsed.protocol !== 'https:') throw new Error('Invalid origin');
    host = parsed.host.toLowerCase();
  } catch {
    return new Response(null, { status: 404 });
  }
  if (request.headers.get('host')?.toLowerCase() !== host)
    return new Response(null, { status: 404 });

  const statements = [
    {
      packageName: 'com.propulse.businessos.lite',
      value: process.env.ANDROID_TWA_SHA256_FINGERPRINTS,
    },
    {
      packageName: 'com.propulse.businessos',
      value: process.env.ANDROID_HYBRID_SHA256_FINGERPRINTS,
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
