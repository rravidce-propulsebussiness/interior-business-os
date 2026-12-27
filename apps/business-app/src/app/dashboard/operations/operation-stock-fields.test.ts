import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { operationDefinitions } from '@business-os/core/operations-command';
import { newOperationStockForm } from './operation-stock-form';
import {
  OperationStockFields,
  OperationStockRaw,
  operationStockRequiredFieldsMessage,
} from './operation-stock-fields';
import { OPERATION_STOCK_ACTIONS } from './operation-stock-types';
import { matchesOperationStockUsage } from './operation-stock-usage-model';

const project = '10000000-0000-4000-8000-000000000001',
  lot = '20000000-0000-4000-8000-000000000002',
  location = '30000000-0000-4000-8000-000000000003',
  seed = { projectId: project, lotId: lot, sourceLocationId: location };

describe('stock field presentation preserves existing forms and raw edits', () => {
  it('renders all ten catalog fields in their original order with unchanged required labels', () => {
    for (const operation of OPERATION_STOCK_ACTIONS) {
      const values = newOperationStockForm(operation, project),
        html = renderToStaticMarkup(
          createElement(OperationStockFields, {
            operation,
            values,
            disabled: false,
            change: vi.fn(),
          }),
        );
      const fields = operationDefinitions[operation]!.fields.filter(
        (field) => field.key !== 'project_id',
      );
      let previous = -1;
      for (const field of fields) {
        const next = html.indexOf('aria-label="' + field.label + '"');
        expect(next, operation + ':' + field.key).toBeGreaterThan(previous);
        previous = next;
        const control = html.slice(next, html.indexOf('>', next));
        expect(control.includes('required=""')).toBe(field.required === true);
      }
      expect(html).not.toContain('type="number"');
      expect(html).not.toContain('type="date"');
      if (operation === 'stock_purchase_receipt')
        expect(html).not.toContain('aria-label="Quantity"');
      if (operation === 'stock_reversal') {
        expect(html).not.toContain('Movement date');
        expect(html).not.toContain('aria-label="Area"');
      }
    }
  });
  it('keeps incomplete decimals, dates, whitespace and unavailable raw references exactly as entered', () => {
    const values = newOperationStockForm('stock_adjustment', project, {
        quantity: '-000000000000000001.',
        movement_date: '2026-02-',
        reason: '  Work\nReason  ',
        lot_id: ' unfinished lot ',
      }),
      before = structuredClone(values),
      change = vi.fn(),
      html = renderToStaticMarkup(
        createElement(OperationStockFields, {
          operation: 'stock_adjustment',
          values,
          disabled: false,
          change,
        }),
      );
    expect(html).toContain('value="-000000000000000001."');
    expect(html).toContain('value="2026-02-"');
    expect(html).toContain('  Work\nReason  ');
    expect(html).toContain('Saved choice:  unfinished lot ');
    expect(html).toMatch(/aria-label="Receipt lot"[^>]*disabled=""/);
    expect(html).toContain('blank movement date uses the server date');
    expect(change).not.toHaveBeenCalled();
    expect(values).toEqual(before);
  });
  it('keeps the required receiver a form rule without changing blank canonical originals', () => {
    const values = newOperationStockForm('stock_issue_to_site', project);
    expect(
      operationStockRequiredFieldsMessage('stock_issue_to_site', values),
    ).toContain('Received by');
    values.received_by = ' ';
    expect(
      operationStockRequiredFieldsMessage('stock_issue_to_site', values),
    ).toBe('');
    values.received_by = '';
    const html = renderToStaticMarkup(
      createElement(OperationStockRaw, { values }),
    );
    expect(html).toContain('&quot;received_by&quot;: &quot;&quot;');
    expect(values.received_by).toBe('');
  });
  it('limits Record usage to quantity and reason while independently checking the fixed saved row', () => {
    const identity = {
        operation: 'stock_consumption' as const,
        projectId: project,
        mode: 'creation' as const,
        recordId: project,
      },
      values = newOperationStockForm(identity.operation, project, {
        lot_id: lot.toUpperCase(),
        source_location_id: location,
        quantity: '01.200000',
        reason: '  Used  ',
      }),
      html = renderToStaticMarkup(
        createElement(OperationStockFields, {
          operation: identity.operation,
          values,
          disabled: false,
          usage: true,
          change: vi.fn(),
        }),
      );
    expect(matchesOperationStockUsage(identity, values, seed)).toBe(true);
    expect(html).toContain('aria-label="Quantity"');
    expect(html).toContain('aria-label="Reason"');
    for (const label of [
      'Receipt lot',
      'Source location',
      'Movement date',
      'Area',
      'Task',
      'Work package',
      'Estimate line',
    ])
      expect(html).not.toContain('aria-label="' + label + '"');
    for (const key of [
      'area_id',
      'task_id',
      'work_package_id',
      'estimate_line_id',
      'movement_date',
    ] as const) {
      const extra = { ...values, [key]: ' ' };
      expect(matchesOperationStockUsage(identity, extra, seed)).toBe(false);
      expect(extra[key]).toBe(' ');
    }
    expect(
      matchesOperationStockUsage(identity, values, { ...seed, lotId: project }),
    ).toBe(false);
    expect(
      matchesOperationStockUsage(
        { ...identity, operation: 'stock_transfer' },
        values,
        seed,
      ),
    ).toBe(false);
  });
});
