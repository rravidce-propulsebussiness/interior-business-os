import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  OperationInspectionFields,
  OperationInspectionSourceSummary,
} from './operation-inspection-fields';
import { OperationInspectionProjectChooser } from './operation-inspection-project-chooser';
import { reviewOperationInspection } from './operation-inspection-model';
import {
  canEditOperationInspection,
  decodeOperationInspectionView,
} from './operation-inspection-native';
import {
  inspectionIdentity,
  inspectionIds,
  inspectionValues,
  inspectionWorkspace,
  inspectionCapacityFixture,
} from './operation-inspection-ui.test-fixtures';

describe('inspection form field parity and retained raw display', () => {
  it('renders the exact large original and editable raw fields while current capture is held', async () => {
    const { context, identity, view, padded } = inspectionCapacityFixture(),
      decoded = await decodeOperationInspectionView(view, identity);
    const original = renderToStaticMarkup(
        createElement(OperationInspectionSourceSummary, {
          source: decoded.review,
          original: true,
        }),
      ),
      fields = renderToStaticMarkup(
        createElement(OperationInspectionFields, {
          operation: identity.operation,
          values: decoded.values!,
          review: decoded.review,
          disabled: !canEditOperationInspection(decoded, context),
          change: vi.fn(),
        }),
      );
    expect(original).toContain(padded);
    expect(original).toContain('Original inspection source');
    expect(fields).toContain('aria-label="Notes"');
    expect(fields).toContain('Saved inspection notes');
    expect(fields).not.toContain('disabled=""');
    expect(fields).not.toContain('Capture reviewed inspection source');
    expect(fields).not.toContain('Queue saved inspection command');
  });
  it('retains incomplete dates, whitespace and unavailable saved references without native normalization', () => {
    const context = inspectionWorkspace(),
      identity = inspectionIdentity(),
      values = inspectionValues(identity, context);
    if (!('template_id' in values)) throw Error('Expected creation.');
    values.inspection_date = '2026-02-';
    values.notes = '  Original notes\nNext line  ';
    values.inspector_id = ' unfinished inspector ';
    context.choices.inspectors = null;
    const change = vi.fn(),
      before = structuredClone(values),
      html = renderToStaticMarkup(
        createElement(OperationInspectionFields, {
          operation: identity.operation,
          values,
          choices: context.choices,
          disabled: false,
          change,
        }),
      );
    expect(html).toContain('value="2026-02-"');
    expect(html).not.toContain('type="date"');
    expect(html).toContain('Saved choice:  unfinished inspector ');
    expect(html).toContain('  Original notes\nNext line  ');
    expect(html).toMatch(/aria-label="Inspector"[^>]*disabled=""/);
    expect(html).toContain('server’s current date');
    expect(values).toEqual(before);
    expect(change).not.toHaveBeenCalled();
  });
  it('preserves all checklist controls and final decisions while explaining the existing completeness rules', () => {
    const context = inspectionWorkspace(),
      identity = inspectionIdentity('inspection_approve'),
      values = inspectionValues(identity, context);
    if (!('status' in values)) throw Error('Expected approval.');
    values.results[0]!.note = '🙂'.repeat(2000);
    values.results[0]!.key = ' unfinished key ';
    const html = renderToStaticMarkup(
      createElement(OperationInspectionFields, {
        operation: identity.operation,
        values,
        record: context.records[0]!.record,
        disabled: false,
        change: vi.fn(),
      }),
    );
    for (const label of [
      'Checklist key 1',
      'Checklist result 1',
      'Checklist note 1',
      'Decision',
      'Notes',
    ])
      expect(html).toContain('aria-label="' + label + '"');
    for (const decision of ['passed', 'failed', 'requires_rework'])
      expect(html).toContain('value="' + decision + '"');
    expect(html).toContain('Add line');
    expect(html).toContain('Remove line');
    expect(html).toContain('value=" unfinished key "');
    expect(html).toContain('🙂'.repeat(2000));
    expect(html).toContain('before any final');
    expect(html).toContain('Blank notes keep');
  });
  it('shows reinspection’s inherited snapshot and preserves valid padded Unicode checklist labels', () => {
    const context = inspectionWorkspace(),
      identity = inspectionIdentity(),
      values = inspectionValues(identity, context);
    if (!('predecessor_id' in values)) throw Error('Expected creation.');
    values.predecessor_id = inspectionIds.predecessor;
    const original = context.choices.predecessors![0]!;
    original.body.templateSnapshot.name = 'Original frozen template';
    original.body.templateSnapshot.checklist[0]!.label =
      '  ' + '🙂'.repeat(300) + '  ';
    const row = context.records.find(
      (entry) => entry.record.id === inspectionIds.predecessor,
    )!.record;
    row.template_snapshot = structuredClone(original.body.templateSnapshot);
    row.checklist[0]!.label =
      original.body.templateSnapshot.checklist[0]!.label;
    row.document_snapshot!.type = row.template_snapshot.name;
    row.document_snapshot!.checklist = structuredClone(row.checklist);
    const review = reviewOperationInspection(context, identity, values)!;
    const html = renderToStaticMarkup(
      createElement(OperationInspectionSourceSummary, {
        source: review,
        original: true,
      }),
    );
    expect(html).toContain('Original frozen template');
    expect(html).toContain('  ' + '🙂'.repeat(300) + '  ');
    expect(html).toContain('inherits that record');
    expect(html).not.toContain('photo');
  });
  it('keeps the project chooser navigation-only and bounds the canonical search text', () => {
    const html = renderToStaticMarkup(
      createElement(OperationInspectionProjectChooser, {
        projects: [{ id: inspectionIds.project, label: 'Authorized project' }],
        local: true,
      }),
    );
    expect(html).toContain('maxLength="100"');
    expect(html).toContain('/command/inspection_create?project=');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('draft=');
    expect(
      renderToStaticMarkup(
        createElement(OperationInspectionProjectChooser, {
          projects: [{ id: 'bad', label: 'Bad scope' }],
        }),
      ),
    ).not.toContain('href=');
    const finalPage = renderToStaticMarkup(
      createElement(OperationInspectionProjectChooser, {
        projects: [],
        page: 9999,
        hasMore: true,
      }),
    );
    expect(finalPage).not.toContain('More projects');
    expect(
      renderToStaticMarkup(
        createElement(OperationInspectionProjectChooser, {
          projects: [],
          page: 10000,
          hasMore: true,
        }),
      ),
    ).not.toContain('href=');
  });
});
