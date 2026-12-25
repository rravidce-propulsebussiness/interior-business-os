export type UniversalAuthConfig = Readonly<{
  environment: 'staging' | 'development';
  apiOrigin: string;
  supabaseUrl: string;
  publishableKey: string;
  projectRef: string;
  googleWebClientId: string | null;
  googleIosClientId: string | null;
}>;

export type AuthConfiguration =
  | { enabled: true; config: UniversalAuthConfig }
  | { enabled: false; reason: 'missing' | 'invalid' | 'production-blocked' };

const clientId = /^[0-9]+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i;
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

export function googleClientId(value: string | undefined): string | null {
  const result = value?.trim();
  return result && result.length <= 256 && clientId.test(result)
    ? result
    : null;
}

function publicKey(value: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(value)) return true;
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value))
    return false;
  try {
    // Reject accidentally supplied service credentials. These unverified claims
    // are configuration syntax only and are never used to authorize a user.
    const payload = value.split('.')[1]!;
    return (
      JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')))
        .role === 'anon'
    );
  } catch {
    return false;
  }
}

/** Production is deliberately unavailable in this unaccepted development build. */
export function parseAuthConfiguration(
  values: Readonly<Record<string, string | undefined>>,
): AuthConfiguration {
  const environment = values.EXPO_PUBLIC_APP_ENV;
  if (environment === 'production')
    return { enabled: false, reason: 'production-blocked' };
  const api = values.EXPO_PUBLIC_API_ORIGIN?.trim();
  const supabase = values.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const key = values.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const projectRef = values.EXPO_PUBLIC_STAGING_SUPABASE_PROJECT_REF?.trim();
  if (!environment || !api || !supabase || !key || !projectRef)
    return { enabled: false, reason: 'missing' };
  if (environment !== 'staging' && environment !== 'development')
    return { enabled: false, reason: 'invalid' };
  try {
    const apiUrl = new URL(api);
    const database = new URL(supabase);
    const validOrigin = (url: URL) =>
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/';
    const local =
      environment === 'development' &&
      loopback.has(apiUrl.hostname) &&
      loopback.has(database.hostname);
    if (
      !validOrigin(apiUrl) ||
      !validOrigin(database) ||
      !publicKey(key) ||
      key.length > 4096
    )
      return { enabled: false, reason: 'invalid' };
    if (
      !local &&
      (apiUrl.protocol !== 'https:' ||
        database.protocol !== 'https:' ||
        !/(?:^|[.-])(?:staging|preview|test|dev)(?:[.-]|$)/.test(
          apiUrl.hostname,
        ) ||
        !/^[a-z0-9]{8,64}$/.test(projectRef) ||
        database.hostname !== `${projectRef}.supabase.co`)
    )
      return { enabled: false, reason: 'production-blocked' };
    if (
      local &&
      (!['http:', 'https:'].includes(apiUrl.protocol) ||
        !['http:', 'https:'].includes(database.protocol))
    )
      return { enabled: false, reason: 'invalid' };
    const googleWebClientId = googleClientId(
      values.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    );
    const googleIosClientId = googleClientId(
      values.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
    );
    if (
      (values.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID && !googleWebClientId) ||
      (values.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID && !googleIosClientId)
    )
      return { enabled: false, reason: 'invalid' };
    return {
      enabled: true,
      config: {
        environment,
        apiOrigin: apiUrl.origin,
        supabaseUrl: database.origin,
        publishableKey: key,
        projectRef,
        googleWebClientId,
        googleIosClientId,
      },
    };
  } catch {
    return { enabled: false, reason: 'invalid' };
  }
}

/** Expo replaces explicit EXPO_PUBLIC references during bundling. */
export function readAuthConfiguration(): AuthConfiguration {
  return parseAuthConfiguration({
    EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
    EXPO_PUBLIC_API_ORIGIN: process.env.EXPO_PUBLIC_API_ORIGIN,
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    EXPO_PUBLIC_STAGING_SUPABASE_PROJECT_REF:
      process.env.EXPO_PUBLIC_STAGING_SUPABASE_PROJECT_REF,
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID:
      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID:
      process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  });
}
