import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  operationStockCanonicalInput,
  operationStockOriginalSchema,
} from './operation-stock-command';
import { newOperationStockForm } from './operation-stock-form';
import {
  composeOperationStockSource,
  operationStockContextSchema,
  operationStockDocumentDigest,
  operationStockOriginalSourceSchema,
  operationStockReceiptMatches,
  operationStockSubmission,
  reviewOperationStock,
  validateOperationStockSubmission,
} from './operation-stock-model';
import {
  OPERATION_STOCK_ACTIONS,
  OPERATION_STOCK_COMPANY_ACTIONS,
} from './operation-stock-types';
import {
  stockContext,
  stockDocumentCommitment,
  stockDocumentWitness,
  stockIds,
  stockPreparation,
  stockReceiptFor,
} from './operation-stock.test-fixtures';

describe('retained stock sources and exact public effects', () => {
  it.each(OPERATION_STOCK_ACTIONS)(
    'matches canonical shape and captured effects for %s',
    async (operation) => {
      const p = stockPreparation(operation),
        receipt = stockReceiptFor(p.command, p.source);
      expect(validateOperationStockSubmission(p.command, p.source)).toEqual(
        p.command,
      );
      expect(
        await operationStockReceiptMatches(
          receipt,
          p.command,
          stockIds.submission,
          p.source,
        ),
      ).toBe(true);
      expect(
        await operationStockReceiptMatches(
          receipt,
          p.command,
          stockIds.submission,
        ),
      ).toBe(true);
      const wrong = structuredClone(receipt);
      wrong.result.record.reason = 'A different valid reason';
      expect(
        await operationStockReceiptMatches(
          wrong,
          p.command,
          stockIds.submission,
          p.source,
        ),
      ).toBe(false);
    },
  );
  it.each(OPERATION_STOCK_COMPANY_ACTIONS)(
    'keeps actual company null scope for %s',
    async (operation) => {
      const p = stockPreparation(operation, null),
        receipt = stockReceiptFor(p.command, p.source);
      expect(p.command.projectId).toBeNull();
      expect(
        await operationStockReceiptMatches(
          receipt,
          p.command,
          stockIds.submission,
          p.source,
        ),
      ).toBe(true);
    },
  );
  it('uses the exact standard document witness bytes for both scopes', async () => {
    for (const project of [stockIds.project, null])
      expect(
        await operationStockDocumentDigest(stockDocumentWitness(project)),
      ).toBe(stockDocumentCommitment(project).sha256);
  });
  it('retains unfinished preparation with no selected proof', () => {
    const c = stockContext(),
      identity = {
        operation: 'stock_transfer' as const,
        projectId: c.projectId,
        mode: 'creation' as const,
        recordId: stockIds.preparation,
      };
    const raw = newOperationStockForm(identity.operation, c.projectId);
    raw.reason = '\ud800\u0000';
    const review = reviewOperationStock(c, identity, raw);
    expect(review).not.toBeNull();
    expect(review?.fragments.lot).toBeNull();
    expect(composeOperationStockSource(review, raw)).toBeNull();
    expect(() => operationStockSubmission(identity, raw, review)).toThrow();
  });
  it('requires explicit matching review when selectors change', () => {
    const p = stockPreparation('stock_transfer');
    if ('source_location_id' in p.values)
      p.values.source_location_id = stockIds.emptyLocation;
    expect(composeOperationStockSource(p.review, p.values)).toBeNull();
    const updated = reviewOperationStock(p.context, p.identity, p.values);
    expect(updated?.fragments.sourceBalance?.kind).toBe('absent');
    expect(() =>
      operationStockSubmission(p.identity, p.values, updated),
    ).toThrow(/enough stock/);
  });
  it('captures sparse absence for a positive adjustment and numeric negative-zero count', async () => {
    for (const operation of ['stock_adjustment', 'stock_count'] as const) {
      const p = stockPreparation(operation, stockContext(), {
        source_location_id: stockIds.emptyLocation,
        ...(operation === 'stock_count'
          ? { physical_quantity: '-0' }
          : { quantity: '2' }),
      });
      expect(p.source.fragments.sourceBalance?.kind).toBe('absent');
      const receipt = stockReceiptFor(p.command, p.source);
      expect(receipt.result.movements.length).toBe(
        operation === 'stock_count' ? 0 : 1,
      );
      expect(
        await operationStockReceiptMatches(
          receipt,
          p.command,
          stockIds.submission,
          p.source,
        ),
      ).toBe(true);
    }
  });
  it('does not confuse a known zero pair with historical absence', () => {
    const c = stockContext();
    c.choices.balances![0]!.body.quantity = '0';
    const p = stockPreparation('stock_adjustment', c, { quantity: '2' });
    expect(p.source.fragments.sourceBalance?.kind).toBe('known');
    const forged = structuredClone(p.source);
    forged.target.selection = stockPreparation('stock_adjustment', c, {
      quantity: '2',
      source_location_id: stockIds.emptyLocation,
    }).source.target.selection;
    expect(operationStockOriginalSourceSchema.safeParse(forged).success).toBe(
      false,
    );
  });
  it('rejects an aggregate count delta that the physical movement finance constraint cannot store', () => {
    const c = stockContext();
    c.choices.balances![0]!.body.quantity = '1000000000000000000';
    expect(operationStockContextSchema.safeParse(c).success).toBe(true);
    expect(() =>
      stockPreparation('stock_count', c, { physical_quantity: '0' }),
    ).toThrow(/decimal range/);
  });
  it('retains canonical empty receiver independently of presentation required fields', async () => {
    const p = stockPreparation('stock_issue_to_site', stockIds.project, {
      received_by: '',
    });
    expect(
      operationStockCanonicalInput(p.command, stockIds.submission),
    ).not.toHaveProperty('received_by');
    expect(
      await operationStockReceiptMatches(
        stockReceiptFor(p.command, p.source),
        p.command,
        stockIds.submission,
        p.source,
      ),
    ).toBe(true);
  });
  it('binds row, movement quantity, entire movement set and hidden document witness', async () => {
    const p = stockPreparation('stock_transfer'),
      receipt = stockReceiptFor(p.command, p.source);
    const mutations = [
      (r: typeof receipt) => {
        r.result.movements[0]!.quantity = '-1';
      },
      (r: typeof receipt) => {
        r.result.movements.pop();
      },
      (r: typeof receipt) => {
        r.result.record.version = 2;
      },
      (r: typeof receipt) => {
        r.result.record.created_by = stockIds.original;
      },
      (r: typeof receipt) => {
        r.result.documentWitness!.nonce = 'b'.repeat(64);
      },
      (r: typeof receipt) => {
        r.result.effects.privateCostCreated = true;
      },
    ];
    for (const mutate of mutations) {
      const wrong = structuredClone(receipt);
      mutate(wrong);
      expect(
        await operationStockReceiptMatches(
          wrong,
          p.command,
          stockIds.submission,
          p.source,
        ),
      ).toBe(false);
    }
  });
  it('does not silently rebind unchanged selected fragments after an unrelated original appears', () => {
    const p = stockPreparation('stock_adjustment'),
      after = structuredClone(p.context);
    after.choices.reversals = [];
    const review = reviewOperationStock(after, p.identity, p.values);
    expect(review).toEqual(p.review);
    expect(operationStockOriginalSchema.parse(p.command)).toEqual(p.command);
  });
  it('exports exact shared fixtures for native parity when requested', () => {
    const destination = process.env.OPERATION_STOCK_FIXTURE_FILE;
    if (!destination) return;
    const entries = [
      ...OPERATION_STOCK_ACTIONS.map((op) => stockPreparation(op)),
      ...OPERATION_STOCK_COMPANY_ACTIONS.map((op) =>
        stockPreparation(op, null),
      ),
      stockPreparation('stock_adjustment', stockIds.project, {
        source_location_id: stockIds.emptyLocation,
      }),
      stockPreparation('stock_count', stockIds.project, {
        source_location_id: stockIds.emptyLocation,
        physical_quantity: '-0',
      }),
    ].map((p) => ({
      ...p,
      receipt: stockReceiptFor(p.command, p.source),
      submissionId: stockIds.submission,
    }));
    writeFileSync(destination, JSON.stringify(entries, null, 2));
    expect(entries).toHaveLength(16);
  });
});
