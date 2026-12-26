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

// Shape/time validation only. Neither a hex version nor this local lifecycle controller verifies a
// signature, server issuer, Supabase session, membership or branch-scoped permission. It is not a
// VerifiedLease adapter and must not be used to turn untrusted storage/network JSON into authority.
export function isGrantCurrent(
  grant: SessionGrant | null,
  now: number,
): boolean {
  if (!grant || !Number.isSafeInteger(now) || now <= 0) return false;
  if (
    !grant.scope ||
    typeof grant.scope.userId !== 'string' ||
    !grant.scope.userId ||
    typeof grant.scope.organizationId !== 'string' ||
    !grant.scope.organizationId ||
    typeof grant.sessionId !== 'string' ||
    !grant.sessionId ||
    grant.sessionId.length > 200
  )
    return false;
  if (
    typeof grant.version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(grant.version)
  )
    return false;
  if (
    !Array.isArray(grant.permissions) ||
    grant.permissions.length > 1000 ||
    grant.permissions.some(
      (permission) =>
        typeof permission !== 'string' ||
        !permission.trim() ||
        permission.length > 200,
    )
  )
    return false;
  if (
    !Number.isSafeInteger(grant.issuedAt) ||
    !Number.isSafeInteger(grant.expiresAt)
  )
    return false;
  if (grant.issuedAt <= 0 || grant.issuedAt > now || grant.expiresAt <= now)
    return false;
  const lifetime = grant.expiresAt - grant.issuedAt;
  return lifetime > 0 && lifetime <= MAX_GRANT_LIFETIME_MS;
}

export function createSessionController(now: () => number) {
  type Slot = {
    grant: SessionGrant;
    perms: Set<string>;
    retired: boolean;
    syncEnabled: boolean;
  };
  let current: Slot | null = null;
  function active(slot: Slot): boolean {
    if (slot.retired || current !== slot) return false;
    if (!isGrantCurrent(slot.grant, now())) {
      slot.retired = true;
      current = null;
      return false;
    }
    return true;
  }
  return {
    activate(grant: SessionGrant, opts?: { syncEnabled?: boolean }) {
      if (!isGrantCurrent(grant, now()))
        throw new Error('Cannot activate an expired or invalid session grant');
      if (current) current.retired = true;
      const copied = Object.freeze({
        scope: Object.freeze({ ...grant.scope }),
        sessionId: grant.sessionId,
        issuedAt: grant.issuedAt,
        expiresAt: grant.expiresAt,
        permissions: Object.freeze([...new Set(grant.permissions)]),
        version: grant.version,
      });
      const slot: Slot = {
        grant: copied,
        perms: new Set(copied.permissions),
        syncEnabled: opts?.syncEnabled === true,
        retired: false,
      };
      current = slot;
      return Object.freeze({
        scope: copied.scope,
        active: (): boolean => active(slot),
        syncEnabled: (): boolean => active(slot) && slot.syncEnabled,
        setSyncEnabled(enabled: boolean): void {
          if (!active(slot))
            throw new Error('Session scope is retired or expired');
          if (typeof enabled !== 'boolean')
            throw new Error('Invalid sync setting');
          slot.syncEnabled = enabled;
        },
        hasPermission: (permission: string): boolean =>
          active(slot) &&
          typeof permission === 'string' &&
          !!permission.trim() &&
          slot.perms.has(permission),
        matchesScope: (scope: Scope): boolean =>
          active(slot) && sameScope(copied.scope, scope),
        retire(): void {
          slot.retired = true;
          if (current === slot) current = null;
        },
      });
    },
    currentScope(): Scope | null {
      return current && active(current) ? { ...current.grant.scope } : null;
    },
    retireAll(): void {
      if (current) {
        current.retired = true;
        current = null;
      }
    },
  };
}
