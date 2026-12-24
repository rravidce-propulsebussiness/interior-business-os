// Verified Android App Links intercept this URL before the browser loads it.
// If a browser retains the redirect, offer an explicit, user-initiated return
// to the exact test application. Never exchange the code in an untrusted browser.
export const dynamic = 'force-dynamic';

const callbackPath = '/auth/android/callback';
const callbackHost = 'sghomesinterior.in';
const testPackage = 'com.propulse.businessos.stable.test';
const codePattern = /^[A-Za-z0-9._~-]{1,1024}$/;

export function GET(request: Request) {
  const url = new URL(request.url);
  const params = [...url.searchParams.entries()];
  const soleParam = params.length === 1 ? params[0] : undefined;
  const code =
    url.protocol === 'https:' &&
    url.hostname === callbackHost &&
    (url.port === '' || url.port === '443') &&
    url.pathname === callbackPath &&
    soleParam?.[0] === 'code' &&
    codePattern.test(soleParam[1])
      ? soleParam[1]
      : null;

  // A Chrome intent link is activated only by an explicit user gesture. The
  // intent resolves to the existing HTTPS callback and does not carry tokens,
  // a session, a custom scheme, or any browser-controlled target package.
  const intent = code
    ? `intent://${callbackHost}${callbackPath}?code=${encodeURIComponent(code)}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=${testPackage};end`
    : null;
  const html = intent
    ? `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to Business OS</title><main><h1>Finish signing in</h1><p>Google has returned to the browser. To finish signing in to the isolated Business OS 2.0 test app, tap below.</p><p><a href="${intent}">Open Business OS 2.0 Test</a></p><p>If you have not installed the test app, return to your previous login screen. Do not share this page's address.</p></main></html>`
    : '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to Business OS</title><main><h1>Return to Business OS</h1><p>Open the Android app and enable its supported links in Android settings, then retry sign-in.</p><p>No session was transferred to this browser.</p></main></html>';

  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}
