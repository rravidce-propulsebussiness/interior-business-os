import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  OperationSnagFields,
  OperationSnagRaw,
  OperationSnagSourceSummary,
} from './operation-snag-fields';
import { newOperationSnagForm } from './operation-snag-form';
import {
  snagContext,
  snagIds,
  snagPreparation,
} from './operation-snag.test-fixtures';
import { reviewOperationSnag } from './operation-snag-model';
import { OPERATION_SNAG_ACTIONS } from './operation-snag-types';
describe('existing snag field presentation', () => {
  it('keeps creation limited to title description priority and fixed project with original UTF-16 input bounds', () => {
    const values = newOperationSnagForm('snag_create', snagIds.project);
    const html = renderToStaticMarkup(
      createElement(OperationSnagFields, {
        operation: 'snag_create',
        values,
        disabled: false,
        change: () => {},
      }),
    );
    expect(values).toEqual({
      project_id: snagIds.project,
      title: '',
      description: '',
      priority: 'low',
    });
    expect(html).toContain('maxLength="200"');
    expect(html).toContain('maxLength="3000"');
    expect(html).toMatch(/value="low" selected=""/);
    expect(html.indexOf('>Title')).toBeLessThan(html.indexOf('>Description'));
    expect(html.indexOf('>Description')).toBeLessThan(
      html.indexOf('>Priority'),
    );
    for (const hidden of ['due_date', 'task_id', 'inspection_id', 'area_id'])
      expect(html).not.toContain(hidden);
  });
  it('shows an existing eligible peer assignment as Selected record without disclosing a directory label', () => {
    const context = snagContext({ assigned_to: snagIds.peer }),
      identity = {
        operation: 'snag_assign' as const,
        projectId: snagIds.project,
        mode: 'record' as const,
        recordId: snagIds.record,
      },
      values = newOperationSnagForm(
        'snag_assign',
        snagIds.project,
        context.records[0]!.record,
      );
    context.choices = { members: null, vendors: null };
    const html = renderToStaticMarkup(
      createElement(OperationSnagFields, {
        operation: 'snag_assign',
        values,
        record: context.records[0]!.record,
        review: reviewOperationSnag(context, identity, values),
        choices: context.choices,
        disabled: false,
        change: () => {},
      }),
    );
    expect(html).toContain('Selected record');
    expect(html).not.toContain('Current member');
    expect(html).toContain('value="' + snagIds.peer + '" selected=""');
    expect(html).toContain('>None</option>');
    expect(html).not.toContain('disabled=""');
  });
  it.each(
    OPERATION_SNAG_ACTIONS.filter(
      (action) => action !== 'snag_create' && action !== 'snag_assign',
    ),
  )('preserves %s fixed status and original evidence', (operation) => {
    const p = snagPreparation(operation),
      html = renderToStaticMarkup(
        createElement(OperationSnagFields, {
          operation,
          values: p.values,
          review: p.review,
          disabled: false,
          change: () => {},
        }),
      );
    expect(html).toContain('Original resolution');
    expect(html).toContain('Original verification');
    expect(html).toContain('value="' + operation.slice(5) + '" selected=""');
    expect(html).toContain('aria-label="Resolution"');
    expect(html).toContain('aria-label="Verification"');
    expect(html).toContain('maxLength="32768"');
    expect(html).not.toContain('maxLength="10000"');
  });
  it('does not reveal hidden post-handover classification or witnesses in the creation source preview', () => {
    const p = snagPreparation('snag_create', { postHandover: true }),
      html = renderToStaticMarkup(
        createElement(OperationSnagSourceSummary, { source: p.source }),
      );
    expect(html).toContain('New independent snag');
    for (const hidden of ['post_handover', 'nonce', 'sha256', 'handoverId'])
      expect(html).not.toContain(hidden);
  });
  it('keeps historical multiline transition evidence in multiline controls', () => {
    const p = snagPreparation('snag_closed');
    if (!('status' in p.values)) throw Error('Transition fixture required');
    const html = renderToStaticMarkup(
      createElement(OperationSnagFields, {
        operation: 'snag_closed',
        values: {
          ...p.values,
          resolution: '  First resolution line\nSecond line  ',
          verification: '  First verification line\nSecond line  ',
        },
        review: p.review,
        disabled: false,
        change: () => {},
      }),
    );
    expect(html).toMatch(
      /<textarea[^>]+name="resolution"[^>]*>  First resolution line\nSecond line  <\/textarea>/,
    );
    expect(html).toMatch(
      /<textarea[^>]+name="verification"[^>]*>  First verification line\nSecond line  <\/textarea>/,
    );
  });
  it('admits exact raw evidence beyond 10000 UTF-16 units without reducing the existing code-point submit limit', () => {
    const p = snagPreparation('snag_ready_for_review');
    if (!('status' in p.values)) throw Error('Transition fixture required');
    const resolution = 'a'.repeat(9900) + '😀'.repeat(51);
    expect(resolution.length).toBe(10002);
    expect(Array.from(resolution)).toHaveLength(9951);
    const html = renderToStaticMarkup(
      createElement(OperationSnagFields, {
        operation: 'snag_ready_for_review',
        values: { ...p.values, resolution },
        review: p.review,
        disabled: false,
        change: () => {},
      }),
    );
    expect(html).toContain(resolution);
    expect(html).toContain('maxLength="32768"');
    expect(html).not.toContain('maxLength="10000"');
  });
  it('renders raw saved Unicode, padding and unfinished fields without normalization', () => {
    const values = {
      project_id: snagIds.project,
      title: '\ud800 unfinished \udc00 😀\u0000',
      description: '  A\nB  ',
      priority: '',
    };
    const html = renderToStaticMarkup(
      createElement(OperationSnagRaw, { values }),
    );
    expect(html).toContain('\\ud800');
    expect(html).toContain('\\udc00');
    expect(html).toContain('\\u0000');
    expect(html).toContain('  A\\nB  ');
    expect(values.priority).toBe('');
  });
});
