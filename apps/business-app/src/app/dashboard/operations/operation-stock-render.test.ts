import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OperationStockWorkspace,
  OperationStockEntry,
} from './operation-stock-workspace';
import { OperationStockUsage } from './operation-stock-usage';
import { StockBalancesView } from './stock-balance-view';
import { SiteForm } from './site-form';
import { OPERATION_STOCK_ACTIONS } from './operation-stock-types';
import {
  stockIdentity,
  stockIds,
  stockWorkspace,
} from './operation-stock-ui.test-fixtures';
import { snagWorkspace } from './operation-snag-ui.test-fixtures';

const mocks = vi.hoisted(() => ({
  phone: true,
  submit: vi.fn(),
  lookup: vi.fn(),
  generic: vi.fn(),
}));
vi.mock('../phone-draft-mode', () => ({ usesPhoneDraft: () => mocks.phone }));
vi.mock('./operation-stock-actions', () => ({
  submitOperationStock: mocks.submit,
  lookupOperationStock: mocks.lookup,
}));
const snagBoundary = vi.hoisted(() => ({
  submit: vi.fn(() => {
    throw Error('A rendered site form invoked snag submission');
  }),
  lookup: vi.fn(() => {
    throw Error('A rendered site form invoked snag receipt lookup');
  }),
}));
vi.mock('./operation-snag-actions', () => ({
  submitOperationSnag: snagBoundary.submit,
  lookupOperationSnag: snagBoundary.lookup,
}));
vi.mock('./actions', () => ({
  siteCommand: mocks.generic,
  saveTaskProgress: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
afterEach(() => {
  expect(mocks.generic).not.toHaveBeenCalled();
  expect(snagBoundary.submit).not.toHaveBeenCalled();
  expect(snagBoundary.lookup).not.toHaveBeenCalled();
  vi.clearAllMocks();
  mocks.phone = true;
});

describe('shared stock entry presentation', () => {
  it.each(OPERATION_STOCK_ACTIONS)(
    'opens an independent retained preparation for %s',
    (action) => {
      const context = stockWorkspace(),
        identity = stockIdentity(action),
        html = renderToStaticMarkup(
          createElement(OperationStockWorkspace, {
            ...context,
            action,
            identity,
          }),
        );
      expect(html).toContain('Open independent stock preparation');
      expect(html).toContain('data-stock-record="' + identity.recordId + '"');
      expect(html).toContain('Prepare another independent stock movement');
      expect(html).not.toContain('Start from current');
      expect(html).not.toContain('name="id"');
    },
  );
  it('keeps explicit company forms scoped to null and rejects a mismatched project entry', () => {
    mocks.phone = false;
    const context = stockWorkspace(null),
      html = renderToStaticMarkup(
        createElement(OperationStockWorkspace, {
          ...context,
          action: 'stock_count',
        }),
      );
    expect(html).toContain('Company stock — no project');
    expect(html).toContain('aria-label="Physical quantity"');
    expect(html).not.toContain('name="project_id"');
    const wrong = renderToStaticMarkup(
      createElement(OperationStockEntry, {
        action: 'stock_count',
        projectId: stockIds.project,
        stockWorkspace: context,
      }),
    );
    expect(wrong).not.toContain('<form');
    expect(wrong).not.toContain('Queue');
  });
  it('keeps both Record usage entry paths within the same typed fixed-row preparation', () => {
    const props = {
        project: stockIds.project,
        lot: stockIds.lot,
        location: stockIds.site,
        stockWorkspace: stockWorkspace(),
      },
      inline = renderToStaticMarkup(createElement(OperationStockUsage, props)),
      site = renderToStaticMarkup(
        createElement(SiteForm, { ...props, kind: 'stock' }),
      );
    for (const html of [inline, site]) {
      expect(html).toContain('Prepare stock usage');
      for (const operation of [
        'stock_consumption',
        'stock_scrap',
        'stock_damage',
      ])
        expect(html).toContain('value="' + operation + '"');
      expect(html).not.toContain('value="stock_transfer"');
      expect(html).not.toContain('name="movement_date"');
      expect(html).not.toContain('Queue on phone');
    }
    const unavailable = renderToStaticMarkup(
      createElement(SiteForm, {
        kind: 'stock',
        project: stockIds.project,
        lot: stockIds.lot,
        location: stockIds.site,
      }),
    );
    expect(unavailable).not.toContain('<form');
    expect(unavailable).toContain('current project stock source');
  });
  it('keeps unfiltered balance reads independent of company authoring and exact quantity display', () => {
    const result = {
        rows: [
          {
            location_id: stockIds.site,
            lot_id: stockIds.lot,
            variant_id: stockIds.variant,
            location: 'Site',
            material: 'Material',
            unit: 'm2',
            available: '999999999999999999.123456',
          },
        ],
        total: 250001,
        page: 10000,
      },
      unfiltered = renderToStaticMarkup(
        createElement(StockBalancesView, {
          result,
          canConsume: true,
          stockWorkspace: stockWorkspace(),
        }),
      );
    expect(unfiltered).toContain('999999999999999999.123456');
    expect(unfiltered).not.toContain('Record usage');
    expect(unfiltered).not.toContain('scope=company');
    expect(unfiltered).not.toContain('page=10001');
    const project = renderToStaticMarkup(
      createElement(StockBalancesView, {
        project: stockIds.project,
        result: { ...result, page: 1 },
        canConsume: true,
        stockWorkspace: stockWorkspace(),
      }),
    );
    expect(project).toContain('Record usage');
    expect(project).toContain('Prepare stock usage');
  });
  it('preserves the existing snag SiteForm inputs while stock no longer uses its generic command path', () => {
    mocks.phone = false;
    const context = snagWorkspace();
    const html = renderToStaticMarkup(
      createElement(SiteForm, {
        kind: 'snag',
        project: context.projectId,
        snagWorkspace: context,
      }),
    );
    for (const name of ['title', 'description', 'priority'])
      expect(html).toContain('name="' + name + '"');
    expect(html).not.toContain('name="quantity"');
    expect(html).not.toContain('Prepare stock usage');
    const unavailable = renderToStaticMarkup(
      createElement(SiteForm, { kind: 'snag', project: context.projectId }),
    );
    expect(unavailable).not.toContain('<form');
    expect(unavailable).toContain('current snag workspace');
  });
  it('holds inline action switching when current access only permits original review', () => {
    const context = stockWorkspace();
    context.bases.forEach((base) => {
      base.canCreate = false;
    });
    context.access.submit = false;
    const html = renderToStaticMarkup(
      createElement(OperationStockUsage, {
        project: stockIds.project,
        lot: stockIds.lot,
        location: stockIds.site,
        stockWorkspace: context,
      }),
    );
    expect(html).toMatch(/aria-label="Record"[^>]*disabled=""/);
    expect(html).toContain('Find saved stock preparations');
    expect(html).toContain('Prepare stock usage');
  });
});
