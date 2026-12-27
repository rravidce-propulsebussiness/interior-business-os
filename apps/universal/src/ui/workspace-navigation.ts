import type { ScopedWorkspaceStore } from '../data/workspace-types';

/** Availability for the shared UI. Every storage operation still authorizes
 * itself; a navigation link never grants access to its records or actions. */
export function canOpenWorkspaceRoute(
  store: ScopedWorkspaceStore | null,
  pathname: string,
): boolean {
  if (pathname === '/login') return true;
  if (!store) return false;
  if (store.mode === 'fixture') return true;
  // The transient inbox rechecks the account and each selected line with
  // the server. This entry never grants a local WhatsApp projection.
  if (pathname === '/modules/whatsapp') return store.isActive();
  if (pathname === '/lead-create')
    return store.can('record:read', 'leads', {
      projection: 'lead-root-v1',
    });
  if (pathname === '/' || pathname === '/modules')
    return (
      store.can('record:read', 'leads') || store.can('record:read', 'projects')
    );
  const route = /^\/modules\/([a-z0-9_-]+)(?:\/[a-zA-Z0-9_-]+)?$/.exec(
    pathname,
  );
  if (route)
    return (
      store.can('record:read', route[1]!) || store.can('draft:read', route[1]!)
    );
  // Calculator, manufacturing, device and settings screens require their own
  // admitted capabilities and UI integration before a verified workspace opens them.
  return false;
}
