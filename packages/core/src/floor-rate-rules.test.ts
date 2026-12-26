import { describe, expect, it } from 'vitest';
import {
  FLOOR_RATE_TITLE,
  applyPackageFloorHeight,
  hasPackageFloorHeightSource,
  linkedPackageFloorHeight,
  readPackageFloorHeight,
  readSpecificationFloorHeight,
  resolveSnapshotFloorHeight,
  writeFloorRateDefaults,
} from './floor-rate-rules';

import {
  calculateSftEstimate,
  editableSftRows,
  encodeSftEstimate,
  parseSftEstimate,
  sftEstimateInputSchema,
} from './sft-quotation';

const emptyRates = { parking: '', penthouse: '' };
const steel = {
  title: 'Steel',
  description: 'TMT specification',
  brand: 'JSW',
  grade: 'Fe 550',
  allowancePerSqft: '',
};
const specification = (height: string) => ({
  ...steel,
  title: 'Plinth and floor-to-floor heights',
  description:
    'Plinth up to 2 ft above existing road level; floor-to-floor finished height ' +
    height +
    ' ft. Quote structural slab thickness separately from approved drawing.',
});
const metadata = (heightFeet: unknown) => ({
  ...steel,
  title: FLOOR_RATE_TITLE,
  description: JSON.stringify({ heightFeet }),
});

describe('written package height recovery', () => {
  it('reads explicit legacy heights without confusing the plinth or other sections', () => {
    for (const height of ['10', '11', '10.5'])
      expect(readPackageFloorHeight([specification(height)])).toBe(height);
    expect(
      readSpecificationFloorHeight([
        specification('10'),
        specification('10.00'),
      ]),
    ).toBe('10');
    expect(
      readPackageFloorHeight([
        { ...steel, description: 'floor-to-floor finished height 10 ft.' },
      ]),
    ).toBe('');
    expect(
      readPackageFloorHeight([
        {
          ...specification('10'),
          description: 'Plinth up to 2 ft above existing road level.',
        },
      ]),
    ).toBe('');
  });

  it('rejects conflicting, unsupported and ambiguous written heights', () => {
    expect(
      readPackageFloorHeight([specification('10'), specification('11')]),
    ).toBe('');
    const descriptions = [
      'floor-to-floor height 10 ft to 12 ft.',
      'floor-to-floor height 10 ft, 12 ft.',
      'floor-to-floor height 10 ft; or 12 ft.',
      'floor-to-floor clear height 12 ft.',
      'floor-to-floor height 0 ft.',
      'floor-to-floor height 10000 ft.',
    ];
    for (const description of descriptions) {
      const ambiguous = { ...specification('10'), description };
      expect(readPackageFloorHeight([ambiguous])).toBe('');
      expect(
        readPackageFloorHeight([specification('10'), ambiguous]),
      ).toBe('');
    }
  });
});

describe('explicit package height metadata', () => {
  it('keeps explicit values authoritative, including clear and invalid values', () => {
    expect(
      readPackageFloorHeight([metadata('12'), specification('10')]),
    ).toBe('12');
    for (const value of ['', '0', '-1', 'invalid', '10000', null, 12]) {
      const source = [metadata(value), specification('10')];
      expect(hasPackageFloorHeightSource(source)).toBe(true);
      expect(readPackageFloorHeight(source)).toBe('');
    }
    for (const description of ['not JSON', 'null', '[]']) {
      expect(
        readPackageFloorHeight([
          { ...metadata('12'), description },
          specification('10'),
        ]),
      ).toBe('');
    }
    expect(
      readPackageFloorHeight([
        { ...metadata('12'), description: '{"parking":"800"}' },
        specification('10'),
      ]),
    ).toBe('10');
  });

  it('updates a written scalar without mutating the original specification or plinth', () => {
    const source = [specification('10')];
    const saved = writeFloorRateDefaults(source, emptyRates, 32, '11');
    expect(readPackageFloorHeight(saved)).toBe('11');
    expect(saved[0]?.description).toContain('finished height 11 ft.');
    expect(saved[0]?.description).toContain('Plinth up to 2 ft');
    expect(source[0]?.description).toContain('finished height 10 ft.');
    expect(
      readPackageFloorHeight(
        saved.filter((section) => section.title !== FLOOR_RATE_TITLE),
      ),
    ).toBe('11');
  });

  it('retains an explicit clear through rate edits and later live package changes', () => {
    const sources = [[specification('10')], [metadata('10')]];
    for (const source of sources) {
      const cleared = writeFloorRateDefaults(source, emptyRates, 32, '');
      expect(hasPackageFloorHeightSource(cleared)).toBe(true);
      expect(readPackageFloorHeight(cleared)).toBe('');
      const marker = cleared.find(
        (section) => section.title === FLOOR_RATE_TITLE,
      );
      expect(JSON.parse(marker?.description ?? '{}').heightFeet).toBe('');
      const rateEdit = writeFloorRateDefaults(
        cleared,
        { parking: '800', penthouse: '' },
        32,
      );
      expect(readPackageFloorHeight(rateEdit)).toBe('');
      expect(resolveSnapshotFloorHeight(rateEdit, '12')).toBe('');
    }
    expect(writeFloorRateDefaults([], emptyRates, 32)).toEqual([]);
    expect(writeFloorRateDefaults([], emptyRates, 32, '')).toEqual([]);
    const full = Array.from({ length: 32 }, (_, index) => ({
      ...steel,
      title: 'Specification ' + index,
    }));
    expect(writeFloorRateDefaults(full, emptyRates, 32, '')).toEqual(full);
    const written = specification('10');
    expect(
      writeFloorRateDefaults([written], emptyRates, 32, '')[0],
    ).toEqual(written);
  });
});

describe('saved quotation height precedence', () => {
  it('uses the live fallback only when the saved source is absent', () => {
    expect(
      resolveSnapshotFloorHeight([specification('10')], '11'),
    ).toBe('10');
    const blockedSources = [
      [metadata('')],
      [metadata('invalid')],
      [specification('10'), specification('11')],
      [{ ...specification('10'), description: '' }],
    ];
    for (const sections of blockedSources)
      expect(resolveSnapshotFloorHeight(sections, '12')).toBe('');
    expect(hasPackageFloorHeightSource([steel])).toBe(false);
    expect(resolveSnapshotFloorHeight([steel], '11')).toBe('11');
    for (const fallback of ['', '0', '-1', 'invalid', '10000'])
      expect(resolveSnapshotFloorHeight([], fallback)).toBe('');
  });

  it('fills only missing floor heights and leaves all other dimensions unchanged', () => {
    const rows: {
      kind?: 'floor' | 'additional';
      heightFeet: string;
      areaSqft: string;
    }[] = [
      { kind: 'floor', heightFeet: '12', areaSqft: '1000' },
      { kind: 'floor', heightFeet: '', areaSqft: '900' },
      { heightFeet: '', areaSqft: '800' },
      { kind: 'additional', heightFeet: '', areaSqft: '100' },
    ];
    const result = applyPackageFloorHeight(
      rows,
      resolveSnapshotFloorHeight([specification('10')], '11'),
    );
    expect(result.map((row) => row.heightFeet)).toEqual([
      '12',
      '10',
      '10',
      '',
    ]);
    expect(result.map((row) => row.areaSqft)).toEqual(
      rows.map((row) => row.areaSqft),
    );
    expect(result[0]).toBe(rows[0]);
    expect(result[3]).toBe(rows[3]);
    expect(rows[1]?.heightFeet).toBe('');
    expect(
      applyPackageFloorHeight(
        rows,
        resolveSnapshotFloorHeight([metadata('')], '11'),
      ),
    ).toBe(rows);
  });

  it('requires the exact saved package or an unambiguous legacy code and name', () => {
    const packages = [
      {
        id: 'a',
        code: 'PREMIUM',
        name: 'Premium',
        specSections: [specification('10')],
      },
      {
        id: 'b',
        code: 'BASIC',
        name: 'Basic',
        specSections: [specification('11')],
      },
    ];
    expect(
      linkedPackageFloorHeight(
        { id: 'a', code: 'PREMIUM', name: 'Premium' },
        packages,
      ),
    ).toBe('10');
    expect(
      linkedPackageFloorHeight(
        { id: 'missing', code: 'PREMIUM', name: 'Premium' },
        packages,
      ),
    ).toBe('');
    const legacy = { code: 'PREMIUM', name: 'Premium' };
    expect(linkedPackageFloorHeight(legacy, packages)).toBe('10');
    expect(
      linkedPackageFloorHeight(legacy, [
        ...packages,
        { ...packages[0]!, id: 'duplicate' },
      ]),
    ).toBe('');
    expect(linkedPackageFloorHeight(undefined, packages)).toBe('');
  });
});

describe('quotation height snapshot persistence', () => {
  const input = {
    rows: [
      {
        kind: 'floor' as const,
        name: 'Ground Floor',
        lengthFeet: '20',
        widthFeet: '30',
        heightFeet: '',
        ratePerSqft: '1000',
      },
      {
        kind: 'floor' as const,
        name: 'First Floor',
        lengthFeet: '20',
        widthFeet: '30',
        heightFeet: '12',
        ratePerSqft: '1000',
      },
    ],
    materialIds: [],
    sections: [specification('10')],
  };

  it('preserves an explicit clear after metadata filtering, encoding and live package drift', () => {
    const cleared = writeFloorRateDefaults(input.sections, emptyRates, 32, '');
    const details = calculateSftEstimate({
      ...input,
      packageFloorHeightFeet: readPackageFloorHeight(cleared),
      sections: cleared.filter((section) => section.title !== FLOOR_RATE_TITLE),
    });
    const restored = parseSftEstimate(encodeSftEstimate(details))!;
    expect(restored.packageFloorHeightFeet).toBe('');
    expect(readPackageFloorHeight(restored.sections ?? [])).toBe('10');
    const height = resolveSnapshotFloorHeight(
      restored.sections ?? [],
      '14',
      restored.packageFloorHeightFeet,
    );
    expect(height).toBe('');
    const rows = editableSftRows(restored);
    expect(applyPackageFloorHeight(rows, height)).toBe(rows);
    expect(rows.map((row) => row.heightFeet)).toEqual(['', '12']);
    expect(restored.total).toBe(calculateSftEstimate(input).total);
    expect(restored.totalAreaSqft).toBe('1200.00');
  });

  it('preserves a resolved ambiguous source even if its written section later disappears', () => {
    const sections = [specification('10'), specification('11')];
    const height = resolveSnapshotFloorHeight(sections, '14');
    const stored = calculateSftEstimate({
      ...input,
      sections: [],
      packageFloorHeightFeet: height,
    });
    const restored = parseSftEstimate(encodeSftEstimate(stored))!;
    expect(
      resolveSnapshotFloorHeight(
        restored.sections ?? [],
        '15',
        restored.packageFloorHeightFeet,
      ),
    ).toBe('');
  });

  it('retains a numeric snapshot and keeps older snapshots without the field readable', () => {
    const saved = calculateSftEstimate({
      ...input,
      packageFloorHeightFeet: '10',
    });
    const restored = parseSftEstimate(encodeSftEstimate(saved))!;
    const height = resolveSnapshotFloorHeight(
      restored.sections ?? [],
      '14',
      restored.packageFloorHeightFeet,
    );
    expect(height).toBe('10');
    expect(
      applyPackageFloorHeight(editableSftRows(restored), height).map(
        (row) => row.heightFeet,
      ),
    ).toEqual(['10', '12']);
    const legacy = calculateSftEstimate({ ...input, sections: [] });
    const legacyRestored = parseSftEstimate(
      'SFT_ESTIMATE_V1:' + JSON.stringify(legacy),
    )!;
    expect(legacyRestored).not.toHaveProperty('packageFloorHeightFeet');
    expect(
      resolveSnapshotFloorHeight(
        legacyRestored.sections ?? [],
        '11',
        legacyRestored.packageFloorHeightFeet,
      ),
    ).toBe('11');
  });

  it('strictly validates the optional snapshot value without making invalid values implicit defaults', () => {
    for (const value of ['', '10', '10.5']) {
      expect(
        sftEstimateInputSchema.safeParse({
          ...input,
          packageFloorHeightFeet: value,
        }).success,
      ).toBe(true);
    }
    for (const value of ['0', '-1', '10000', 'invalid', 10, null]) {
      expect(
        sftEstimateInputSchema.safeParse({
          ...input,
          packageFloorHeightFeet: value,
        }).success,
      ).toBe(false);
      expect(
        resolveSnapshotFloorHeight([specification('10')], '11', value),
      ).toBe('');
    }
  });
});
