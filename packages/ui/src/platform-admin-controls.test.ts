import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BrochurePlatformControls } from './platform-brochure-controls';
import { WebsitePlatformControls } from './platform-website-controls';

const saveAction = async () => ({ message: 'Saved' });

it('renders shared brochure plan controls and the existing release action', () => {
  const html = renderToStaticMarkup(
    createElement(BrochurePlatformControls, {
      plans: [{ id: 'one', name: 'Basic', configuration: { count: 5 } }],
      brochures: [
        {
          id: 'brochure',
          name: 'Sample brochure',
          organization: 'Sample company',
          status: 'suspended',
        },
      ],
      saveAction,
    }),
  );
  expect(html).toContain('Sample company');
  expect(html).toContain('Release to unpublished');
  expect(html).toContain('name="count"');
  expect(html).toContain('value="5"');
});

it('renders shared website settings and configurable plan limits', () => {
  const html = renderToStaticMarkup(
    createElement(WebsitePlatformControls, {
      baseDomain: 'sites.example.test',
      managedTls: true,
      plans: [{ id: 'one', name: 'Basic', configuration: { pages: 25 } }],
      allowedEmbeds: ['example.test'],
      disabledComponents: ['video'],
      saveAction,
      Icon: ({ name }) => createElement('span', null, name),
    }),
  );
  expect(html).toContain('sites.example.test');
  expect(html).toContain('name="pages"');
  expect(html).toContain('value="25"');
  expect(html).toContain('Save infrastructure');
  expect(html).toContain('Save plan capabilities');
});
