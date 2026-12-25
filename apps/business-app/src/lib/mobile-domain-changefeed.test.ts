import { describe, expect, it } from 'vitest';
import {
  applyDomainFeedPage,
  buildDomainFeedUrl,
  initialDomainCursor,
  nextSyncBackoffMs,
  parseDomainFeedPage,
} from './mobile-domain-changefeed';

const scope =
  '11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const gen = '33333333-3333-4333-8333-333333333333';
const otherGen = '44444444-4444-4444-8444-444444444444';
const r1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const r2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('mobile domain changefeed client', () => {
  it('builds bounded cursor URLs with and without generation', () => {
    expect(buildDomainFeedUrl(initialDomainCursor('lead'), 999)).toBe(
      '/api/mobile/changes?domain=lead&after=0&limit=500',
    );
    expect(
      buildDomainFeedUrl(
        { domain: 'customer', afterRevision: '12', generation: gen },
        50,
      ),
    ).toBe(
      `/api/mobile/changes?domain=customer&after=12&limit=50&generation=${gen}`,
    );
  });

  it('rejects mismatched scopes, non-monotonic revisions and empty hasMore pages', () => {
    const base = {
      mobileScope: scope,
      complete: true,
      domain: 'lead',
      generation: gen,
      headRevision: '10',
      floorRevision: '0',
      hasMore: false,
      changes: [{ recordId: r1, revision: '5', action: 'upsert' }],
    };
    expect(() =>
      parseDomainFeedPage(
        { ...base, mobileScope: 'x'.repeat(73) },
        scope,
        'lead',
      ),
    ).toThrow();
    expect(() =>
      parseDomainFeedPage({ ...base, domain: 'customer' }, scope, 'lead'),
    ).toThrow();
    expect(() =>
      parseDomainFeedPage(
        {
          ...base,
          changes: [
            { recordId: r1, revision: '5', action: 'upsert' },
            { recordId: r2, revision: '5', action: 'delete' },
          ],
        },
        scope,
        'lead',
      ),
    ).toThrow();
    expect(() =>
      parseDomainFeedPage(
        { ...base, hasMore: true, changes: [] },
        scope,
        'lead',
      ),
    ).toThrow();
  });

  it('advances strictly to the last delta when hasMore, deduplicates by latest action and handles resync', () => {
    const start = initialDomainCursor('quotation');
    const page1 = parseDomainFeedPage(
      {
        mobileScope: scope,
        complete: true,
        domain: 'quotation',
        generation: gen,
        headRevision: '10',
        floorRevision: '0',
        hasMore: true,
        changes: [
          { recordId: r1, revision: '2', action: 'upsert' },
          { recordId: r1, revision: '4', action: 'delete' },
          { recordId: r2, revision: '6', action: 'upsert' },
        ],
      },
      scope,
      'quotation',
    );
    const step1 = applyDomainFeedPage(start, page1);
    expect(step1).toEqual({
      state: 'applied',
      cursor: { domain: 'quotation', afterRevision: '6', generation: gen },
      upserts: [r2],
      deletes: [r1],
      hasMore: true,
    });

    // Final page catches cursor up to headRevision.
    const page2 = parseDomainFeedPage(
      {
        mobileScope: scope,
        complete: true,
        domain: 'quotation',
        generation: gen,
        headRevision: '10',
        floorRevision: '0',
        hasMore: false,
        changes: [{ recordId: r2, revision: '10', action: 'upsert' }],
      },
      scope,
      'quotation',
    );
    const step2 = applyDomainFeedPage(step1.cursor, page2);
    expect(step2.cursor).toEqual({
      domain: 'quotation',
      afterRevision: '10',
      generation: gen,
    });

    // Mid-pagination generation change forces a clean reset.
    const rotated = parseDomainFeedPage(
      {
        mobileScope: scope,
        complete: true,
        domain: 'quotation',
        generation: otherGen,
        headRevision: '1',
        floorRevision: '1',
        hasMore: false,
        changes: [],
      },
      scope,
      'quotation',
    );
    expect(applyDomainFeedPage(step2.cursor, rotated)).toEqual({
      state: 'resync',
      cursor: initialDomainCursor('quotation'),
      upserts: [],
      deletes: [],
      hasMore: false,
    });
  });

  it('bounds exponential backoff with jitter', () => {
    expect(nextSyncBackoffMs(0, 1_000, 300_000, () => 0)).toBe(1_000);
    expect(nextSyncBackoffMs(0, 1_000, 300_000, () => 1)).toBe(1_000);
    expect(nextSyncBackoffMs(3, 1_000, 300_000, () => 0)).toBe(4_000);
    expect(nextSyncBackoffMs(3, 1_000, 300_000, () => 1)).toBe(8_000);
    expect(nextSyncBackoffMs(20, 1_000, 60_000, () => 1)).toBe(60_000);
  });
});
