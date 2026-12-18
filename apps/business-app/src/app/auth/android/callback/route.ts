// Verified Android App Links intercept this URL before the browser loads it.
export const dynamic = 'force-dynamic';

export function GET() {
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to Business OS</title><main><h1>Return to Business OS</h1><p>Open the Android app and enable its supported links in Android settings, then retry sign-in.</p><p>No session was transferred to this browser.</p></main></html>',
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      },
    },
  );
}
