import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import {
  DomainError,
  idSchema,
  parsePublicEnvironment,
} from '@business-os/shared';
import { boundedFetch } from '@business-os/shared/runtime';
import type { Database } from './generated/database.types';
import { isAuthServiceFailure } from './auth-errors';

/** Fresh public-key client; never inherits staff cookies or an elevated key.
 * Recovery may establish a provider-verified session in this in-memory client only.
 */
export function createPublicDatabase() {
  const env = parsePublicEnvironment(process.env);
  return createClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: { fetch: boundedFetch },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}

/** Request-local native/universal client. The provider verifies the caller's
 * access token before this client can be used. All database requests retain
 * that same caller token and the public key, so canonical RLS remains active.
 * This function never reads, writes, or falls back to browser cookies. */
export async function createVerifiedBearerDatabase(accessToken: string) {
  if (
    accessToken.length > 8192 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(accessToken)
  )
    throw new DomainError('UNAUTHENTICATED');
  const env = parsePublicEnvironment(process.env);
  const client = createClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: {
        fetch: boundedFetch,
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
  let verified: Awaited<ReturnType<typeof client.auth.getUser>>;
  try {
    verified = await client.auth.getUser(accessToken);
  } catch {
    throw new DomainError('INTERNAL_ERROR');
  }
  if (verified.error)
    throw new DomainError(
      isAuthServiceFailure(verified.error)
        ? 'INTERNAL_ERROR'
        : 'UNAUTHENTICATED',
    );
  const user = verified.data.user;
  if (!user || !idSchema.safeParse(user.id).success)
    throw new DomainError('UNAUTHENTICATED');
  return {
    client,
    user: {
      id: user.id,
      ...(user.email ? { email: user.email } : {}),
    },
  };
}

export function isSupabaseConfigured() {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}
export async function createServerDatabase() {
  const env = parsePublicEnvironment(process.env);
  const store = await cookies();
  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: { fetch: boundedFetch },
      cookies: {
        getAll: () => store.getAll(),
        setAll(values) {
          // Server Components cannot write cookies. The proxy refreshes them before rendering.
          try {
            for (const { name, value, options } of values)
              store.set(name, value, {
                ...options,
                sameSite: 'lax',
                secure:
                  ['staging', 'production'].includes(
                    process.env.APP_ENV ?? '',
                  ) || options.secure,
              });
          } catch {
            /* read-only Server Component cookie store */
          }
        },
      },
    },
  );
}

/**
 * Elevated Auth provisioning. Server Action only, after a separate platform
 * authorization check. Never export its key or use this client in a browser.
 */
export function createOwnerProvisioningDatabase() {
  const env = parsePublicEnvironment(process.env);
  const secret =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret)
    throw new Error(
      'Owner onboarding is not configured: set SUPABASE_SECRET_KEY on the Business App server.',
    );
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, secret, {
    global: { fetch: boundedFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/** Server-only byte verification for project QC. Callers must first establish
 * current user/project media access and verify the exact retained bytes; the
 * narrow SQL RPCs record proof without impersonating an authenticated user. */
export function createProjectQcVerificationDatabase() {
  const env = parsePublicEnvironment(process.env);
  const secret =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret)
    throw new Error(
      'Verified inspection photo storage is not configured on the server.',
    );
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, secret, {
    global: { fetch: boundedFetch },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
