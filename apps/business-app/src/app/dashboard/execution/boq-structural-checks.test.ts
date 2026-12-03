import { expect, it } from 'vitest';
import { structuralMeasurementWarnings } from './boq-structural-checks';
it('reports missing floor structure independently of entered Foundation columns', () => {
  const warnings = structuralMeasurementWarnings(
    [{ name: 'Ground Floor' }, { name: 'First Floor' }],
    [
      { section: 'Foundation', kind: 'quote-footings' },
      { section: 'Foundation', kind: 'quote-columns' },
    ],
  );
  expect(warnings).toHaveLength(7);
  expect(warnings).toContain('Foundation: Measurement pending — plinth beams.');
  expect(warnings).toContain('Ground Floor: Measurement pending — columns.');
  expect(warnings).toContain('First Floor: Measurement pending — slab panels.');
});
it('accepts measured manual entries and clears only the matching stage/work', () => {
  const warnings = structuralMeasurementWarnings(
    [],
    [
      { section: 'Foundation', kind: 'quote-footings' },
      { section: 'Foundation', kind: 'quote-columns' },
      {
        section: 'Foundation',
        kind: 'measured-geometry',
        inputs: { stageCategory: 'plinth' },
      },
    ],
  );
  expect(warnings).toEqual([]);
});
