import { expect, it } from 'vitest';
import { refreshQuotationPackageSections } from './package-spec-refresh';
import { quotedSteelSpecification } from '@business-os/core/construction-boq';

it('loads package grades and allowances while preserving quote-only specifications', () => {
  const current = [
    { title: 'Steel / TMT', brand: '', grade: '', description: '' },
    { title: 'Customer provision', description: 'Retain customer-owned lift' },
  ];
  const source = [
    {
      title: 'Steel / TMT',
      brand: 'Vizag',
      grade: 'Fe550',
      description: 'Minimum Fe550',
    },
    {
      title: 'Main door',
      description: 'Teak',
      unit: 'door',
      allowanceValue: '50000',
      pricingTreatment: 'allowance',
    },
    { title: 'Floor area price defaults', description: '{"heightFeet":"10"}' },
  ];
  const refreshed = refreshQuotationPackageSections(current, source);
  expect(quotedSteelSpecification(refreshed)).toEqual({
    brand: 'Vizag',
    grade: 'Fe550',
  });
  expect(refreshed.find((s) => s.title === 'Main door')).toMatchObject({
    unit: 'door',
    allowanceValue: '50000',
    pricingTreatment: 'allowance',
  });
  expect(
    refreshed.find((s) => s.title === 'Customer provision')?.description,
  ).toBe('Retain customer-owned lift');
  expect(refreshed.some((s) => s.title === 'Floor area price defaults')).toBe(
    false,
  );
  expect(current[0]!.grade).toBe('');
});
it('refuses to drop custom rows when a refreshed package would overflow', () => {
  const source = Array.from({ length: 32 }, (_, i) => ({
    title: `Item ${i}`,
    description: 'Included',
  }));
  expect(() =>
    refreshQuotationPackageSections(
      [{ title: 'Custom', description: 'Keep' }],
      source,
    ),
  ).toThrow('custom specifications');
});
