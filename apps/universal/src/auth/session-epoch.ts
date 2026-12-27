export type SessionScope = Readonly<{
  epoch: number;
  userId: string | null;
  organizationId: string | null;
}>;

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function validIdentity(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

/** Invalidates late asynchronous results before another account can consume them. */
export class SessionEpoch {
  private value: SessionScope = {
    epoch: 0,
    userId: null,
    organizationId: null,
  };
  private readonly listeners = new Set<() => void>();

  capture(): SessionScope {
    return { ...this.value };
  }

  isCurrent(scope: SessionScope): boolean {
    return (
      scope.epoch === this.value.epoch &&
      scope.userId === this.value.userId &&
      scope.organizationId === this.value.organizationId
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  set(userId: string | null, organizationId: string | null = null): void {
    if (
      (userId !== null && !validIdentity(userId)) ||
      (organizationId !== null && (!userId || !validIdentity(organizationId)))
    )
      throw new Error('Invalid account scope');
    if (
      userId === this.value.userId &&
      organizationId === this.value.organizationId
    )
      return;
    this.replace(userId, organizationId);
  }

  clear(): void {
    this.replace(null, null);
  }

  private replace(userId: string | null, organizationId: string | null) {
    this.value = { epoch: this.value.epoch + 1, userId, organizationId };
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        /* isolate observers */
      }
    }
  }
}
