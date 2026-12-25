import { z } from 'zod';

export const MOBILE_FEED_DOMAINS = [
  'lead',
  'quotation',
  'customer',
  'project',
  'invoice',
  'payment',
] as const;
export type MobileFeedDomain = (typeof MOBILE_FEED_DOMAINS)[number];

const domainSchema = z.enum(MOBILE_FEED_DOMAINS);
const revisionString = z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/);
const positiveRevisionString = z.string().regex(/^[1-9][0-9]{0,18}$/);
const uuidSchema = z.uuid();

export const domainFeedPageSchema = z
  .object({
    mobileScope: z.string().length(73),
    complete: z.boolean(),
    domain: domainSchema,
    generation: uuidSchema.nullable(),
    headRevision: revisionString,
    floorRevision: revisionString,
    hasMore: z.boolean(),
    changes: z.array(
      z
        .object({
          recordId: uuidSchema,
          revision: positiveRevisionString,
          action: z.enum(['upsert', 'delete']),
        })
        .strict(),
    ),
  })
  .strict();

export type DomainFeedPage = z.infer<typeof domainFeedPageSchema>;
export type DomainFeedDelta = DomainFeedPage['changes'][number];

export type DomainFeedCursor = Readonly<{
  domain: MobileFeedDomain;
  afterRevision: string;
  generation: string | null;
}>;

export type DomainFeedStep = Readonly<{
  state: 'applied' | 'resync';
  cursor: DomainFeedCursor;
  upserts: readonly string[];
  deletes: readonly string[];
  hasMore: boolean;
}>;

export function initialDomainCursor(
  domain: MobileFeedDomain,
): DomainFeedCursor {
  return { domain, afterRevision: '0', generation: null };
}

export function buildDomainFeedUrl(
  cursor: DomainFeedCursor,
  limit = 200,
): string {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 500);
  const params = new URLSearchParams({
    domain: cursor.domain,
    after: cursor.afterRevision,
    limit: String(safeLimit),
  });
  if (cursor.generation) params.set('generation', cursor.generation);
  return '/api/mobile/changes?' + params.toString();
}

export function parseDomainFeedPage(
  raw: unknown,
  expectedScope: string,
  expectedDomain: MobileFeedDomain,
): DomainFeedPage {
  const page = domainFeedPageSchema.parse(raw);
  if (page.mobileScope !== expectedScope || page.domain !== expectedDomain)
    throw new Error('Unexpected domain feed scope or domain.');
  let previous = -1n;
  for (const delta of page.changes) {
    const rev = BigInt(delta.revision);
    if (rev <= previous)
      throw new Error('Domain feed revisions must strictly increase.');
    previous = rev;
  }
  const head = BigInt(page.headRevision);
  if (previous > head)
    throw new Error('Domain feed revision exceeded headRevision.');
  if (page.hasMore && page.changes.length === 0)
    throw new Error('Domain feed indicated more pages without any delta.');
  return page;
}

/**
 * Applies one validated /api/mobile/changes page to a persistent cursor.
 * Never skips a revision on paginated responses and forces a clean resync
 * whenever the server signals incomplete history or a rotated generation.
 */
export function applyDomainFeedPage(
  cursor: DomainFeedCursor,
  page: DomainFeedPage,
): DomainFeedStep {
  if (
    !page.complete ||
    !page.generation ||
    (cursor.generation !== null && cursor.generation !== page.generation)
  ) {
    return {
      state: 'resync',
      cursor: initialDomainCursor(page.domain),
      upserts: [],
      deletes: [],
      hasMore: false,
    };
  }
  const latest = new Map<string, 'upsert' | 'delete'>();
  for (const change of page.changes) {
    latest.set(change.recordId, change.action);
  }
  const upserts: string[] = [];
  const deletes: string[] = [];
  for (const [recordId, action] of latest) {
    if (action === 'delete') deletes.push(recordId);
    else upserts.push(recordId);
  }
  const nextRevision = page.hasMore
    ? page.changes[page.changes.length - 1]!.revision
    : page.headRevision;
  const cursorAfter = BigInt(cursor.afterRevision);
  const resolved =
    BigInt(nextRevision) >= cursorAfter ? nextRevision : cursor.afterRevision;
  return {
    state: 'applied',
    cursor: {
      domain: page.domain,
      afterRevision: resolved,
      generation: page.generation,
    },
    upserts,
    deletes,
    hasMore: page.hasMore,
  };
}

/** Bounded exponential backoff with jitter for reconnect/retry scheduling. */
export function nextSyncBackoffMs(
  attempt: number,
  baseMs = 1_000,
  maxMs = 300_000,
  random = Math.random,
): number {
  const safeAttempt = Math.max(0, Math.min(Math.trunc(attempt), 20));
  const ceiling = Math.min(maxMs, baseMs * 2 ** safeAttempt);
  const sample = Math.min(1, Math.max(0, random()));
  return Math.max(baseMs, Math.round(ceiling * (0.5 + 0.5 * sample)));
}
