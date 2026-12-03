import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InteriorBoqHome } from './interior-boq-home';

describe('interior BOQ home', () => {
  it('matches the cutlist app homepage workflow', () => {
    const html = renderToStaticMarkup(
      createElement(InteriorBoqHome, {
        recentProjects: [
          {
            id: 'project-1',
            name: 'Ahuja Residence',
            customer: 'Mr. Rakesh Ahuja',
            updatedAt: '2026-12-03T10:00:00Z',
          },
        ],
      }),
    );
    expect(html).toContain('Interior BOQ &amp; Factory Cutlist');
    expect(html).toContain('Create New Project');
    expect(html).toContain('Saved Projects');
    expect(html).toContain('Customers &amp; Leads');
    expect(html).toContain('View / Download');
    expect(html).toContain('Recycle Bin');
    expect(html).toContain('Cutlist Settings');
    expect(html).toContain('Recent Projects');
    expect(html).toContain('Ahuja Residence');
  });
});
