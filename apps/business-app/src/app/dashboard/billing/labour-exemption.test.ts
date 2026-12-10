import { describe, expect, it } from 'vitest';
import { qualifiesForPureLabourResidentialExemption } from './labour-exemption';

const eligible = {
  reason: 'pure_labour_single_residential',
  noMaterialsConfirmed: true,
  singleResidenceConfirmed: true,
  lines: [{ hsnSac: '9954' }],
};

describe('pure-labour residential GST exemption', () => {
  it('accepts only confirmed 9954 pure labour for one stand-alone residence', () => {
    expect(qualifiesForPureLabourResidentialExemption(eligible)).toBe(true);
  });

  it('rejects material contracts, complexes and non-9954 items', () => {
    expect(
      qualifiesForPureLabourResidentialExemption({
        ...eligible,
        noMaterialsConfirmed: false,
      }),
    ).toBe(false);
    expect(
      qualifiesForPureLabourResidentialExemption({
        ...eligible,
        singleResidenceConfirmed: false,
      }),
    ).toBe(false);
    expect(
      qualifiesForPureLabourResidentialExemption({
        ...eligible,
        lines: [{ hsnSac: '4412' }],
      }),
    ).toBe(false);
  });
});
