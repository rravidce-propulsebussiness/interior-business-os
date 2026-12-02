import { describe, expect, it } from 'vitest';
import { belongsToBoqService } from './boq-service-scope';
const industries = [
  { id: 'inside', key: 'interior' },
  { id: 'build', key: 'construction' },
];
describe('BOQ service separation', () => {
  it('never includes deleted/archived leads in either selector', () => {
    for (const service of ['interior', 'construction'] as const)
      expect(
        belongsToBoqService(
          { lifecycle: 'archived', service_type: service },
          service,
          industries,
        ),
      ).toBe(false);
  });
  it('uses explicit service ahead of an obsolete industry', () => {
    expect(
      belongsToBoqService(
        { service_type: 'Interiors', industry_id: 'build' },
        'interior',
        industries,
      ),
    ).toBe(true);
    expect(
      belongsToBoqService(
        { service_type: 'Construction', industry_id: 'inside' },
        'interior',
        industries,
      ),
    ).toBe(false);
  });
  it('supports industry-only legacy leads and projects', () => {
    expect(
      belongsToBoqService({ industry_id: 'inside' }, 'interior', industries),
    ).toBe(true);
    expect(
      belongsToBoqService(
        { project_type: 'residential', industry_id: 'build' },
        'construction',
        industries,
      ),
    ).toBe(true);
  });
  it('does not infer a service for unclassified records', () => {
    expect(
      belongsToBoqService({ service_type: '' }, 'interior', industries),
    ).toBe(false);
    expect(
      belongsToBoqService(
        { project_type: 'unknown' },
        'construction',
        industries,
      ),
    ).toBe(false);
  });
});
