import { sameOriginal, type Command, type Entry } from './outbox.ts';

type DeliveryResult = 'queued' | 'done' | Readonly<{ retryAt: number }>;
type Delivery = (online: () => boolean) => Promise<DeliveryResult>;
type Job = { deliver: Delivery; attempted: number; retryAt: number | null };
type Timing = {
  now(): number;
  schedule(callback: () => void, delay: number): () => void;
};
const realTiming: Timing = {
  now: Date.now,
  schedule(callback, delay) {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
};

/**
 * One foreground activation-scoped trigger for the existing canonical worker.
 * Only explicitly submitted, durable originals are registered. A queued result
 * without a known future eligibility deadline waits for a new connection epoch.
 */
export class ForegroundSubmissionScheduler {
  private readonly jobs = new Map<string, Job>();
  private enabled = false;
  private closed = false;
  private epoch = 0;
  private running: Promise<void> | null = null;
  private cancelTimer: (() => void) | null = null;
  private timerGeneration = 0;

  private readonly timing: Timing;

  constructor(timing: Timing = realTiming) {
    this.timing = timing;
  }

  configure(available: boolean): void {
    if (this.closed || available === this.enabled) return;
    this.enabled = available;
    this.epoch++;
    this.stopTimer();
    this.schedule();
  }

  register(id: string, deliver: Delivery): void {
    if (this.closed || !id) return;
    const previous = this.jobs.get(id);
    this.jobs.set(id, {
      deliver,
      attempted: previous?.attempted ?? -1,
      retryAt: previous?.retryAt ?? null,
    });
    this.schedule();
  }

  private stopTimer() {
    this.timerGeneration++;
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  private eligible(job: Job, epoch: number) {
    return job.retryAt !== null
      ? job.retryAt <= this.timing.now()
      : job.attempted !== epoch;
  }

  private schedule(): void {
    this.stopTimer();
    if (this.closed || !this.enabled || this.running) return;
    const epoch = this.epoch;
    if (![...this.jobs.values()].some((job) => this.eligible(job, epoch))) {
      let earliest = Infinity;
      for (const job of this.jobs.values())
        if (job.retryAt !== null) earliest = Math.min(earliest, job.retryAt);
      if (Number.isFinite(earliest)) {
        const generation = this.timerGeneration;
        this.cancelTimer = this.timing.schedule(
          () => {
            if (generation !== this.timerGeneration) return;
            this.cancelTimer = null;
            this.schedule();
          },
          Math.max(1, Math.min(300_000, earliest - this.timing.now())),
        );
      }
      return;
    }
    const online = () => !this.closed && this.enabled && this.epoch === epoch;
    const pending = Promise.resolve().then(async () => {
      while (online()) {
        const next = [...this.jobs.entries()].find(([, job]) =>
          this.eligible(job, epoch),
        );
        if (!next) return;
        const [id, job] = next;
        job.attempted = epoch;
        job.retryAt = null;
        try {
          const outcome = await job.deliver(online);
          const current = this.jobs.get(id);
          if (!current) continue;
          if (outcome === 'done') {
            // A superseded callback may have retired without delivering.
            // Leave the replacement registered for the next epoch.
            if (current === job) this.jobs.delete(id);
          } else if (
            typeof outcome === 'object' &&
            Number.isSafeInteger(outcome.retryAt) &&
            outcome.retryAt >= 0
          ) {
            // Busy is not a network retry. Canonical backoff is supplied only
            // after reading the exact queued entry. Never spin on stale time.
            // A registration can be replaced while this attempt is pending.
            // Keep the deadline for the same ID, not just the old callback.
            current.retryAt = Math.max(
              this.timing.now() + 250,
              outcome.retryAt,
            );
          }
        } catch {
          // No guessed receipt or automatic replay of uncertain work.
          // Failed/unclassified work waits for another availability epoch.
        }
      }
    });
    this.running = pending;
    void pending.finally(() => {
      if (this.running === pending) this.running = null;
      this.schedule();
    });
  }

  async settle(): Promise<void> {
    // Reconfiguration can enqueue another drain before the first one settles.
    while (this.running) await this.running;
  }

  close(): void {
    this.closed = true;
    this.enabled = false;
    this.epoch++;
    this.stopTimer();
    this.jobs.clear();
  }
}

const schedulers = new WeakMap<object, ForegroundSubmissionScheduler>();
export function foregroundSubmissions(store: object) {
  let scheduler = schedulers.get(store);
  if (!scheduler) {
    scheduler = new ForegroundSubmissionScheduler();
    schedulers.set(store, scheduler);
  }
  return scheduler;
}

type QueuedSubmissionOptions = Readonly<{
  current(): boolean;
  busy(): boolean;
  now(): number;
  getEntry(id: string): Promise<Entry | null>;
  deliver(
    online: () => boolean,
  ): Promise<Readonly<{ id: string; state: string }> | null>;
}>;

/** Register only an exact, durable queued original under its live editor grant.
 * A recovered editor may register it after fresh admission; a draft or an
 * attempted/unknown command can never become an automatic send. */
export function registerQueuedSubmission(
  store: object,
  original: Command,
  options: QueuedSubmissionOptions,
): void {
  foregroundSubmissions(store).register(original.id, async (online) => {
    if (!online()) return 'queued';
    try {
      if (!options.current()) return 'done';
    } catch {
      return 'done';
    }
    if (options.busy()) return { retryAt: Date.now() + 1000 };
    const entry = await options.getEntry(original.id);
    if (
      !options.current() ||
      !entry ||
      !sameOriginal(entry, original) ||
      entry.state !== 'queued'
    )
      return 'done';
    if (entry.nextAttemptAt > options.now())
      return { retryAt: entry.nextAttemptAt };
    if (!online()) return 'queued';
    if (options.busy()) return { retryAt: Date.now() + 1000 };
    const result = await options.deliver(online);
    if (!result || result.id !== original.id || result.state !== 'queued')
      return 'done';
    const latest = await options.getEntry(original.id);
    if (!options.current()) return 'done';
    if (latest && sameOriginal(latest, original) && latest.state === 'queued') {
      if (latest.nextAttemptAt > options.now())
        return { retryAt: latest.nextAttemptAt };
      if (options.busy()) return { retryAt: Date.now() + 1000 };
    }
    return 'queued';
  });
}
