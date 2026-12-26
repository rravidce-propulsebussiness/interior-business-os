import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { retainedRawString } from './retained-raw-text';
import { decodeProjectGateForm } from '../app/dashboard/projects/project-gate-draft-model';
import { projectDailyReportFormSchema } from '../app/dashboard/projects/project-daily-report-schema';
import { projectStageQcFormSchema } from '../app/dashboard/projects/project-stage-qc-schema';
import {
  projectStageFieldFormSchema,
  projectStageFieldMeasurementSchema,
} from '../app/dashboard/projects/project-stage-field-schema';
import { projectMaterialTransitionFormSchema } from '../app/dashboard/projects/project-material-transition-schema';
import { projectMaterialCashFormSchema } from '../app/dashboard/projects/project-material-cash-schema';
import { projectMaterialOrderPermissionFormSchema } from '../app/dashboard/projects/project-material-order-permission-schema';
import { operationRequestCreateFormSchema } from '../app/dashboard/operations/operation-request-schema';
import { operationHandoverFormSchema } from '../app/dashboard/operations/operation-handover-schema';
import { operationPlanCreateFormSchema } from '../app/dashboard/operations/operation-plan-schema';
import { operationStructureTaskFormSchema } from '../app/dashboard/operations/operation-structure-command';
import { operationInspectionCreateFormSchema } from '../app/dashboard/operations/operation-inspection-command';
import { operationStockFormSchemas } from '../app/dashboard/operations/operation-stock-command';

const fields: [string, z.ZodType, number][] = [
  ['daily work', projectDailyReportFormSchema.shape.completed_work, 16000],
  ['daily count', projectDailyReportFormSchema.shape.worker_count, 128],
  ['QC notes', projectStageQcFormSchema.shape.notes, 16000],
  ['field note', projectStageFieldFormSchema.shape.note, 16000],
  [
    'field measurement label',
    projectStageFieldMeasurementSchema.shape.label,
    320,
  ],
  [
    'field measurement value',
    projectStageFieldMeasurementSchema.shape.value,
    128,
  ],
  [
    'material decision',
    projectMaterialTransitionFormSchema.shape.decision_note,
    16000,
  ],
  [
    'material date',
    projectMaterialTransitionFormSchema.shape.delivery_date,
    128,
  ],
  [
    'supplier cash reference',
    projectMaterialCashFormSchema.shape.reference,
    16000,
  ],
  ['supplier cash amount', projectMaterialCashFormSchema.shape.amount, 128],
  [
    'ordering authority',
    projectMaterialOrderPermissionFormSchema.shape.user_id,
    128,
  ],
  ['request reason', operationRequestCreateFormSchema.shape.reason, 16000],
  [
    'request location',
    operationRequestCreateFormSchema.shape.source_location_id,
    128,
  ],
  ['handover note', operationHandoverFormSchema.shape.customer_notes, 16000],
  [
    'handover checklist note',
    operationHandoverFormSchema.shape.results.element.shape.note,
    6000,
  ],
  [
    'handover checklist key',
    operationHandoverFormSchema.shape.results.element.shape.key,
    200,
  ],
  ['plan note', operationPlanCreateFormSchema.shape.notes, 16000],
  ['plan manager', operationPlanCreateFormSchema.shape.manager_id, 128],
  ['structure note', operationStructureTaskFormSchema.shape.notes, 16000],
  ['structure priority', operationStructureTaskFormSchema.shape.priority, 128],
  ['inspection note', operationInspectionCreateFormSchema.shape.notes, 32768],
  [
    'inspection reference',
    operationInspectionCreateFormSchema.shape.inspector_id,
    128,
  ],
  [
    'stock reason',
    operationStockFormSchemas.stock_transfer.shape.reason,
    32768,
  ],
  [
    'stock quantity',
    operationStockFormSchemas.stock_transfer.shape.quantity,
    128,
  ],
];

describe('retained raw text matches actual native and browser unit budgets', () => {
  it.each(fields)(
    '%s keeps exact boundary text and rejects one extra code unit',
    (_name, schema, limit) => {
      const exact = '😀'.repeat(limit / 2);
      expect(exact.length).toBe(limit);
      expect(schema.parse(exact)).toBe(exact);
      expect(schema.parse('a'.repeat(limit))).toBe('a'.repeat(limit));
      expect(schema.safeParse(exact + 'x').success).toBe(false);
      expect(schema.safeParse(exact + '😀').success).toBe(false);
      expect(schema.safeParse('a'.repeat(limit + 1)).success).toBe(false);
    },
  );
  it('does not normalize unfinished text or confuse grapheme clusters with storage units', () => {
    const schema = retainedRawString(5);
    for (const value of [' 😀 ', 'e\u0301', '\ud800', '\u0000'])
      expect(schema.parse(value)).toBe(value);
    expect(schema.safeParse('👩‍👩‍👧‍👧').success).toBe(false);
  });
});

it.each(['description', 'notes'] as const)(
  'keeps gate %s raw retention at the native UTF-16 boundary',
  (field) => {
    const exact = {
      kind: 'labour' as const,
      description: '',
      notes: '',
      [field]: '😀'.repeat(8000),
    };
    expect(decodeProjectGateForm(exact)).toEqual(exact);
    expect(() =>
      decodeProjectGateForm({ ...exact, [field]: exact[field] + 'a' }),
    ).toThrow();
  },
);
