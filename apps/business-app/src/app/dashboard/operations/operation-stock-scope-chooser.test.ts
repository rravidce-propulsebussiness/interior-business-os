import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { operationDefinitions } from '@business-os/core/operations-command';
import { OperationStockScopeChooser } from './operation-stock-scope-chooser';

const project = '10000000-0000-4000-8000-000000000001';
const company = new Set([
  'stock_transfer',
  'stock_adjustment',
  'stock_count',
  'stock_reversal',
]);
describe('stock scope navigation', () => {
  it('offers every existing stock action while keeping company scope explicit and limited', () => {
    const definitions = Object.entries(operationDefinitions).filter(
      ([, value]) => value.group === 'stock',
    );
    expect(definitions).toHaveLength(10);
    for (const [action] of definitions) {
      const html = renderToStaticMarkup(
        createElement(OperationStockScopeChooser, {
          action,
          projects: [{ id: project, label: 'Current project' }],
          companyAvailable: true,
          local: true,
        }),
      );
      expect(html).toContain('/command/' + action + '?project=' + project);
      expect(html.includes('?scope=company')).toBe(company.has(action));
      expect(html).not.toContain('draft=');
      expect(html).not.toContain('Queue');
      expect(html).not.toContain('<form');
    }
  });
  it('does not invent company authority or accept malformed project directories', () => {
    expect(
      renderToStaticMarkup(
        createElement(OperationStockScopeChooser, {
          action: 'stock_reversal',
          projects: [],
          companyAvailable: false,
        }),
      ),
    ).not.toContain('?scope=company');
    for (const props of [
      { action: 'stock_unknown', projects: [] },
      {
        action: 'stock_transfer',
        projects: [{ id: 'unknown', label: 'Unknown' }],
      },
      {
        action: 'stock_transfer',
        projects: [
          { id: project, label: 'A' },
          { id: project, label: 'B' },
        ],
      },
    ]) {
      expect(
        renderToStaticMarkup(
          createElement(OperationStockScopeChooser, {
            ...props,
            companyAvailable: true,
          }),
        ),
      ).not.toContain('href=');
    }
  });
  it('bounds search and final navigation page without changing selected scope', () => {
    const html = renderToStaticMarkup(
      createElement(OperationStockScopeChooser, {
        action: 'stock_count',
        projects: [],
        companyAvailable: true,
        page: 10000,
        hasMore: true,
      }),
    );
    expect(html).toContain('maxLength="100"');
    expect(html).not.toContain('More projects');
    expect(
      renderToStaticMarkup(
        createElement(OperationStockScopeChooser, {
          action: 'stock_count',
          projects: [],
          companyAvailable: true,
          page: 10001,
        }),
      ),
    ).not.toContain('href=');
    expect(
      renderToStaticMarkup(
        createElement(OperationStockScopeChooser, {
          action: 'stock_count',
          projects: [],
          companyAvailable: true,
          query: 'a'.repeat(101),
        }),
      ),
    ).not.toContain('href=');
  });
});
