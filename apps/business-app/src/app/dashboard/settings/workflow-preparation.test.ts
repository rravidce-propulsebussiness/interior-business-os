import { describe, expect, it } from 'vitest';
import { companyConstructionStages } from '@business-os/core/company-construction-defaults';
import { workflowPreparationRows } from './workflow-preparation';

const rows = [
  {
    id: 'foundation',
    name: ' ',
    description: '  Unfinished description  ',
    repeatsPerFloor: false,
    days: 0,
    items: [
      {
        id: 'one',
        kind: 'work',
        title: '',
        days: 0,
        guideVideoUrl: 'http://unfinished',
      },
    ],
  },
];

describe('local workflow preparation', () => {
  it('preserves incomplete text without making it publishable', () => {
    expect(workflowPreparationRows.parse(rows)).toEqual(rows);
    expect(companyConstructionStages.safeParse(rows).success).toBe(false);
  });

  it('rejects malformed rows, repeated identifiers and unbounded fields', () => {
    expect(workflowPreparationRows.safeParse([null]).success).toBe(false);
    expect(workflowPreparationRows.safeParse([...rows, ...rows]).success).toBe(
      false,
    );
    const oversized = [{ ...rows[0], name: 'x'.repeat(1001) }];
    expect(workflowPreparationRows.safeParse(oversized).success).toBe(false);
  });
});
