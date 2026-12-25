export type Scope = Readonly<{
  userId: string;
  organizationId: string;
}>;

export type Command = Readonly<{
  scope: Scope;
  id: string;
  operation: string;
  // Serialized, immutable original. Never rebuild it from an edited form.
  body: string;
}>;

export type State =
  | 'queued'
  | 'sending'
  | 'unknown'
  | 'confirmed'
  | 'rejected'
  | 'cancelled';

export type Entry = Command &
  Readonly<{
    state: State;
    attempts: number;
    nextAttemptAt: number;
    receipt: string | null;
  }>;

export type ExactReceipt = Command & Readonly<{ receipt: string }>;

export function sameScope(a: Scope, b: Scope): boolean {
  return a.userId === b.userId && a.organizationId === b.organizationId;
}

export function sameOriginal(a: Command, b: Command): boolean {
  return (
    sameScope(a.scope, b.scope) &&
    a.id === b.id &&
    a.operation === b.operation &&
    a.body === b.body
  );
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function newEntry(command: Command): Entry {
  if (
    !uuid.test(command.scope.userId) ||
    !uuid.test(command.scope.organizationId) ||
    !uuid.test(command.id) ||
    !/^[a-z][a-z0-9_]{0,79}$/.test(command.operation) ||
    !command.body.length
  ) {
    throw new Error('Invalid command identity');
  }
  JSON.parse(command.body);
  return {
    ...command,
    scope: { ...command.scope },
    state: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    receipt: null,
  };
}

export function claim(entry: Entry, scope: Scope, now: number): Entry {
  if (
    !sameScope(entry.scope, scope) ||
    entry.state !== 'queued' ||
    !Number.isSafeInteger(now) ||
    now < entry.nextAttemptAt
  ) {
    throw new Error('Command is not eligible for dispatch');
  }
  return { ...entry, state: 'sending', attempts: entry.attempts + 1 };
}

// On process death or an uncertain response, do not replay automatically.
export function holdUnknown(entry: Entry): Entry {
  if (entry.state !== 'sending') throw new Error('Command is not sending');
  return { ...entry, state: 'unknown' };
}

// Use only after the canonical server proves the original did not commit.
// Transport errors, timeouts and an absent receipt are NOT such proof.
export function retryProvenUncommitted(entry: Entry, now: number): Entry {
  if (
    entry.state !== 'sending' ||
    !Number.isSafeInteger(now) ||
    now < 0
  ) {
    throw new Error('Command is not eligible for retry');
  }
  const delay = Math.min(300_000, 1_000 * 2 ** Math.min(entry.attempts, 8));
  if (!Number.isSafeInteger(now + delay)) throw new Error('Invalid retry time');
  return { ...entry, state: 'queued', nextAttemptAt: now + delay };
}

export function cancelUndispatched(entry: Entry): Entry {
  if (entry.state !== 'queued' || entry.attempts !== 0) {
    throw new Error('Cannot prove command was never dispatched');
  }
  return { ...entry, state: 'cancelled' };
}

export function confirm(entry: Entry, exact: ExactReceipt): Entry {
  if (!sameOriginal(entry, exact) || !exact.receipt.length) {
    throw new Error('Receipt does not match original');
  }
  if (entry.state === 'confirmed' && entry.receipt === exact.receipt) {
    return entry;
  }
  if (entry.state !== 'sending' && entry.state !== 'unknown') {
    throw new Error('Command cannot be confirmed');
  }
  return { ...entry, state: 'confirmed', receipt: exact.receipt };
}

// This is only a local access gate. The server must authorize every delivery.
export type VerifiedLease = Readonly<{
  scope: Scope;
  issuedAt: number;
  expiresAt: number;
  permissions: readonly string[];
}>;

export function permits(
  lease: VerifiedLease | null,
  scope: Scope,
  permission: string,
  now: number,
): boolean {
  return (
    lease !== null &&
    sameScope(lease.scope, scope) &&
    Number.isSafeInteger(now) &&
    Number.isSafeInteger(lease.issuedAt) &&
    Number.isSafeInteger(lease.expiresAt) &&
    lease.issuedAt <= now &&
    now < lease.expiresAt &&
    lease.permissions.includes(permission)
  );
}
