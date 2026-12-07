import { expect, it } from 'vitest';
import {
  generateQuotationBoq,
  newFootingType,
  reuseStructuralSteel,
} from '@business-os/core/construction-boq';
import { calculateSftEstimate } from '@business-os/core/sft-quotation';
import { withMemberBindingWire } from './boq-binding-wire';
import {
  applySteelCutOverrides,
  steelCutOverrideKey,
} from './boq-steel-cut-overrides';

it('keeps footing groups independent and uses edited beam and footing cuts in procurement', () => {
  const details = calculateSftEstimate({
    rows: [
      {
        kind: 'floor',
        name: 'Ground Floor',
        lengthFeet: '25',
        widthFeet: '40',
        heightFeet: '11',
        ratePerSqft: '1800',
      },
    ],
    materialIds: [],
    sections: [],
  });
  const { lines } = generateQuotationBoq({
    details,
    steelGrade: 'Fe550',
    splitBeamSlab: true,
    design: {
      columns: [],
      beams: [],
      plinthRunFeet: 0,
      footings: [0, 1].map((index) => ({
        ...newFootingType(index),
        label: 'F' + (index + 1),
        count: 2,
        lengthFeet: 5,
        widthFeet: 5,
        thicknessIn: 12,
        bottomBarDia: 12,
        bottomSpacingIn: 6,
      })),
      plinthBeams: [
        {
          label: 'PB1',
          count: 2,
          lengthFeet: 20,
          widthIn: 9,
          depthIn: 12,
          bars: '4-16',
          stirrupDia: 8,
          stirrupSpacingIn: 6,
        },
      ],
    },
  });
  const first = lines.find((line) => line.inputs.footingRef === 'F1')!;
  const second = lines.find((line) => line.inputs.footingRef === 'F2')!;
  const plinth = lines.find((line) => line.kind === 'quote-plinth-beam')!;
  const steel = (line: typeof first, diameter: number) =>
    line.outputs.find((output) => output.diameter === diameter)!;
  const footCuts = [{ count: 7, lengthMm: 4100 }];
  const beamCuts = [{ count: 15, lengthMm: 3500 }];
  const edits = {
    [steelCutOverrideKey(first, steel(first, 12))]: footCuts,
    [steelCutOverrideKey(plinth, steel(plinth, 16))]: beamCuts,
  };

  const manual = applySteelCutOverrides(lines, edits);
  const [f1, f2, beam] = [first, second, plinth].map(({ id }) =>
    manual.find((line) => line.id === id)!,
  ) as [typeof first, typeof first, typeof first];
  expect(steel(f1, 12).steelCuts).toEqual(footCuts);
  expect(steel(f2, 12).steelCuts).toEqual(steel(second, 12).steelCuts);
  expect(steel(beam, 16).steelCuts).toEqual(beamCuts);
  expect(steel(beam, 16).steelRuns).toBeUndefined();
  const priced = reuseStructuralSteel(manual, ['Foundation', 'Ground Floor']);
  const pricedBeam = priced.find((line) => line.id === plinth.id)!;
  expect(steel(pricedBeam, 16)).toMatchObject({
    quantity: 5,
    installedWeightKg: 82.96,
  });
  expect(
    withMemberBindingWire(priced, 40)
      .find((line) => line.id === plinth.id)
      ?.outputs.some(
        (output) => output.material === 'binding_wire' && output.quantity > 0,
      ),
  ).toBe(true);

  const zero = applySteelCutOverrides(lines, {
    [steelCutOverrideKey(plinth, steel(plinth, 16))]: [
      { count: 0, lengthMm: 3500 },
    ],
  }).find((line) => line.id === plinth.id)!;
  expect(steel(zero, 16)).toMatchObject({
    steelCuts: [],
    quantity: 0,
    installedWeightKg: 0,
  });
});
