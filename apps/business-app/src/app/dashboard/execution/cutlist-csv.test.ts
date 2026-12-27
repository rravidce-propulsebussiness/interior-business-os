import { expect, it } from 'vitest';
import { cutlistCsv } from './cutlist-csv';

it('exports board positions and quoted multilingual labels intact', () => {
  expect(
    cutlistCsv([
      ['Code', 'Panel'],
      ['A1', 'డోర్, 12"\nleft'],
      ['0', '-1.25'],
    ]),
  ).toBe('"Code","Panel"\r\n"A1","డోర్, 12""\nleft"\r\n"0","-1.25"');
});

it('keeps user-entered formulas as literal labels', () => {
  expect(cutlistCsv([['=1+1', '\t@a', ' +a', '-abc']])).toBe(
    `"'=1+1","'\t@a","' +a","'-abc"`,
  );
});
