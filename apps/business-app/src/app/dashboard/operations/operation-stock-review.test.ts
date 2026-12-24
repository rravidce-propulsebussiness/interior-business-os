import { describe, expect, it } from 'vitest';
import {
  operationStockContextSchema,
  operationStockEmptyChoices,
  reviewOperationStock,
} from './operation-stock-model';
import {
  operationStockLink,
  operationStockReviewUrl,
  projectOperationStockReview,
  sameOperationStockAuthority,
} from './operation-stock-review';
import {
  stockIdentity,
  stockIds,
  stockUiId,
  stockValues,
  stockWorkspace,
} from './operation-stock-ui.test-fixtures';

describe('stock review routing and coherent source projection', () => {
  it('binds a command to one explicit scope and one independent creation identity', () => {
    for (const projectId of [stockIds.project, null]) {
      const identity = stockIdentity(
          'stock_transfer',
          stockIds.preparation,
          projectId,
        ),
        url = 'https://local.test' + operationStockLink(identity);
      expect(operationStockReviewUrl(url, identity)).toBe(true);
      for (const suffix of [
        '&project=' + stockIds.project,
        '&scope=company',
        '&draft=' + stockIds.preparation,
        '#original',
        '&id=' + stockIds.created,
      ])
        expect(operationStockReviewUrl(url + suffix, identity)).toBe(false);
      expect(
        operationStockReviewUrl(
          url.replace(stockIds.preparation, stockIds.created),
          identity,
        ),
      ).toBe(false);
    }
  });
  it('admits only the three fixed-row usage actions on an exact project balance route', () => {
    for (const operation of [
      'stock_consumption',
      'stock_scrap',
      'stock_damage',
    ] as const) {
      const identity = stockIdentity(operation),
        base =
          'https://local.test/dashboard/operations/stock?project=' +
          stockIds.project;
      expect(operationStockReviewUrl(base, identity)).toBe(true);
      expect(operationStockReviewUrl(base + '&page=10000', identity)).toBe(
        true,
      );
      for (const suffix of [
        '&page=10001',
        '&page=0',
        '&page=01',
        '&page=',
        '&lot=' + stockIds.lot,
        '&scope=company',
        '&page=2&page=3',
      ])
        expect(operationStockReviewUrl(base + suffix, identity)).toBe(false);
      expect(
        operationStockReviewUrl(base, {
          ...identity,
          operation: 'stock_transfer',
        }),
      ).toBe(false);
      expect(
        operationStockReviewUrl(base, {
          ...identity,
          projectId: stockUiId(90),
        }),
      ).toBe(false);
    }
  });
  it('refreshes shared choices coherently without changing the captured selection after an unrelated insert', () => {
    const before = stockWorkspace(),
      after = structuredClone(before),
      identity = stockIdentity(),
      values = stockValues(identity, before),
      captured = reviewOperationStock(before, identity, values);
    const original = after.choices.lots![0]!,
      added = structuredClone(original);
    added.proof.id = stockUiId(91);
    added.body.record.id = added.proof.id;
    added.body.record.label = 'Unrelated stock lot';
    after.choices.lots!.push(added);
    operationStockContextSchema.parse(after);
    const projected = projectOperationStockReview(before, after, identity)!;
    expect(projected.choices.lots).toHaveLength(2);
    expect(reviewOperationStock(projected, identity, values)).toEqual(captured);
    expect(before.choices.lots).toHaveLength(1);
    expect(projected).not.toBe(after);
    expect(
      sameOperationStockAuthority(
        { props: { stockWorkspace: before } },
        { props: { stockWorkspace: after } },
        identity,
      ),
    ).toBe(true);
  });
  it('rejects actor/scope and authoring expansions while retaining independently readable incomplete contexts', () => {
    const before = stockWorkspace(),
      identity = stockIdentity(),
      noWrite = structuredClone(before);
    noWrite.bases[0]!.canCreate = false;
    expect(projectOperationStockReview(noWrite, before, identity)).toBeNull();
    const noAreas = structuredClone(before);
    noAreas.choices.areas = null;
    expect(projectOperationStockReview(noAreas, before, identity)).toBeNull();
    expect(
      projectOperationStockReview(
        before,
        { ...before, actorId: stockUiId(92) },
        identity,
      ),
    ).toBeNull();
    expect(
      projectOperationStockReview(before, stockWorkspace(null), identity),
    ).toBeNull();
    const incomplete = {
      ...before,
      access: {
        schemaVersion: 1 as const,
        complete: false,
        view: true,
        submit: false,
      },
      authorityContext: null,
      bases: [],
      choices: operationStockEmptyChoices(),
      reason: 'Current source is incomplete.',
    };
    expect(projectOperationStockReview(before, incomplete, identity)).toEqual(
      incomplete,
    );
    expect(
      projectOperationStockReview(incomplete, before, identity),
    ).toBeNull();
    expect(
      projectOperationStockReview(
        before,
        { ...incomplete, access: { ...incomplete.access, view: false } },
        identity,
      ),
    ).toBeNull();
  });
});
