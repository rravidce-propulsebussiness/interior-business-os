import { describe, expect, it } from 'vitest';
import {
  operationDefinitions,
  parseOperationCommand,
} from '@business-os/core/operations-command';
import {
  emptyOperationValues,
  emptyRepeatedRow,
  operationFormDefinitions,
  operationValuesFromRecord,
  prepareOperationForm,
  type DraftValues,
} from './operation-form';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const third = '33333333-3333-4333-8333-333333333333';

describe('universal operation forms reuse canonical contracts', () => {
  it('includes every canonical operation and every nested field', () => {
    expect(operationFormDefinitions.map((item) => item.id).sort()).toEqual(
      Object.keys(operationDefinitions).sort(),
    );
    for (const form of operationFormDefinitions) {
      expect(form.fields).toBe(operationDefinitions[form.id]!.fields);
      expect(form.permission).toBe(operationDefinitions[form.id]!.permission);
    }
  });

  it('keeps decimal strings exact in material requests and preserves raw preparation', () => {
    const raw: DraftValues = {
      project_id: first,
      source_location_id: second,
      destination_location_id: third,
      reason: 'Site material requirement',
      items: [
        {
          variant_id: first,
          unit: 'mm',
          quantity: '1234567890123456789.123456',
        },
      ],
    };
    const original = JSON.stringify(raw);
    const result = prepareOperationForm('request_create', raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.input).toEqual(
        parseOperationCommand({ action: 'request_create', input: raw }).input,
      );
      expect(result.value.serialized).toContain('1234567890123456789.123456');
    }
    expect(JSON.stringify(raw)).toBe(original);
  });

  it('preserves empty task reasons where the canonical task contract permits them', () => {
    const result = prepareOperationForm('task_progress', {
      id: first,
      version: '4',
      status: 'in_progress',
      completion_percentage: '25.50',
      reason: '',
    });
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.value.input).toEqual({
        id: first,
        version: 4,
        status: 'in_progress',
        completion_percentage: '25.50',
        reason: '',
      });
    expect(
      prepareOperationForm('task_progress', {
        id: first,
        version: '4',
        status: 'blocked',
        completion_percentage: '25.50',
        reason: '',
      }).ok,
    ).toBe(false);
  });

  it('uses existing canonical Unicode normalization and rejects unknown fields', () => {
    const values: DraftValues = {
      project_id: first,
      title: '  Door gap  ',
      description: '',
      priority: 'low',
    };
    const result = prepareOperationForm('snag_create', values);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.input.title).toBe('Door gap');
    expect(values.title).toBe('  Door gap  ');
    const additional = prepareOperationForm('snag_create', {
      ...values,
      approved: true,
    });
    expect(additional.ok).toBe(false);
    if (!additional.ok) expect(additional.issues[0]?.path).toBe('approved');
  });

  it('does not coerce boolean strings, non-finite numbers, unsafe versions or malformed rows', () => {
    expect(
      prepareOperationForm('save_inventory_locations', {
        name: 'Store',
        kind: 'central_store',
        site_project_id: '',
        active: 'false',
        notes: '',
      }).ok,
    ).toBe(false);
    for (const version of ['1e3', '1.0', '-1', 'NaN', '9007199254740992']) {
      expect(
        prepareOperationForm('site_note', {
          id: first,
          version,
          note: 'Site inspected',
        }).ok,
      ).toBe(false);
    }
    expect(
      prepareOperationForm('request_create', {
        project_id: first,
        source_location_id: second,
        destination_location_id: third,
        reason: 'Materials',
        items: [null] as unknown as DraftValues[],
      }).ok,
    ).toBe(false);
    expect(prepareOperationForm('constructor', {}).ok).toBe(false);
    expect(
      prepareOperationForm('site_note', null as unknown as DraftValues).ok,
    ).toBe(false);
  });

  it('round-trips actual canonical repeated values and never accepts a numeric financial input', () => {
    const command = {
      project_id: first,
      source_location_id: second,
      destination_location_id: third,
      reason: 'Material delivery',
      items: [{ variant_id: first, unit: 'kg', quantity: '0.100001' }],
    };
    const raw = operationValuesFromRecord('request_create', command);
    const result = prepareOperationForm('request_create', raw);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.input).toEqual(command);
    expect(() =>
      operationValuesFromRecord('request_create', {
        ...command,
        items: [{ variant_id: first, unit: 'kg', quantity: 0.1 }],
      }),
    ).toThrow();
  });

  it('creates independent empty repeated rows and retains explicit false', () => {
    const definition = operationDefinitions.request_create!;
    const items = definition.fields.find((field) => field.key === 'items')!;
    expect(emptyRepeatedRow(items)).toEqual({
      variant_id: '',
      unit: '',
      quantity: '',
    });
    expect(emptyOperationValues('request_create').items).toEqual([]);
    const result = prepareOperationForm('save_inventory_locations', {
      name: 'Store',
      kind: 'central_store',
      site_project_id: '',
      active: false,
      notes: '',
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.input.active).toBe(false);
  });
});

describe('site planning date validation', () => {
  const values = {
    ...emptyOperationValues('save_project_milestones'),
    project_id: first,
    plan_id: second,
    name: 'Foundation',
    planned_start: '2028-02-29',
    planned_end: '2028-02-29',
  };

  it('allows leap days and same-day tasks', () => {
    const result = prepareOperationForm('save_project_milestones', values);
    expect(result.ok).toBe(true);
  });

  it('shows an inline issue for impossible and reversed dates', () => {
    for (const planned_end of ['2028-02-30', '2028-02-28']) {
      const result = prepareOperationForm('save_project_milestones', {
        ...values,
        planned_end,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.issues[0]?.path).toBe('planned_end');
    }
  });
});
