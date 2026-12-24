import { describe, expect, it } from 'vitest';
import {
  projectStageFieldCommandSchema,
  projectStageFieldOriginalSchema,
  projectStageFieldPayload,
} from './project-stage-field-schema';
import {
  projectMaterialTransitionCommandSchema,
  projectMaterialTransitionOriginalSchema,
} from './project-material-transition-schema';
import {
  projectMaterialCashCommandSchema,
  projectMaterialCashOriginalSchema,
  projectMaterialCashExpected,
} from './project-material-cash-schema';
import {
  form as fieldForm,
  target as fieldTarget,
  projectId,
  submissionId,
  nativeView as fieldView,
} from './project-stage-field.test-fixtures';
import {
  form as materialForm,
  projectId as materialProjectId,
  target as materialTarget,
  nativeView as materialView,
} from './project-material-transition.test-fixtures';
import {
  cashInput,
  nativeView as procurementView,
  identity,
} from './project-procurement.test-fixtures';
import { decodeProjectStageFieldView } from './project-stage-field-native';
import { decodeProjectMaterialTransitionView } from './project-material-transition-native';
import { decodeProjectProcurementView } from './project-procurement-native';

describe('canonical Unicode field and material bounds', () => {
  it('keeps every field action in canonical code points and every original spelling exact', () => {
    for (const [action, key, min, max] of [
      ['assign', 'crew', 0, 120],
      ['skip', 'reason', 10, 1000],
      ['add_optional', 'title', 3, 200],
    ] as const) {
      const base = {
        ...fieldForm(),
        action,
        userId: '',
        changeOrderId: '',
        reason: 'Verified site conditions',
      };
      const target = { ...fieldTarget, index: 1000 };
      for (const count of [Math.max(1, min), max]) {
        const values = {
          ...base,
          [key]: '\u00a0' + '😀'.repeat(count) + '\ufeff',
        };
        const input = { operation: 'stage_field', projectId, target, values };
        expect(projectStageFieldCommandSchema.parse(input).values).toEqual(
          values,
        );
        expect(projectStageFieldPayload(target, values)[key]).toBe(
          '😀'.repeat(count),
        );
      }
      for (const count of min ? [min - 1, max + 1] : [max + 1]) {
        const values = { ...base, [key]: '😀'.repeat(count) };
        expect(
          projectStageFieldCommandSchema.safeParse({
            operation: 'stage_field',
            projectId,
            target,
            values,
          }).success,
        ).toBe(false);
      }
    }
    const values = {
      ...fieldForm(),
      action: 'done' as const,
      note: '😀'.repeat(2000),
    };
    const target = { ...fieldTarget, kind: 'activity' as const };
    expect(projectStageFieldPayload(target, values)).toEqual({
      note: values.note,
    });
    expect(() =>
      projectStageFieldPayload(target, { ...values, note: values.note + 'a' }),
    ).toThrow();
  });

  it('matches decision and outside-order limits without shortening the immutable raw form', () => {
    for (const [action, key, max, target] of [
      [
        'approve',
        'decision_note',
        1000,
        { ...materialTarget, status: 'requested' as const },
      ],
      ['place_outside_order', 'reference', 500, materialTarget],
    ] as const) {
      const values = {
        ...materialForm(),
        action,
        [key]: '\u00a0' + '😀'.repeat(max) + '\ufeff',
      };
      const input = {
        operation: 'material_transition',
        projectId: materialProjectId,
        target,
        values,
      };
      expect(
        projectMaterialTransitionCommandSchema.parse(input).values,
      ).toEqual(values);
      for (const text of ['😀😀', '😀'.repeat(max) + 'a'])
        expect(
          projectMaterialTransitionCommandSchema.safeParse({
            ...input,
            values: { ...values, [key]: text },
          }).success,
        ).toBe(false);
    }
  });

  it('keeps canonical cash supplier, reference and note limits separate from raw units', () => {
    const values = {
      ...cashInput.values,
      supplier: '😀'.repeat(200),
      reference: '😀'.repeat(200),
      note: '😀'.repeat(1500),
    };
    expect(
      projectMaterialCashCommandSchema.parse({ ...cashInput, values }).values,
    ).toEqual(values);
    expect(projectMaterialCashExpected(values)).toMatchObject({
      supplier: values.supplier,
      reference: values.reference,
      note: values.note,
    });
    for (const [key, text] of [
      ['supplier', '😀'],
      ['supplier', values.supplier + 'a'],
      ['reference', values.reference + 'a'],
      ['note', '😀😀'],
      ['note', values.note + 'a'],
    ] as const)
      expect(
        projectMaterialCashCommandSchema.safeParse({
          ...cashInput,
          values: { ...values, [key]: text },
        }).success,
      ).toBe(false);
  });

  it('reads old pending and attempted field originals below a corrected minimum without permitting new submission', () => {
    const values = {
      ...fieldForm(),
      action: 'measure' as const,
      measurements: [{ label: '😀', value: '1', unit: 'mm' }],
    };
    const input = {
      operation: 'stage_field',
      projectId,
      target: fieldTarget,
      values,
    };
    expect(projectStageFieldOriginalSchema.parse(input)).toEqual(input);
    expect(projectStageFieldCommandSchema.safeParse(input).success).toBe(false);
    for (const status of ['pending', 'sending', 'review'] as const) {
      const view = {
        ...fieldView(),
        values,
        status,
        canSave: false,
        canUpload: false,
        canSubmit: false,
        submissionId,
      };
      expect(
        decodeProjectStageFieldView(view, {
          projectId,
          stageId: fieldTarget.stageId,
          kind: fieldTarget.kind,
          index: fieldTarget.index,
        }).values,
      ).toEqual(values);
    }
  });

  it('reads exact material and cash originals below a corrected minimum without reopening dispatch', () => {
    const materialValues = { ...materialForm(), reference: '😀😀' };
    const material = {
      operation: 'material_transition',
      projectId: materialProjectId,
      target: materialTarget,
      values: materialValues,
    };
    expect(projectMaterialTransitionOriginalSchema.parse(material)).toEqual(
      material,
    );
    expect(
      projectMaterialTransitionCommandSchema.safeParse(material).success,
    ).toBe(false);
    const cash = {
      ...cashInput,
      values: { ...cashInput.values, supplier: '😀' },
    };
    expect(projectMaterialCashOriginalSchema.parse(cash)).toEqual(cash);
    expect(projectMaterialCashCommandSchema.safeParse(cash).success).toBe(
      false,
    );
    for (const status of ['pending', 'sending', 'review'] as const) {
      const materialSaved = {
        ...materialView(),
        values: materialValues,
        status,
        canSave: false,
        canSubmit: false,
        submissionId,
      };
      expect(
        decodeProjectMaterialTransitionView(materialSaved, {
          projectId: materialProjectId,
          materialId: materialTarget.materialId,
        }).values,
      ).toEqual(materialValues);
      const cashSaved = {
        ...procurementView('material_homeowner_cash'),
        values: cash.values,
        status,
        canSave: false,
        canSubmit: false,
        submissionId,
      };
      expect(
        decodeProjectProcurementView(
          cashSaved,
          identity('material_homeowner_cash'),
        ).values,
      ).toEqual(cash.values);
    }
  });
});
