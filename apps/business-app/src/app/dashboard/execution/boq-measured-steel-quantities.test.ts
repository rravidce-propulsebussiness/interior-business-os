import { describe, expect, it } from 'vitest';
import { normalizeStructuralSettings } from '@business-os/core/construction-boq';
import { withMeasuredBindingWire } from './boq-binding-wire';
import {
  DEFAULT_LABOUR,
  evaluateLabour,
  labourMeasurements,
  measuredLabourQuantity,
} from './boq-labour';
import {
  correctSavedSmallConcrete,
  measuredOutputs,
  type MeasuredDimensions,
  type MeasuredOutput,
} from './boq-stage-measurements';

const settings = normalizeStructuralSettings({});
const dimensions: MeasuredDimensions = {
  count: 2,
  lengthFeet: 3,
  widthFeet: 2,
  depthFeet: 0.5,
  steelSets: [
    { dia: 12, count: 4, cutLengthFeet: 6 },
    { dia: 8, count: 2, cutLengthFeet: 4 },
  ],
};
const steelRows = (outputs: MeasuredOutput[]) =>
  outputs.filter((output) => output.material === 'steel');
const labourFor = (outputs: MeasuredOutput[], category: string) =>
  labourMeasurements([
    {
      id: 'small-rcc',
      name: 'Measured small RCC',
      section: 'Ground Floor',
      kind: 'measured-geometry',
      inputs: { stageCategory: category },
      outputs,
    },
  ]);

describe('explicit small RCC steel quantities', () => {
  it.each(['sajjas', 'shelves'] as const)(
    'retains purchased rods and concrete while exposing physical cuts for %s',
    (kind) => {
      const outputs = measuredOutputs(kind, dimensions, settings);
      const withoutSteel = measuredOutputs(
        kind,
        { ...dimensions, steelSets: [] },
        settings,
      );
      expect(outputs.filter((output) => output.material !== 'steel')).toEqual(
        withoutSteel,
      );
      expect(outputs[0]).toMatchObject({
        quantity: 0.17,
        unit: 'm³',
        rate: 0,
      });
      expect(
        outputs.find((output) => output.material === 'shuttering'),
      ).toMatchObject({ quantity: 22, unit: 'sqft' });
      const rods = steelRows(outputs);
      expect(rods).toHaveLength(2);
      expect(rods[0]).toMatchObject({
        diameter: 12,
        quantity: 2,
        rods: 2,
        unit: 'rod',
        weightKg: 21.67,
        installedWeightKg: 13,
        stockLengthMm: 12192,
      });
      expect(rods[1]).toMatchObject({
        diameter: 8,
        quantity: 1,
        rods: 1,
        unit: 'rod',
        weightKg: 4.82,
        installedWeightKg: 1.93,
        stockLengthMm: 12192,
      });
      expect(rods[0]?.steelCuts).toHaveLength(1);
      expect(rods[0]?.steelCuts?.[0]?.count).toBe(8);
      expect(rods[0]?.steelCuts?.[0]?.lengthMm).toBeCloseTo(1828.8, 6);
      expect(rods[1]?.steelCuts).toHaveLength(1);
      expect(rods[1]?.steelCuts?.[0]?.count).toBe(4);
      expect(rods[1]?.steelCuts?.[0]?.lengthMm).toBeCloseTo(1219.2, 6);
    },
  );

  it.each(['sajjas', 'shelves'] as const)(
    'uses installed weight for %s wire and bar-bending labour',
    (kind) => {
      const outputs = measuredOutputs(kind, dimensions, settings);
      const withWire = withMeasuredBindingWire(outputs, 8, 40);
      expect(
        withWire.filter((output) => output.material !== 'binding_wire'),
      ).toEqual(outputs);
      expect(
        withWire.filter((output) => output.material === 'binding_wire'),
      ).toMatchObject([{ quantity: 0.1, unit: 'kg' }]);
      expect(withMeasuredBindingWire(withWire, 8, 40)).toEqual(withWire);
      const labour = labourFor(withWire, kind);
      expect(
        measuredLabourQuantity(labour, 'bar-bending', 'Ground Floor', 'kg'),
      ).toBe(14.93);
      expect(
        evaluateLabour(
          {
            ...DEFAULT_LABOUR,
            method: 'itemwise',
            itemRates: { 'bar-bending': 10 },
            extras: [],
          },
          [{ name: 'Ground Floor', areaSqft: 1000 }],
          labour,
        ),
      ).toMatchObject({
        base: 149.3,
        extras: 0,
        total: 149.3,
        byStage: { 'Ground Floor': 149.3 },
      });
    },
  );

  it('keeps installed cuts when the stock length changes', () => {
    const original = measuredOutputs('sajjas', dimensions, settings);
    const shorter = measuredOutputs('sajjas', dimensions, {
      ...settings,
      stockBarFeet: 20,
    });
    expect(shorter.filter((output) => output.material !== 'steel')).toEqual(
      original.filter((output) => output.material !== 'steel'),
    );
    const rods = steelRows(shorter);
    expect(rods[0]).toMatchObject({
      quantity: 3,
      rods: 3,
      weightKg: 16.26,
      installedWeightKg: 13,
      stockLengthMm: 6096,
    });
    expect(rods[1]).toMatchObject({
      quantity: 1,
      rods: 1,
      weightKg: 2.41,
      installedWeightKg: 1.93,
      stockLengthMm: 6096,
    });
    expect(rods.map((row) => row.steelCuts)).toEqual(
      steelRows(original).map((row) => row.steelCuts),
    );
    expect(
      withMeasuredBindingWire(shorter, 8, 20).find(
        (output) => output.material === 'binding_wire',
      ),
    ).toMatchObject({ quantity: 0.1 });
    expect(
      measuredLabourQuantity(
        labourFor(shorter, 'sajjas'),
        'bar-bending',
        'Ground Floor',
        'kg',
      ),
    ).toBe(14.93);
  });

  it('matches installed and purchased weight for full stock cuts', () => {
    const rods = steelRows(
      measuredOutputs(
        'shelves',
        {
          ...dimensions,
          steelSets: [{ dia: 12, count: 1, cutLengthFeet: 40 }],
        },
        settings,
      ),
    );
    expect(rods).toHaveLength(1);
    expect(rods[0]).toMatchObject({
      quantity: 2,
      rods: 2,
      weightKg: 21.67,
      installedWeightKg: 21.67,
      steelCuts: [{ count: 2, lengthMm: 12192 }],
      stockLengthMm: 12192,
    });
  });

  it('omits zero-count cuts when saved quantity rounds to zero', () => {
    const outputs = measuredOutputs(
      'sajjas',
      {
        ...dimensions,
        steelSets: [{ dia: 12, count: 0.4, cutLengthFeet: 6 }],
      },
      settings,
    );
    // The retained stock planner represents this empty purchase as signed zero.
    expect(steelRows(outputs)[0]).toMatchObject({
      quantity: -0,
      rods: -0,
      weightKg: 0,
      installedWeightKg: 0,
      steelCuts: [],
    });
    expect(
      withMeasuredBindingWire(outputs, 8, 40).some(
        (output) => output.material === 'binding_wire',
      ),
    ).toBe(false);
    expect(
      measuredLabourQuantity(
        labourFor(outputs, 'sajjas'),
        'bar-bending',
        'Ground Floor',
        'kg',
      ),
    ).toBe(0);
  });

  it.each([
    { name: 'zero pieces', dia: 12, count: 0, cutLengthFeet: 6 },
    { name: 'negative pieces', dia: 12, count: -1, cutLengthFeet: 6 },
    { name: 'undersized diameter', dia: 5, count: 1, cutLengthFeet: 6 },
    { name: 'oversized diameter', dia: 41, count: 1, cutLengthFeet: 6 },
    { name: 'zero length', dia: 12, count: 1, cutLengthFeet: 0 },
    { name: 'beyond stock', dia: 12, count: 1, cutLengthFeet: 40.1 },
    { name: 'nonfinite length', dia: 12, count: 1, cutLengthFeet: NaN },
  ])('retains the existing rejection for $name', (steel) => {
    const outputs = measuredOutputs(
      'sajjas',
      { ...dimensions, steelSets: [steel] },
      settings,
    );
    expect(steelRows(outputs)).toEqual([]);
    expect(outputs).toEqual(
      measuredOutputs('sajjas', { ...dimensions, steelSets: [] }, settings),
    );
  });

  it('keeps standard shelf allowances provisional without cuts', () => {
    const outputs = measuredOutputs(
      'shelves',
      {
        count: 1,
        lengthFeet: 6,
        widthFeet: 8,
        depthFeet: 0,
        shelfStandard: true,
      },
      settings,
    );
    const steel = steelRows(outputs)[0];
    expect(steel?.weightKg).toBeGreaterThan(0);
    expect(steel?.source).toContain('Provisional');
    expect(steel).not.toHaveProperty('installedWeightKg');
    expect(steel).not.toHaveProperty('steelCuts');
    expect(steel).not.toHaveProperty('stockLengthMm');
  });

  it('restores physical cuts through legacy concrete correction', () => {
    const corrected = correctSavedSmallConcrete(
      {
        kind: 'measured-geometry',
        inputs: {
          stageCategory: 'sajjas',
          count: '2',
          lengthFeet: '3',
          widthFeet: '2',
          depthFeet: '0.5',
          steelSetsJson: JSON.stringify(dimensions.steelSets ?? []),
        },
        outputs: [
          {
            name: 'Old concrete',
            material: 'concrete_m20',
            quantity: 99,
            unit: 'm³',
          },
          {
            name: 'Entered shuttering rate',
            material: 'shuttering',
            quantity: 99,
            unit: 'sqft',
            rate: 125,
          },
        ],
      },
      settings,
    );
    expect(corrected).not.toBeNull();
    const outputs = corrected!;
    expect(outputs[0]).toMatchObject({ quantity: 0.17, rate: 0 });
    expect(outputs.some((output) => output.material === 'concrete_m20')).toBe(
      false,
    );
    expect(
      outputs.find((output) => output.material === 'shuttering'),
    ).toMatchObject({ quantity: 22, rate: 125 });
    expect(steelRows(outputs)).toEqual(
      steelRows(measuredOutputs('sajjas', dimensions, settings)),
    );
    expect(
      measuredLabourQuantity(
        labourFor(outputs, 'sajjas'),
        'bar-bending',
        'Ground Floor',
        'kg',
      ),
    ).toBe(14.93);
  });
});
