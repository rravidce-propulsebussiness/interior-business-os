export const TEMPORARY_EXPORT_GRACE_MS = 15 * 60_000;
export const TEMPORARY_EXPORT_HELD = 'v1:held\n';
export const TEMPORARY_EXPORT_ROOT = 'business-os-v3-exports';
export const MAX_EXPORT_NAMESPACES_PER_PASS = 16;
export const MAX_EXPORT_ENTRIES_PER_NAMESPACE = 16;
const MAX_PROTECTED_EXPORTS = 64;

const namespacePattern = /^[a-f0-9]{64}$/i;
const filePattern =
  /^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}\.(pdf|jpg|png|webp|heic|heif|txt|csv|xls|xlsx|doc|docx)$/;

export type TemporaryExportMaintenance = Readonly<{
  refresh(): void;
  close(): void;
}>;

export function isTemporaryExportNamespace(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 64 &&
    namespacePattern.test(value)
  );
}

export function isTemporaryExportName(value: unknown): value is string {
  return typeof value === 'string' && filePattern.exec(value)?.[0] === value;
}

function validClock(value: number): boolean {
  return (
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER - TEMPORARY_EXPORT_GRACE_MS
  );
}

export function temporaryExportDeadline(now: number): string {
  if (!validClock(now))
    throw new Error('Export retention clock is unavailable');
  return 'v1:until:' + (now + TEMPORARY_EXPORT_GRACE_MS) + '\n';
}

function deadline(record: string | null): number | null {
  if (typeof record !== 'string' || record.length > 64) return null;
  const match = /^v1:until:([0-9]{1,16})\n$/.exec(record);
  if (!match || match[0] !== record) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) && value >= 0 && String(value) === match[1]
    ? value
    : null;
}

export function temporaryExportDecision(input: {
  now: number;
  retention: string | null;
  protected: boolean;
}): 'keep' | 'adopt' | 'remove' {
  const { now, retention } = input;
  if (input.protected || !validClock(now)) return 'keep';
  const until = deadline(retention);
  // A malformed, held or implausibly future marker receives one persisted
  // grace window. File timestamps cannot extend that window indefinitely.
  if (until === null || until > now + TEMPORARY_EXPORT_GRACE_MS) return 'adopt';
  return now >= until ? 'remove' : 'keep';
}

export type TemporaryExportResource = Readonly<{
  key: string;
  prepare(): Promise<void>;
  check(): void;
  retain(record: string): void;
  discard(): void;
}>;

export function createTemporaryExportResource(
  options: {
    key: string;
    check(): void;
    artifact: {
      create(): void;
      write(bytes: Uint8Array): Promise<void>;
      createMarker(): void;
      writeMarker(record: string): void;
      remove(): void;
      removeMarker(): void;
    };
  },
  bytes: Uint8Array | null,
): TemporaryExportResource {
  let created = false;
  let markerCreated = false;
  return {
    key: options.key,
    async prepare() {
      try {
        if (bytes === null)
          throw new Error('Temporary export preparation was already consumed');
        options.check();
        options.artifact.create();
        created = true;
        await options.artifact.write(bytes);
        options.check();
        options.artifact.createMarker();
        markerCreated = true;
        options.artifact.writeMarker(TEMPORARY_EXPORT_HELD);
      } finally {
        // A handoff lease must not retain a second plaintext copy in memory.
        bytes = null;
      }
    },
    check: options.check,
    retain(record) {
      if (!markerCreated) throw new Error('Export retention is unavailable');
      options.artifact.writeMarker(record);
    },
    discard() {
      if (created) {
        options.artifact.remove();
        created = false;
      }
      if (markerCreated) {
        options.artifact.removeMarker();
        markerCreated = false;
      }
    },
  };
}

export function createTemporaryExportRegistry(options: {
  now(): number;
  elapsed(): number;
  schedule(callback: () => void, delay: number): void;
}) {
  type Lease = {
    resource: TemporaryExportResource;
    settled: boolean;
    expiresAt: number | null;
  };
  const protectedExports = new Map<string, Lease>();

  function elapsedNow(): number | null {
    try {
      const now = options.elapsed();
      return Number.isFinite(now) &&
        now >= 0 &&
        now <= Number.MAX_SAFE_INTEGER - TEMPORARY_EXPORT_GRACE_MS
        ? now
        : null;
    } catch {
      return null;
    }
  }

  function discard(lease: Lease): void {
    if (protectedExports.get(lease.resource.key) !== lease) return;
    protectedExports.delete(lease.resource.key);
    try {
      lease.resource.discard();
    } catch {
      // Only reserved cache cleanup failed; a later sweep can retry.
    }
  }

  function isProtected(key: string): boolean {
    const lease = protectedExports.get(key);
    if (!lease) return false;
    if (!lease.settled) return true;
    const now = elapsedNow();
    if (now === null) return true;
    if (lease.expiresAt === null) {
      lease.expiresAt = now + TEMPORARY_EXPORT_GRACE_MS;
      return true;
    }
    if (now < lease.expiresAt) return true;
    discard(lease);
    return false;
  }

  return {
    isProtected,
    async use(
      resource: TemporaryExportResource,
      callback: () => Promise<void>,
    ): Promise<void> {
      // A failed timer must not permanently consume a settled lease slot.
      for (const key of [...protectedExports.keys()]) isProtected(key);
      const parts = resource.key.split('/');
      if (
        parts.length !== 2 ||
        !isTemporaryExportNamespace(parts[0]) ||
        !isTemporaryExportName(parts[1]) ||
        protectedExports.has(resource.key) ||
        protectedExports.size >= MAX_PROTECTED_EXPORTS
      )
        throw new Error('Temporary export admission is unavailable');
      const lease: Lease = { resource, settled: false, expiresAt: null };
      protectedExports.set(resource.key, lease);
      let handedOff = false;
      try {
        await resource.prepare();
        resource.check();
        handedOff = true;
        await callback();
      } finally {
        if (!handedOff) {
          discard(lease);
        } else {
          lease.settled = true;
          const now = elapsedNow();
          lease.expiresAt =
            now === null ? null : now + TEMPORARY_EXPORT_GRACE_MS;
          try {
            resource.retain(temporaryExportDeadline(options.now()));
          } catch {
            // A held/invalid marker receives a fresh grace period after restart.
          }
          try {
            options.schedule(() => {
              // A late callback cannot retire a newer lease with the same key.
              if (protectedExports.get(resource.key) === lease)
                isProtected(resource.key);
            }, TEMPORARY_EXPORT_GRACE_MS);
          } catch {
            // Foreground scans and later admissions also expire settled leases.
          }
        }
      }
    },
  };
}

export type TemporaryExportStorage = Readonly<{
  namespaces(): readonly string[];
  entries(namespace: string): readonly string[];
  inspect(namespace: string, name: string): { retention: string | null } | null;
  isProtected(key: string): boolean;
  adopt(namespace: string, name: string, record: string): void;
  remove(namespace: string, name: string): void;
}>;
export type TemporaryExportCursor = {
  namespace: number;
  round: number;
};

export async function sweepTemporaryExports(options: {
  storage: TemporaryExportStorage;
  cursor: TemporaryExportCursor;
  now(): number;
  cancelled(): boolean;
  yieldControl(): Promise<void>;
}) {
  const result = {
    namespaces: 0,
    entries: 0,
    adopted: 0,
    removed: 0,
    failures: 0,
    cancelled: false,
    limited: false,
  };
  const { storage, cursor } = options;
  if (options.cancelled()) return { ...result, cancelled: true };
  let namespaces: readonly string[];
  try {
    namespaces = storage.namespaces().filter(isTemporaryExportNamespace).sort();
  } catch {
    return { ...result, failures: 1 };
  }
  const count = Math.min(namespaces.length, MAX_EXPORT_NAMESPACES_PER_PASS);
  result.limited = namespaces.length > count;
  for (let visited = 0; visited < count; visited++) {
    if (options.cancelled()) return { ...result, cancelled: true };
    const namespace = namespaces[cursor.namespace % namespaces.length];
    const round = cursor.round;
    cursor.namespace = (cursor.namespace + 1) % namespaces.length;
    if (cursor.namespace === 0)
      cursor.round = round === Number.MAX_SAFE_INTEGER ? 0 : round + 1;
    result.namespaces++;
    if (!isTemporaryExportNamespace(namespace)) continue;
    try {
      // Paired markers and unknown files do not consume the payload budget.
      const entries = storage
        .entries(namespace)
        .filter(isTemporaryExportName)
        .sort();
      const limit = Math.min(entries.length, MAX_EXPORT_ENTRIES_PER_NAMESPACE);
      result.limited ||= entries.length > limit;
      const chunks = Math.ceil(
        entries.length / MAX_EXPORT_ENTRIES_PER_NAMESPACE,
      );
      let next =
        chunks === 0 ? 0 : (round % chunks) * MAX_EXPORT_ENTRIES_PER_NAMESPACE;
      for (let scanned = 0; scanned < limit; scanned++) {
        if (options.cancelled()) return { ...result, cancelled: true };
        const name = entries[next % entries.length];
        next = (next + 1) % entries.length;
        result.entries++;
        if (!isTemporaryExportName(name)) continue;
        const key = namespace + '/' + name;
        try {
          if (storage.isProtected(key)) continue;
          const metadata = storage.inspect(namespace, name);
          if (!metadata) continue;
          const now = options.now();
          const decision = temporaryExportDecision({
            ...metadata,
            now,
            protected: storage.isProtected(key),
          });
          if (options.cancelled()) return { ...result, cancelled: true };
          if (storage.isProtected(key)) continue;
          if (decision === 'adopt') {
            storage.adopt(namespace, name, temporaryExportDeadline(now));
            result.adopted++;
          } else if (decision === 'remove') {
            storage.remove(namespace, name);
            result.removed++;
          }
        } catch {
          result.failures++;
        }
      }
    } catch {
      result.failures++;
    }
    await options.yieldControl();
  }
  return { ...result, cancelled: options.cancelled() };
}
