const routes = new Set([
  '/',
  '/login',
  '/settings',
  '/documents',
  '/quotations',
  '/boq',
  '/cutlist',
  '/rcc',
  '/modules',
  '/operations',
]);

/** A link chooses a screen only. It can never choose an account/company, carry
 * a bearer token into Router, or write a record. All query/hash data is dropped. */
export function nativeIntentPath(
  value: string,
  trustedHttpsOrigin?: string,
): string {
  if (value.length > 4096 || /[\u0000-\u0020\\]/.test(value)) return '/';
  if (/^com\.googleusercontent\.apps\.[^:/?#]+:/i.test(value)) return '/login';
  try {
    let path: string;
    if (value.startsWith('/') && !value.startsWith('//')) {
      path = value.split(/[?#]/, 1)[0]!;
    } else {
      const url = new URL(value);
      if (url.username || url.password) return '/';
      if (url.protocol === 'businessosv3dev:')
        path =
          '/' +
          [url.hostname, url.pathname.replace(/^\//, '')]
            .filter(Boolean)
            .join('/');
      else if (
        url.protocol === 'https:' &&
        trustedHttpsOrigin &&
        url.origin === trustedHttpsOrigin
      )
        path = url.pathname;
      else return '/';
    }
    path = decodeURIComponent(path).replace(/\/$/, '') || '/';
    if (
      /[\\?#\u0000-\u0020]/.test(path) ||
      path.split('/').some((part) => part === '.' || part === '..')
    )
      return '/';
    if (routes.has(path)) return path;
    if (
      /^\/modules\/[a-z][a-z0-9_]{0,63}(?:\/[A-Za-z0-9_-]{1,128})?$/.test(path)
    )
      return path;
    if (/^\/operations\/[a-z][a-z0-9_]{0,80}$/.test(path)) return path;
    return '/';
  } catch {
    return '/';
  }
}
