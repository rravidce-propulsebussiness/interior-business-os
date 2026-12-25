type Delivery = (online: () => boolean) => Promise<'queued' | 'done'>;
type Job = { deliver: Delivery; attempted: number };

/**
 * A foreground, activation-scoped trigger for the existing canonical worker.
 * Never discovers drafts, grants authority, reads receipts or creates originals.
 * Jobs are registered only after explicit durable offline submission.
 */
export class ForegroundSubmissionScheduler {
  private readonly jobs = new Map<string, Job>();
  private enabled = false;
  private closed = false;
  private epoch = 0;
  private running: Promise<void> | null = null;

  configure(available: boolean): void {
    if (this.closed || available === this.enabled) return;
    this.enabled = available;
    this.epoch++;
    this.schedule();
  }

  register(id: string, deliver: Delivery): void {
    if (this.closed || !id) return;
    // Preserve the attempt fence if a repeated local submit registers the ID.
    const previous = this.jobs.get(id);
    this.jobs.set(id, { deliver, attempted: previous?.attempted ?? -1 });
    this.schedule();
  }

  private schedule(): void {
    if (
      this.closed ||
      !this.enabled ||
      this.running ||
      ![...this.jobs.values()].some((job) => job.attempted !== this.epoch)
    )
      return;
    const epoch = this.epoch;
    const online = () =>
      !this.closed && this.enabled && this.epoch === epoch;
    const pending = Promise.resolve().then(async () => {
      while (online()) {
        const next = [...this.jobs.entries()].find(
          ([, job]) => job.attempted !== epoch,
        );
        if (!next) return;
        const [id, job] = next;
        job.attempted = epoch;
        try {
          const outcome = await job.deliver(online);
          if (outcome === 'done' && this.jobs.get(id) === job)
            this.jobs.delete(id);
        } catch {
          // Existing durable state remains authoritative. No tight retry loop.
          // A later explicit enable/reconnect can try the still-queued ID.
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
    await this.running;
  }

  close(): void {
    this.closed = true;
    this.enabled = false;
    this.epoch++;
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
