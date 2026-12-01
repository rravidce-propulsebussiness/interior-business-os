import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { parsePublicEnvironment } from '@business-os/shared';
import { boundedFetch } from '@business-os/shared/runtime';
import {
  adminContentSecurityPolicy,
  PRIVATE_NO_STORE_CACHE_CONTROL,
} from '@business-os/shared/security';
import type { Database } from './generated/database.types';

function isRecoverableAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
  };
  const name = typeof value.name === 'string' ? value.name : '';
  const code = typeof value.code === 'string' ? value.code : '';
  const message = typeof value.message === 'string' ? value.message : '';
  const normalizedMessage = message.toLowerCase();

  return (
    name === 'AuthApiError' &&
    (code === 'refresh_token_not_found' ||
      normalizedMessage.includes('invalid refresh token') ||
      normalizedMessage.includes('refresh token not found'))
  );
}

function authCookieNames(request: NextRequest): string[] {
  return request.cookies
    .getAll()
    .map(({ name }) => name)
    .filter((name) => name.startsWith('sb-') && name.includes('-auth-token'));
}

function clearAuthCookies(response: NextResponse, names: string[]) {
  for (const name of names) {
    response.cookies.set(name, '', {
      expires: new Date(0),
      maxAge: 0,
      path: '/',
      sameSite: 'lax',
    });
  }
  return response;
}

function authRecoveryResponse(
  request: NextRequest,
  responseForRequest: () => NextResponse,
  cookieNames: string[],
) {
  const pathname = request.nextUrl.pathname;
  if (pathname.startsWith('/api/')) {
    return clearAuthCookies(
      NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
      cookieNames,
    );
  }

  if (pathname === '/dashboard' || pathname.startsWith('/dashboard/')) {
    const login = request.nextUrl.clone();
    login.pathname = '/login';
    login.search = '';
    return clearAuthCookies(NextResponse.redirect(login, 307), cookieNames);
  }

  return clearAuthCookies(responseForRequest(), cookieNames);
}

// Next.js calls proxy(request, event): do not mistake the NextFetchEvent
// for a URL. Only the explicit helper accepts a rewrite target.
export async function refreshSession(request: NextRequest) {
  return refreshSessionWithRewrite(request);
}

export async function refreshSessionWithRewrite(
  request: NextRequest,
  rewriteTarget?: URL,
) {
  const debugPublicPage =
    request.method === 'GET' &&
    (request.nextUrl.pathname === '/' || request.nextUrl.pathname === '/login');
  const diagnosticStart = Date.now();
  if (debugPublicPage)
    console.log(
      `[Business OS] Next proxy entered ${request.nextUrl.pathname}.`,
    );
  const requestId = crypto.randomUUID();
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  // The Meta SDK needs a cross-origin login bridge only on the WhatsApp
  // connection page. Keep those origins out of the rest of the workspace CSP.
  const isWhatsAppSignupPage =
    request.nextUrl.pathname === '/dashboard/whatsapp';
  const policy = adminContentSecurityPolicy(
    nonce,
    process.env.NODE_ENV === 'development',
    isWhatsAppSignupPage,
  );
  request.headers.set('x-request-id', requestId);
  request.headers.set('x-nonce', nonce);
  request.headers.set('Content-Security-Policy', policy);
  const responseForRequest = () =>
    rewriteTarget
      ? NextResponse.rewrite(rewriteTarget, { request })
      : NextResponse.next({ request });
  const protect = (response: NextResponse) => {
    response.headers.set('x-request-id', requestId);
    response.headers.set('Content-Security-Policy', policy);
    response.headers.set('Cache-Control', PRIVATE_NO_STORE_CACHE_CONTROL);
    return response;
  };
  if (['/api/health', '/api/ready'].includes(request.nextUrl.pathname))
    return protect(responseForRequest());
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ) {
    const pathname = request.nextUrl.pathname;
    if (pathname.startsWith('/api/')) {
      const status =
        pathname.startsWith('/api/finance/') ||
        pathname.startsWith('/api/execution/')
          ? 403
          : 401;
      return protect(
        NextResponse.json({ error: 'Authentication required' }, { status }),
      );
    }
    if (pathname === '/dashboard' || pathname.startsWith('/dashboard/')) {
      if (
        pathname.endsWith('/pdf') ||
        pathname.endsWith('/preview') ||
        pathname.endsWith('/download') ||
        pathname.includes('/media/') ||
        pathname.startsWith('/dashboard/employees/documents/')
      )
        return protect(new NextResponse('Forbidden', { status: 403 }));
      const login = request.nextUrl.clone();
      login.pathname = '/login';
      login.search = '';
      return protect(NextResponse.redirect(login));
    }
    return protect(responseForRequest());
  }
  const env = parsePublicEnvironment(process.env);
  let response = responseForRequest();
  const client = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: { fetch: boundedFetch },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(values) {
          for (const { name, value } of values)
            request.cookies.set(name, value);
          response = responseForRequest();
          for (const { name, value, options } of values)
            response.cookies.set(name, value, {
              ...options,
              sameSite: 'lax',
              secure:
                ['staging', 'production'].includes(process.env.APP_ENV ?? '') ||
                request.nextUrl.protocol === 'https:',
            });
        },
      },
    },
  );
  if (debugPublicPage)
    console.log(
      `[Business OS] Next proxy requesting authenticated session for ${request.nextUrl.pathname}.`,
    );
  try {
    const { data } = await client.auth.getClaims();
    // getClaims() returns no claims for a missing session without throwing.
    // Redirect protected document requests here instead of allowing a nested
    // server layout to throw UNAUTHENTICATED during rendering.
    if (
      !data?.claims &&
      (request.nextUrl.pathname === '/dashboard' ||
        request.nextUrl.pathname.startsWith('/dashboard/'))
    ) {
      return protect(
        authRecoveryResponse(
          request,
          responseForRequest,
          authCookieNames(request),
        ),
      );
    }
  } catch (error) {
    if (!isRecoverableAuthError(error)) throw error;
    console.warn(
      '[Business OS] Clearing stale Supabase auth cookies after an invalid refresh token.',
    );
    return protect(
      authRecoveryResponse(
        request,
        responseForRequest,
        authCookieNames(request),
      ),
    );
  } finally {
    if (debugPublicPage)
      console.log(
        `[Business OS] Next proxy session check finished for ${request.nextUrl.pathname} after ${Date.now() - diagnosticStart}ms.`,
      );
  }
  response.headers.set('Cache-Control', PRIVATE_NO_STORE_CACHE_CONTROL);
  return protect(response);
}
