import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InteriorBoqHome } from './interior-boq-home';

describe('interior BOQ home', () => {
  it('matches the cutlist app homepage workflow', () => {
    const html = renderToStaticMarkup(createElement(InteriorBoqHome));
    expect(html).toContain('Interior BOQ &amp; Factory Cutlist');
    expect(html).toContain('Create New Project');
    expect(html).toContain('Saved Projects');
    expect(html).toContain('Customers &amp; Leads');
    expect(html).toContain('View / Download');
    expect(html).toContain('Recycle Bin');
    expect(html).toContain('Cutlist Settings');
    expect(html).toContain('Prepared Cutlists');
  });
});
