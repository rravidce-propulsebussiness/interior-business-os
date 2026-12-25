import type { Scope } from './outbox.ts';
import { sameScope } from './outbox.ts';

export const MAX_GRANT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionGrant {
  readonly scope: Scope;
  readonly sessionId: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly permissions: ReadonlyArray<string>;
  readonly version: string;
}

export function isGrantCurrent(grant: SessionGrant | null, now: number): boolean {
  if (!grant) return false;
  if (!Number.isSafeInteger(now) || now <= 0) return false;
  if (!grant.scope.userId || !grant.scope.organizationId || !grant.sessionId) return false;
  if (!/^[a-f0-9]{64}$/.test(grant.version)) return false;
  if (!Number.isSafeInteger(grant.issuedAt) || !Number.isSafeInteger(grant.expiresAt)) return false;
  if (grant.issuedAt <= 0 || grant.issuedAt > now || grant.expiresAt <= now) return false;
  const lifetime = grant.expiresAt - grant.issuedAt;
  return lifetime > 0 && lifetime <= MAX_GRANT_LIFETIME_MS;
}

// Single-owner session lifecycle controller. Retiring a scope permanently
// invalidates its captured handle so late network replies cannot mutate state
// belonging to a subsequent user or organization.
export function createSessionController(now: () => number) {
  let current: { grant: SessionGrant; perms: Set<string>; retired: boolean; syncEnabled: boolean } | null = null;

  function activeHandle() {
    const slot = current;
    if (!slot || slot.retired) return null;
    if (!isGrantCurrent(slot.grant, now())) return null;
    return slot;
  }

  return {
    activate(grant: SessionGrant, opts?: { syncEnabled?: boolean }) {
      if (!isGrantCurrent(grant, now())) {
        throw new Error('Cannot activate an expired or invalid session grant');
      }
      if (current) current.retired = true;
      const slot = {
        grant: {
          scope: { ...grant.scope },
          sessionId: grant.sessionId,
          issuedAt: grant.issuedAt,
          expiresAt: grant.expiresAt,
          permissions: Object.freeze([...new Set(grant.permissions)]),
          version: grant.version,
        },
        perms: new Set(grant.permissions),
        // Preserve per-user Sync default OFF policy until explicitly enabled.
        syncEnabled: opts?.syncEnabled === true,
        retired: false,
      };
      current = slot;

      return {
        scope: slot.grant.scope,
        active: (): boolean => !slot.retired && current === slot && isGrantCurrent(slot.grant, now()),
        syncEnabled: (): boolean => !slot.retired && current === slot && slot.syncEnabled,
        setSyncEnabled(enabled: boolean): void {
          if (slot.retired || current !== slot) throw new Error('Session scope is retired');
          slot.syncEnabled = enabled;
        },
        hasPermission: (permission: string): boolean => {
          if (slot.retired || current !== slot || !isGrantCurrent(slot.grant, now())) return false;
          if (!permission.trim()) return false;
          return slot.perms.has(permission);
        },
        matchesScope: (scope: Scope): boolean =>
          !slot.retired && current === slot && sameScope(slot.grant.scope, scope),
        retire(): void {
          slot.retired = true;
          if (current === slot) current = null;
        },
      };
    },
    currentScope(): Scope | null {
      const slot = activeHandle();
      return slot ? { ...slot.grant.scope } : null;
    },
    retireAll(): void {
      if (current) {
        current.retired = true;
        current = null;
      }
    },
  };
}
