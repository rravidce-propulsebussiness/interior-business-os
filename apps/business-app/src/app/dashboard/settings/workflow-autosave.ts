/**
 * Serialises writes for each industry and preserves edits made while a save is
 * in flight. A newer revision is saved only after the previous request settles,
 * so an older server response cannot overwrite newer changes.
 */
export type AutosaveStatus = {
  phase: 'saved' | 'pending' | 'saving' | 'error';
  message?: string;
};

export function createWorkflowAutosave<T>({
  initial,
  validate,
  persist,
  onStatus,
  onCommitted,
  delayMs = 700,
  localPreparation = false,
}: {
  initial: Record<string, T>;
  validate: (rows: T) => string | null;
  persist: (
    industry: string,
    rows: T,
  ) => Promise<{ ok: boolean; rows?: T; message?: string }>;
  onStatus: (industry: string, status: AutosaveStatus) => void;
  onCommitted: (industry: string, rows: T) => void;
  delayMs?: number;
  /** Persist unfinished local edits without debounce or cloud validation. */
  localPreparation?: boolean;
}) {
  const drafts = new Map<string, T>(Object.entries(initial));
  const confirmed = new Map<string, T>(Object.entries(initial));
  const versions = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const inflight = new Set<string>();
  const unconfirmed = new Map<string, number>();
  const deferred = new Map<string, { status: AutosaveStatus; rows?: T }>();
  let disposed = false;

  const changed = (industry: string) =>
    drafts.has(industry) &&
    (unconfirmed.has(industry) ||
      !confirmed.has(industry) ||
      JSON.stringify(drafts.get(industry)) !==
        JSON.stringify(confirmed.get(industry)));

  // Hidden React Activity screens clean up effects without discarding the
  // controller. Record acknowledgments even then; defer only UI callbacks.
  const report = (industry: string, status: AutosaveStatus, rows?: T) => {
    if (disposed) {
      deferred.set(
        industry,
        rows === undefined ? { status } : { status, rows },
      );
      return;
    }
    if (rows !== undefined) onCommitted(industry, rows);
    onStatus(industry, status);
  };

  const retainedStatus = (rows: T): AutosaveStatus => {
    const issue = validate(rows);
    return issue
      ? { phase: 'error', message: 'Saved on phone. ' + issue }
      : { phase: 'saved', message: 'Saved on phone' };
  };

  const cancel = (industry: string) => {
    const timer = timers.get(industry);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(industry);
  };

  const schedule = (industry: string, delay: number) => {
    if (disposed) return;
    cancel(industry);
    timers.set(
      industry,
      setTimeout(() => {
        timers.delete(industry);
        void flush(industry);
      }, delay),
    );
  };

  const change = (industry: string, rows: T, delay = delayMs) => {
    if (disposed) return;
    drafts.set(industry, rows);
    versions.set(industry, (versions.get(industry) ?? 0) + 1);
    cancel(industry);
    if (!changed(industry) && !inflight.has(industry)) {
      onStatus(
        industry,
        localPreparation ? retainedStatus(rows) : { phase: 'saved' },
      );
      return;
    }
    onStatus(industry, { phase: 'pending' });
    if (!inflight.has(industry)) {
      if (localPreparation) void flush(industry);
      else schedule(industry, delay);
    }
  };

  const flush = async (industry: string): Promise<void> => {
    cancel(industry);
    if (
      (disposed && !localPreparation) ||
      inflight.has(industry) ||
      !changed(industry)
    )
      return;
    const rows = drafts.get(industry);
    if (rows === undefined) return;
    const issue = validate(rows);
    if (issue && !localPreparation) {
      onStatus(industry, { phase: 'error', message: issue });
      return;
    }
    const revision = versions.get(industry) ?? 0;
    inflight.add(industry);
    report(industry, { phase: 'saving' });
    const failed = (message: string) => {
      unconfirmed.set(industry, revision);
      report(
        industry,
        versions.get(industry) === revision
          ? { phase: 'error', message }
          : { phase: 'pending' },
      );
    };
    try {
      const result = await persist(industry, rows);
      if (result.ok) {
        const saved = result.rows ?? rows;
        unconfirmed.delete(industry);
        confirmed.set(industry, saved);
        if (versions.get(industry) === revision || !changed(industry)) {
          drafts.set(industry, saved);
          report(
            industry,
            localPreparation
              ? retainedStatus(saved)
              : {
                  phase: 'saved',
                  ...(result.message === 'Saved on phone'
                    ? { message: result.message }
                    : {}),
                },
            saved,
          );
        } else {
          report(industry, { phase: 'pending' });
        }
      } else {
        failed(result.message ?? 'Could not save workflow changes.');
      }
    } catch {
      failed('Connection problem. Retry saving your changes.');
    } finally {
      inflight.delete(industry);
      // Never send concurrent writes to the same industry.
      const newer = versions.get(industry) !== revision;
      if (newer && changed(industry)) {
        if (localPreparation) void flush(industry);
        else if (!disposed) schedule(industry, 0);
      }
    }
  };

  const dispose = () => {
    disposed = true;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  };
  // React Strict Mode replays effects in development; the controller must be
  // usable again after that effect cleanup without losing queued edits.
  const activate = () => {
    disposed = false;
    for (const industry of drafts.keys()) {
      const settled = deferred.get(industry);
      deferred.delete(industry);
      if (settled) report(industry, settled.status, settled.rows);
      if (
        changed(industry) &&
        !inflight.has(industry) &&
        unconfirmed.get(industry) !== versions.get(industry)
      ) {
        if (localPreparation) void flush(industry);
        else schedule(industry, delayMs);
      }
    }
  };

  return {
    activate,
    change,
    flush,
    restore: (industry: string, rows: T) => {
      if (
        versions.has(industry) ||
        inflight.has(industry) ||
        (!localPreparation && validate(rows))
      )
        return;
      confirmed.set(industry, rows);
      drafts.set(industry, rows);
      onCommitted(industry, rows);
      onStatus(industry, retainedStatus(rows));
    },
    getDraft: (industry: string) => drafts.get(industry),
    hasPending: () =>
      [...drafts.keys()].some((industry) => changed(industry)) ||
      inflight.size > 0,
    dispose,
  };
}
