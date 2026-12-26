import { expect, it } from 'vitest';
import { interiorAreaSqft } from './interior-quotation';

it.each([
  ['8.25', '7.50', '61.88'],
  ['1.25', '1.23', '1.54'],
  ['1.01', '1.01', '1.02'],
  ['10.5', '4', '42.00'],
  ['9999.99', '9999.99', '99999800.00'],
  ['0.01', '0.01', '0.00'],
])('uses the same saved quantity for %s × %s', (length, width, expected) => {
  expect(interiorAreaSqft(length, width)).toBe(expected);
  expect(interiorAreaSqft(width, length)).toBe(expected);
});
it.each(['', '0', '-1', '01', '1.001', '10000', '1e2', 'Infinity'])(
  'does not invent a quantity for unfinished or invalid dimension %s',
  (value) => {
    expect(() => interiorAreaSqft(value, '1')).toThrow();
  },
);
