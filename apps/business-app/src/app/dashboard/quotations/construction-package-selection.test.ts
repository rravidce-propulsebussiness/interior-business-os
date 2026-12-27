import { describe, expect, it } from 'vitest';
import {
  initialConstructionPackageSelection,
  isSavedConstructionPackage,
  SAVED_PACKAGE_OPTION,
} from './construction-package-selection';

const packages = [
  { id: 'standard-id', code: 'STANDARD', name: 'Standard' },
  { id: 'premium-id', code: 'PREMIUM', name: 'Premium' },
];

describe('quotation studio saved-package recovery', () => {
  it('reopens an existing quotation with its saved active package', () => {
    expect(
      initialConstructionPackageSelection(
        packages,
        { package: { id: 'premium-id', code: 'PREMIUM' } },
        false,
        'sft',
        'standard-id',
      ),
    ).toBe('premium-id');
  });

  it('keeps existing floor data visible when the source package was deleted', () => {
    expect(
      initialConstructionPackageSelection(
        packages,
        { package: { id: 'deleted-package', code: 'TEST-BASIC-1800' } },
        false,
        'sft',
      ),
    ).toBe(SAVED_PACKAGE_OPTION);
  });

  it('does not silently replace an archived package with another package using the same code', () => {
    expect(
      initialConstructionPackageSelection(
        packages,
        { package: { id: 'retired-premium-id', code: 'PREMIUM' } },
        false,
        'sft',
      ),
    ).toBe(SAVED_PACKAGE_OPTION);
  });

  it('does not hide an older saved quote without package metadata', () => {
    expect(
      initialConstructionPackageSelection(packages, {}, false, 'sft'),
    ).toBe(SAVED_PACKAGE_OPTION);
  });

  it('respects requested packages only for genuinely new quotations', () => {
    expect(
      initialConstructionPackageSelection(
        packages,
        null,
        false,
        'sft',
        'standard-id',
      ),
    ).toBe('standard-id');
    expect(
      initialConstructionPackageSelection(packages, null, false, 'sft'),
    ).toBe('');
  });

  it('retains saved custom quotations in custom mode', () => {
    expect(
      initialConstructionPackageSelection(packages, null, true, 'sft'),
    ).toBe('custom');
    expect(
      initialConstructionPackageSelection(packages, null, false, 'custom'),
    ).toBe('custom');
  });
});

it('allows saving only the exact historical package captured by the current quotation', () => {
  const saved = { package: { id: 'archived-id', code: 'BASIC' } };
  expect(isSavedConstructionPackage(saved, 'archived-id')).toBe(true);
  expect(isSavedConstructionPackage(saved, 'unrelated-id')).toBe(false);
  expect(isSavedConstructionPackage(null, 'archived-id')).toBe(false);
  expect(
    isSavedConstructionPackage({ package: { code: 'BASIC' } }, undefined),
  ).toBe(false);
});

describe('legacy quotation package identity', () => {
  it('resolves a unique exact code and name without confusing another package using the code', () => {
    expect(
      initialConstructionPackageSelection(
        [
          ...packages,
          {
            id: 'other-premium-id',
            code: 'PREMIUM',
            name: 'Different premium package',
          },
        ],
        { package: { code: 'PREMIUM', name: 'Premium' } },
        false,
        'sft',
      ),
    ).toBe('premium-id');
  });

  it('keeps a historical package visible when its code is reused with a different name', () => {
    expect(
      initialConstructionPackageSelection(
        packages,
        { package: { code: 'PREMIUM', name: 'Historical premium package' } },
        false,
        'sft',
        'standard-id',
      ),
    ).toBe(SAVED_PACKAGE_OPTION);
  });

  it('does not choose among duplicate legacy code and name matches', () => {
    expect(
      initialConstructionPackageSelection(
        [
          ...packages,
          {
            id: 'duplicate-premium-id',
            code: 'PREMIUM',
            name: 'Premium',
          },
        ],
        { package: { code: 'PREMIUM', name: 'Premium' } },
        false,
        'sft',
      ),
    ).toBe(SAVED_PACKAGE_OPTION);
  });

  it('does not infer legacy identity when the saved package name is absent or empty', () => {
    for (const snapshot of [
      { code: 'PREMIUM' },
      { code: 'PREMIUM', name: '' },
    ]) {
      expect(
        initialConstructionPackageSelection(
          packages,
          { package: snapshot },
          false,
          'sft',
        ),
      ).toBe(SAVED_PACKAGE_OPTION);
    }
  });

  it('continues to prefer the exact saved ID when package labels change', () => {
    expect(
      initialConstructionPackageSelection(
        packages,
        {
          package: {
            id: 'premium-id',
            code: 'HISTORICAL-CODE',
            name: 'Historical name',
          },
        },
        false,
        'sft',
      ),
    ).toBe('premium-id');
  });
});
