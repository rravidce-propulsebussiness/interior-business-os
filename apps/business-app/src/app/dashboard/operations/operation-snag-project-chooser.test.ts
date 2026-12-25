import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OperationSnagProjectChooser } from './operation-snag-project-chooser';
import { snagIds } from './operation-snag.test-fixtures';
describe('snag project navigation', () => {
  it('navigates an explicit project with no fabricated preparation identity', () => {
    const html = renderToStaticMarkup(
      createElement(OperationSnagProjectChooser, {
        projects: [{ id: snagIds.project, label: 'Visible project' }],
      }),
    );
    expect(html).toContain('snag_create?project=' + snagIds.project);
    expect(html).not.toContain('draft=');
    expect(html).toContain('maxLength="100"');
  });
  it('preserves the canonical 10000-page ceiling and 100-character search bound', () => {
    const render = (page: number, query = '') =>
      renderToStaticMarkup(
        createElement(OperationSnagProjectChooser, {
          projects: [],
          page,
          query,
          hasMore: true,
        }),
      );
    expect(render(9999)).toContain('page=10000');
    expect(render(10000)).not.toContain('More projects');
    expect(render(10001)).toContain('could not be confirmed');
    expect(render(1, 'x'.repeat(101))).toContain('could not be confirmed');
  });
});
