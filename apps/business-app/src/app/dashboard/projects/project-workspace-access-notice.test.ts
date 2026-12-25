import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { ProjectWorkspaceAccessNotice } from './project-workspace-access-notice';
describe('explicit canonical panel access explanation', () => {
  it('shows exact excluded panels without claiming empty registers', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectWorkspaceAccessNotice, {
        deniedPanels: [
          'Field work and checklists',
          'Contract and payment details',
        ],
      }),
    );
    expect(html).toContain('aria-label="Project panel access"');
    expect(html).toContain('<li>Field work and checklists</li>');
    expect(html).toContain('<li>Contract and payment details</li>');
    expect(html).toContain('does not confirm that no records exist');
    expect(html).not.toContain('No records found');
  });
  it.each([undefined, []])(
    'does not manufacture a permission denial for %j',
    (deniedPanels) =>
      expect(
        renderToStaticMarkup(
          createElement(ProjectWorkspaceAccessNotice, { deniedPanels }),
        ),
      ).toBe(''),
  );
  it('escapes and deduplicates exact display labels', () => {
    const html = renderToStaticMarkup(
      createElement(ProjectWorkspaceAccessNotice, {
        deniedPanels: ['<payment>', '<payment>'],
      }),
    );
    expect(html.match(/<li>/g)).toHaveLength(1);
    expect(html).toContain('&lt;payment&gt;');
  });
});
