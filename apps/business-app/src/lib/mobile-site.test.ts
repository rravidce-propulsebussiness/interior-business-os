import { it, expect } from 'vitest';
import { projectSiteRows } from '../app/dashboard/projects/site-projection';
it('requires the authorized project and excludes unrelated site and media fields', () => {
  const sample = {
    project: { id: 'a', name: 'Home', private: 'secret' },
    stage: 'execution',
    role: 'site_engineer',
    reports: [{ id: 'report', worker_count: 5, private: 'secret' }],
    media: ['secret'],
  };
  expect(projectSiteRows('b', sample)).toBeNull();
  expect(JSON.stringify(projectSiteRows('a', sample))).not.toContain('secret');
  expect(projectSiteRows('a', sample)?.reports).toEqual([
    { id: 'report', worker_count: 5, project_id: 'a' },
  ]);
  expect(() =>
    projectSiteRows('a', {
      ...sample,
      checks: [{ project_id: 'b', id: 'one' }],
    }),
  ).toThrow();
});
