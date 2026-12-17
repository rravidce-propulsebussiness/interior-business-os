import { describe, expect, it } from 'vitest';
import {
  brochureTemplateForInterest,
  classifyLeadServiceInterest,
  confirmedLeadBrochureLinks,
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
  const links = {
    constructionUrl: 'https://example.com/construction.pdf',
    interiorsUrl: 'https://example.com/interiors.pdf',
  };

  it('prefers the submitted service over the form name', () => {
    expect(
      confirmedLeadBrochureLinks({
        ...links,
        service: 'Interiors',
        formName: 'Construction enquiry',
      }),
    ).toEqual([{ label: 'Interiors brochure', url: links.interiorsUrl }]);
  });

  it('uses the form for a blank service and sends both for a mixed enquiry', () => {
    expect(
      confirmedLeadBrochureLinks({
        ...links,
        service: '',
        formName: 'June Construction Form-copy',
      }).map(({ url }) => url),
    ).toEqual([links.constructionUrl]);
    expect(
      confirmedLeadBrochureLinks({
        ...links,
        service: 'Both',
        formName: 'June Construction Form-copy',
      }).map(({ url }) => url),
    ).toEqual([links.constructionUrl, links.interiorsUrl]);
  });

  it('shares a common brochure once and skips a missing or unusable link', () => {
    expect(
      confirmedLeadBrochureLinks({
        ...links,
        interiorsUrl: links.constructionUrl,
        service: 'Both',
        formName: '',
      }),
    ).toEqual([{ label: 'Company brochure', url: links.constructionUrl }]);
    expect(
      confirmedLeadBrochureLinks({
        ...links,
        interiorsUrl: 'http://example.com/interiors.pdf',
        service: 'Interiors',
        formName: '',
      }),
    ).toEqual([]);
  });
});
