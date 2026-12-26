import { batchPath, cutlistId } from './cutlist-batch.ts';

const screen =
  /^\/(?:|modules(?:\/[a-z0-9_-]+(?:\/[A-Za-z0-9_-]+)?)?|operations(?:\/[a-z0-9_-]+)?|quotations|boq|rcc|cutlist|manufacturing|documents|settings|login|lead-create|leads)$/;

/** Save only an internal destination, never credentials or arbitrary query
 * parameters. A named manufacturing batch is a local screen identity only. */
export function navigationPreference(pathname: string, batch?: unknown) {
  if (!screen.test(pathname)) return null;
  if (pathname === '/cutlist' || pathname === '/manufacturing') {
    const id = cutlistId(batch);
    return id
      ? batchPath(pathname === '/cutlist' ? 'cutlist' : 'manufacturing', id)
      : null;
  }
  return pathname;
}

/** Local preference restoration is independent of external intent filtering.
 * An invalid or unsupported stored destination must not trigger navigation. */
export function restoreNavigationPreference(value: unknown) {
  if (typeof value !== 'string' || value.length > 500) return null;
  const [path, query, ...extra] = value.split('?');
  if (!path || extra.length || path === '/' || path === '/login') return null;
  if (query === undefined) return navigationPreference(path);
  if (path !== '/cutlist' && path !== '/manufacturing') return null;
  if (!query.startsWith('batch=')) return null;
  return navigationPreference(path, query.slice('batch='.length));
}
