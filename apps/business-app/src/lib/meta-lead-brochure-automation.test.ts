import { describe, expect, it } from 'vitest';
import {
  brochureTemplateForInterest,
  classifyLeadServiceInterest,
  confirmedLeadBrochureKinds,
  isLeadBrochureUrl,
} from './meta-lead-brochure-automation';

describe('Meta lead brochure automation', () => {
  it.each([
    ['Home construction', 'construction'],
    ['I need a new building', 'construction'],
    ['Interior design', 'interiors'],
    ['Furnishing', 'interiors'],
    ['Construction and interiors', 'both'],
    ['Both', 'both'],
    ['', 'unknown'],
    ['Not sure yet', 'unknown'],
  ] as const)('classifies %s as %s', (answer, expected) => {
    expect(classifyLeadServiceInterest(answer)).toBe(expected);
  });

  it('uses one brochure template for a single interest and a carousel otherwise', () => {
    expect(brochureTemplateForInterest('construction')).toBe('service');
    expect(brochureTemplateForInterest('interiors')).toBe('service');
    expect(brochureTemplateForInterest('both')).toBe('carousel');
    expect(brochureTemplateForInterest('unknown')).toBe('carousel');
  });
});

describe('brochures with the confirmed quotation', () => {
  it('prefers the submitted service over the form name', () => {
    expect(
      confirmedLeadBrochureKinds('Interiors', 'Construction enquiry'),
    ).toEqual(['interiors']);
  });
  it('uses the form for a blank service and sends both for a mixed enquiry', () => {
    expect(
      confirmedLeadBrochureKinds('', 'June Construction Form-copy'),
    ).toEqual(['construction']);
    expect(
      confirmedLeadBrochureKinds('Both', 'June Construction Form-copy'),
    ).toEqual(['construction', 'interiors']);
    expect(confirmedLeadBrochureKinds('', 'General enquiry')).toEqual([
      'construction',
      'interiors',
    ]);
  });
  it('requires HTTPS without embedded credentials', () => {
    expect(isLeadBrochureUrl('https://example.com/interiors.pdf')).toBe(true);
    expect(isLeadBrochureUrl('http://example.com/interiors.pdf')).toBe(false);
    expect(
      isLeadBrochureUrl('https://private:secret@example.com/interiors.pdf'),
    ).toBe(false);
  });
});
