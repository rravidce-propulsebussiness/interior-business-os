import { test, expect, chromium, type Page } from '@playwright/test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';

async function saved(page: Page) {
  await expect(
    page.getByText('Saved locally · not submitted', { exact: true }),
  ).toBeVisible();
}
async function offlineReady(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}
async function removeSyntheticAttachmentPayload(page: Page) {
  await page.evaluate(async () => {
    const vaults = (await indexedDB.databases()).filter(({ name }) =>
      name?.startsWith('business-os-v3-attachments-'),
    );
    const name = vaults[0]?.name;
    if (vaults.length !== 1 || !name) throw new Error('Invalid test vault');
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('files', 'readwrite');
        const files = transaction.objectStore('files');
        const keys = files.getAllKeys();
        keys.onsuccess = () => {
          if (keys.result.length === 1) files.delete(keys.result[0]!);
          else transaction.abort();
        };
        transaction.oncomplete = () => {
          db.close();
          resolve();
        };
        transaction.onabort = () => {
          db.close();
          reject(transaction.error ?? new Error('Expected one synthetic file'));
        };
      };
    });
  });
}
async function newLead(page: Page, name: string) {
  await page.goto('/modules/leads');
  await page
    .getByRole('button', { name: 'New local draft', exact: true })
    .click();
  await saved(page);
  const field = page.getByRole('textbox', { name: /^Name/ });
  await expect(field).toHaveAttribute('data-testid', 'draft-field:name');
  await field.pressSequentially(name);
  await saved(page);
  await expect(field).toHaveValue(name);
}

test('shared desktop and mobile workspace renders without runtime errors or page overflow', async ({
  page,
}, info) => {
  const errors: string[] = [];
  const external: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (
      /^https?:/.test(request.url()) &&
      !request.url().startsWith('http://127.0.0.1:4173/')
    )
      external.push(request.url());
  });
  const started = performance.now();
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Your business, in focus' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'L Leads', exact: true }).click();
  const leadsHeading = page.getByTestId('workspace-heading:/modules/leads');
  await expect(leadsHeading).toHaveText('Leads');
  await expect(
    page.getByRole('button', { name: 'Open Sample villa enquiry' }),
  ).toBeVisible();
  const firstWorkspaceMs = performance.now() - started;
  await page.screenshot({
    path: info.outputPath('desktop.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole('button', { name: 'Open Sample villa enquiry' }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath('mobile.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
  await info.attach('desktop-browser-timing.json', {
    body: JSON.stringify({
      firstWorkspaceMs,
      device: 'headless Chromium test host',
      representativePhone: false,
    }),
    contentType: 'application/json',
  });
});

test('lead drafts survive reload and offline navigation', async ({
  page,
  context,
}) => {
  await newLead(page, 'Offline draft acceptance');
  const path = new URL(page.url()).pathname;
  await offlineReady(page);
  await expect(page.getByRole('textbox', { name: /^Name/ })).toHaveValue(
    'Offline draft acceptance',
  );
  await context.setOffline(true);
  await page
    .getByRole('textbox', { name: /^Name/ })
    .fill('Edited with no network');
  const followUp = page.getByRole('textbox', { name: 'Follow-up date' });
  await followUp.fill('2027-02-29');
  await expect(
    page.getByText('Enter a valid date in YYYY-MM-DD format.'),
  ).toBeVisible();
  await followUp.fill('2028-02-29');
  const note = page.getByRole('textbox', { name: 'Follow-up note' });
  await note.fill('Confirm the site visit');
  await saved(page);
  await page.goto('/modules/leads');
  await expect(
    page.getByRole('button', { name: 'Open Edited with no network' }),
  ).toBeVisible();
  await expect(
    page.getByText('Follow-up 2028-02-29', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Due follow-ups' }).click();
  const through = page.getByRole('textbox', { name: 'Follow-ups due through' });
  await through.fill('2028-02-28');
  await expect(page.getByText('No follow-ups due')).toBeVisible();
  await through.fill('2028-02-29');
  await expect(
    page.getByRole('button', { name: 'Open Edited with no network' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open Sample villa enquiry' }),
  ).toHaveCount(0);
  await page.goto(path);
  await expect(page.getByRole('textbox', { name: /^Name/ })).toHaveValue(
    'Edited with no network',
  );
  await expect(followUp).toHaveValue('2028-02-29');
  await expect(note).toHaveValue('Confirm the site visit');
  await page.getByRole('button', { name: 'Complete follow-up' }).click();
  await saved(page);
  await page.goto('/modules/leads');
  await expect(
    page.getByText('Completed follow-up 2028-02-29', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Due follow-ups' }).click();
  await through.fill('2028-02-29');
  await expect(page.getByText('No follow-ups due')).toBeVisible();
  await page.goto(path);
  await page.getByRole('button', { name: 'Reopen follow-up' }).click();
  await saved(page);
  await page.goto('/modules/leads');
  await page.getByRole('button', { name: 'Due follow-ups' }).click();
  await through.fill('2028-02-29');
  await expect(
    page.getByRole('button', { name: 'Open Edited with no network' }),
  ).toBeVisible();
  await context.setOffline(false);
});

test('lead links to one editable customer draft after offline reload', async ({
  page,
  context,
}) => {
  const leadName = 'Ananya Synthetic Enquiry';
  await newLead(page, leadName);
  const leadPath = new URL(page.url()).pathname;
  await page.getByRole('textbox', { name: /^Phone/ }).fill('+1 202 555 0107');
  await saved(page);
  await offlineReady(page);
  await context.setOffline(true);

  const linkedDraft = page.getByRole('button', {
    name: 'Open linked customer draft',
  });
  await linkedDraft.click();
  const customer = page.getByRole('textbox', { name: /^Customer name/ });
  await expect(customer).toHaveValue(leadName);
  await expect(page.getByRole('textbox', { name: /^Phone/ })).toHaveValue(
    '+1 202 555 0107',
  );
  const customerPath = new URL(page.url()).pathname;
  await customer.fill('Ananya Customer Draft');
  await saved(page);

  await page.goto(leadPath);
  await expect(page.getByRole('textbox', { name: /^Name/ })).toHaveValue(
    leadName,
  );
  await linkedDraft.click();
  await expect(page).toHaveURL(customerPath);
  await expect(customer).toHaveValue('Ananya Customer Draft');
  await context.setOffline(false);
});

// Compare the actual exported application's semantic UI, not a second
// offline renderer. Only the fixed-size header indicator is excluded.
async function workspacePresentation(page: Page) {
  return page.evaluate(() => {
    const navigation = document.querySelector(
      '[data-testid="workspace-navigation"]',
    );
    const content = document.querySelector('[data-testid="workspace-content"]');
    if (!navigation || !content)
      throw new Error('Workspace regions are missing');
    const dimensions = (node: Element) => {
      const box = node.getBoundingClientRect();
      return [box.x, box.y, box.width, box.height].map((value) =>
        Math.round(value),
      );
    };
    return [navigation, content].map((region) => ({
      dimensions: dimensions(region),
      text: region.textContent?.replace(/\s+/g, ' ').trim(),
      controls: [
        ...region.querySelectorAll(
          'input,textarea,button,[role="button"],[role="link"],[role="switch"],[role="checkbox"],[role="radio"],a',
        ),
      ].map((node) => ({
        role: node.getAttribute('role') ?? node.tagName,
        name: node.getAttribute('aria-label') ?? node.textContent?.trim(),
        value: 'value' in node ? String(node.value) : null,
        disabled:
          node.getAttribute('aria-disabled') ?? node.hasAttribute('disabled'),
        checked:
          node.getAttribute('aria-checked') ??
          ('checked' in node ? node.checked : null),
        selected: node.getAttribute('aria-selected'),
        dimensions: dimensions(node),
      })),
    }));
  });
}

test('the exported workspace keeps its UI, navigation and draft values across connection changes', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const connectivity = page.getByTestId('workspace-connectivity');
  await newLead(page, 'Connection parity draft');
  const draftPath = new URL(page.url()).pathname;
  await offlineReady(page);
  const pages = [
    {
      path: '/',
      heading: 'Your business, in focus',
      ready: 'Work wherever you are',
    },
    {
      path: '/modules/leads',
      heading: 'Leads',
      ready: 'Open Connection parity draft',
    },
    { path: draftPath, heading: null, ready: 'Saved locally · not submitted' },
    {
      path: '/quotations',
      heading: 'Prepare quotation',
      ready: 'Draft saved on this device',
    },
    { path: '/boq', heading: 'Construction BOQ', ready: 'Local draft' },
  ];
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(size);
    for (const screen of pages) {
      await context.setOffline(false);
      await page.goto(screen.path);
      await expect(connectivity).toHaveText('Online');
      if (screen.heading)
        await expect(
          page.getByRole('heading', { name: screen.heading, exact: true }),
        ).toBeVisible();
      if (screen.path === '/modules/leads') {
        await expect(
          page.getByRole('button', { name: screen.ready, exact: true }),
        ).toBeVisible();
      } else {
        await expect(
          page.getByText(screen.ready, { exact: true }).first(),
        ).toBeVisible();
      }
      if (screen.path === '/') {
        await expect(
          page.getByTestId('workspace-content').getByText('—', { exact: true }),
        ).toHaveCount(0);
      }
      await page.evaluate(() => {
        const root = document.querySelector(
          '[data-testid="workspace-content"]',
        );
        if (!root) throw new Error('Workspace content unavailable');
        root.setAttribute('data-connectivity-probe', 'same-renderer');
      });
      const before = await workspacePresentation(page);
      const url = page.url();
      for (const connected of [false, true]) {
        await context.setOffline(!connected);
        await expect(connectivity).toHaveText(connected ? 'Online' : 'Offline');
        await expect(page.getByTestId('workspace-content')).toHaveAttribute(
          'data-connectivity-probe',
          'same-renderer',
        );
        expect(page.url()).toBe(url);
        await expect.poll(() => workspacePresentation(page)).toEqual(before);
      }
      if (screen.path === draftPath) {
        await expect(page.getByRole('textbox', { name: /^Name/ })).toHaveValue(
          'Connection parity draft',
        );
      }
    }
  }
});

test('remaining local module screens preserve their presentation across disconnect and reconnect', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  await page.goto('/');
  await offlineReady(page);
  const connectivity = page.getByTestId('workspace-connectivity');
  const content = page.getByTestId('workspace-content');
  const screens: { path: string; text?: string; button?: string }[] = [
    { path: '/modules/projects', button: 'Open Villa interior test' },
    { path: '/modules/customers', button: 'Open Sample customer A' },
    { path: '/modules/finance', text: 'No local records' },
    { path: '/modules/payments', text: 'No local records' },
    { path: '/modules/whatsapp', text: 'No local records' },
    { path: '/modules', text: 'Business modules' },
    { path: '/operations', text: 'Site operations' },
    { path: '/rcc', text: 'Draft saved on this device' },
    {
      path: '/cutlist',
      text: 'Local manufacturing draft',
      button: 'Add unit and generate panels',
    },
    { path: '/manufacturing', text: 'Saved locally' },
    {
      path: '/documents',
      text: 'No saved documents',
      button: 'Choose files',
    },
    { path: '/settings', text: 'Synchronization' },
  ];
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(size);
    for (const screen of screens) {
      await context.setOffline(false);
      await page.goto(screen.path);
      await expect(connectivity).toHaveText('Online');
      if (screen.text)
        await expect(
          content.getByText(screen.text, { exact: true }).first(),
        ).toBeVisible();
      if (screen.button)
        await expect(
          content.getByRole('button', { name: screen.button, exact: true }),
        ).toBeEnabled();
      if (screen.path === '/settings')
        await expect(
          content.getByRole('switch', {
            name: 'Automatically sync when connected',
          }),
        ).toBeEnabled();
      await page.evaluate(() => {
        const node = document.querySelector(
          '[data-testid="workspace-content"]',
        );
        if (!node) throw new Error('Workspace content unavailable');
        node.setAttribute('data-connectivity-probe', 'same-renderer');
      });
      const before = await workspacePresentation(page);
      const url = page.url();
      for (const connected of [false, true]) {
        await context.setOffline(!connected);
        await expect(connectivity).toHaveText(connected ? 'Online' : 'Offline');
        await expect(content).toHaveAttribute(
          'data-connectivity-probe',
          'same-renderer',
        );
        expect(page.url()).toBe(url);
        await expect
          .poll(() => workspacePresentation(page), {
            message:
              'Connection changed the local presentation at ' + screen.path,
          })
          .toEqual(before);
      }
    }
  }
});

test('persistent browser profile reopens its saved draft while offline', async ({
  baseURL,
}, info) => {
  const directory = await mkdtemp(join(tmpdir(), 'business-os-browser-'));
  const options = {
    headless: true,
    executablePath: process.env.BUSINESS_OS_BROWSER_EXECUTABLE,
    args: ['--no-sandbox'],
    baseURL,
  };
  let context = await chromium.launchPersistentContext(directory, options);
  try {
    let page = context.pages()[0] ?? (await context.newPage());
    await newLead(page, 'Draft after application restart');
    const path = new URL(page.url()).pathname;
    await offlineReady(page);
    await context.close();
    context = await chromium.launchPersistentContext(directory, options);
    await context.setOffline(true);
    page = context.pages()[0] ?? (await context.newPage());
    await page.goto(path);
    await expect(page.getByRole('textbox', { name: /^Name/ })).toHaveValue(
      'Draft after application restart',
    );
    await info.attach('scope.json', {
      body: JSON.stringify({
        platform: 'browser',
        restart: 'persistent profile reopened',
        nativeProcessDeathTested: false,
      }),
      contentType: 'application/json',
    });
  } finally {
    await context.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('switching workspaces hides previous drafts and switching back recovers them', async ({
  page,
}) => {
  await newLead(page, 'Workspace A private draft');
  const leads = page.getByRole('link', { name: 'L Leads', exact: true });
  const settings = page.getByRole('link', {
    name: 'S Sync & settings',
    exact: true,
  });
  const search = page.getByRole('textbox', { name: 'Search leads' });
  await leads.click();
  await search.fill('Workspace A private');
  await expect(
    page.getByRole('button', { name: 'Open Workspace A private draft' }),
  ).toBeVisible();
  await settings.click();
  await leads.click();
  await expect(search).toHaveValue('Workspace A private');
  await settings.click();
  await page.getByTestId('workspace-switch:B').click();
  await expect(page.getByTestId('workspace-active:B')).toHaveText(
    'Active synthetic workspace: B',
  );
  await leads.click();
  await expect(search).toHaveValue('');
  await expect(
    page.getByRole('button', { name: 'Open Sample office enquiry' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open Workspace A private draft' }),
  ).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('workspace-banner:B')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open Sample office enquiry' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open Workspace A private draft' }),
  ).toHaveCount(0);
  await page
    .getByRole('link', { name: 'S Sync & settings', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Switch to test workspace A' })
    .click();
  await expect(page.getByText('Active synthetic workspace: A')).toBeVisible();
  await page.getByRole('link', { name: 'L Leads', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Open Workspace A private draft' }),
  ).toBeVisible();
});

test('quotation uses shared decimal calculations and retains its inputs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/quotations');
  const addRow = page.getByTestId('quotation-add-row');
  const total = page.getByTestId('quotation-total');
  await expect(addRow).toHaveAccessibleName('Add floor');
  await expect(addRow).toBeInViewport();
  await addRow.click();
  await expect(total).toHaveText('₹43,20,000.00');
  await page.getByRole('button', { name: 'Interior', exact: true }).click();
  await expect(addRow).toHaveAccessibleName('Add item');
  await page
    .getByRole('textbox', { name: 'Item 1 quantity', exact: true })
    .fill('1.25');
  await page
    .getByRole('textbox', { name: 'Item 1 rate', exact: true })
    .fill('100.50');
  await page
    .getByRole('textbox', { name: 'Quotation discount (%)', exact: true })
    .fill('10');
  await expect(page.getByText('Discount (10%) · ₹12.56')).toBeVisible();
  await expect(total).toHaveText('₹113.06');
  await expect(page.getByText('Draft saved on this device')).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'Item 1 quantity', exact: true }),
  ).toHaveValue('1.25');
  await expect(total).toHaveText('₹113.06');
});

test('cutlist accepts typed decimal dimensions and saves incomplete input without corrupting layout', async ({
  page,
}) => {
  await page.goto('/cutlist');
  await page
    .getByRole('button', { name: 'Add unit and generate panels' })
    .click();
  const length = page.getByRole('textbox', { name: / length$/ }).first();
  await expect(length).toBeVisible();
  await length.fill('');
  await length.pressSequentially('1400.5');
  await expect(length).toHaveValue('1400.5');
  await expect(
    page.getByText('Local manufacturing draft', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: / length$/ }).first(),
  ).toHaveValue('1400.5');
  await page
    .getByRole('textbox', { name: / length$/ })
    .first()
    .fill('');
  await expect(
    page.getByText(
      'Complete valid panel dimensions, whole-piece quantities and edge-band thicknesses before planning boards.',
    ),
  ).toBeVisible();
  await expect(
    page.getByText('Local manufacturing draft', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: / length$/ }).first(),
  ).toHaveValue('');
});

test('RCC drawing quantities recover offline and clear after an input edit', async ({
  page,
  context,
}) => {
  await page.goto('/rcc');
  await offlineReady(page);
  await context.setOffline(true);
  const savedDraft = page.getByText('Draft saved on this device', {
    exact: true,
  });
  await expect(savedDraft).toBeVisible();
  const length = page.getByRole('textbox', { name: 'Base length (ft)' });
  await page
    .getByRole('textbox', { name: 'Identical foundation groups' })
    .fill('2');
  await length.fill('5');
  await page.getByRole('textbox', { name: 'Base width (ft)' }).fill('5');
  await page.getByRole('textbox', { name: 'Base thickness (in)' }).fill('12');
  const calculate = page.getByTestId('rcc-calculate');
  const volume = page.getByTestId('rcc-result-footingCft');
  await calculate.click();
  await expect(volume).toHaveText('50 ft³');
  await expect(savedDraft).toBeVisible();
  await page.reload();
  await expect(volume).toHaveText('50 ft³');
  await page.goto('/modules/boq');
  await page
    .getByRole('button', { name: 'Open RCC calculation', exact: true })
    .click();
  await expect(page).toHaveURL(/\/rcc$/);
  await expect(volume).toHaveText('50 ft³');
  await length.fill('0');
  await expect(volume).toHaveCount(0);
  await calculate.click();
  await expect(
    page.getByText(/Base length: enter a length above 0/),
  ).toBeVisible();
  await expect(savedDraft).toBeVisible();
  await page.reload();
  await expect(length).toHaveValue('0');
  await expect(volume).toHaveCount(0);
});

test('attachments persist and remain isolated between workspaces', async ({
  page,
}) => {
  await page.goto('/documents');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose files' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'site-note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic inspection note'),
  });
  await expect(
    page.getByRole('button', { name: 'Share site-note.txt' }),
  ).toBeVisible();
  await offlineReady(page);
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Read site-note.txt' }).click();
  const note = page.getByText('Synthetic inspection note', { exact: true });
  await expect(note).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(note).toHaveCount(0);
  await page.context().setOffline(false);
  const search = page.getByRole('textbox', { name: 'Search local documents' });
  await search.fill('unmatched-document');
  await expect(page.getByText('No documents on this page')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Share site-note.txt' }),
  ).toHaveCount(0);
  await search.fill('SITE-NOTE');
  await page.getByRole('button', { name: 'Remove site-note.txt' }).click();
  await page.getByRole('button', { name: 'Keep file' }).click();
  const settings = page.getByRole('link', {
    name: 'S Sync & settings',
    exact: true,
  });
  const documents = page.getByRole('link', {
    name: 'F Documents & photos',
    exact: true,
  });
  await settings.click();
  await documents.click();
  await expect(search).toHaveValue('SITE-NOTE');
  await page.reload();
  await expect(search).toHaveValue('');
  await expect(
    page.getByRole('button', { name: 'Share site-note.txt' }),
  ).toBeVisible();
  await search.fill('SITE-NOTE');
  await settings.click();
  await page
    .getByRole('button', { name: 'Switch to test workspace B' })
    .click();
  await expect(page.getByText('Active synthetic workspace: B')).toBeVisible();
  await documents.click();
  await expect(search).toHaveValue('');
  await expect(
    page.getByText('No saved documents', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Share site-note.txt' }),
  ).toHaveCount(0);
});

test('unconfigured sign-in and updates cannot start production requests', async ({
  page,
}) => {
  const apiRequests: string[] = [];
  page.on('request', (request) => {
    if (
      new URL(request.url()).pathname.startsWith('/api/') ||
      /supabase\.co|sghomesinterior\.in/.test(request.url())
    )
      apiRequests.push(request.url());
  });
  await page.goto('/login');
  await expect(
    page.getByRole('button', { name: 'Sign in with email' }),
  ).toBeDisabled();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(
    page.getByText(
      'Automatic updates are not configured for this development build.',
    ),
  ).toBeVisible();
  expect(apiRequests).toEqual([]);
});

test('custom factory panels and CSV exports survive an offline reload', async ({
  page,
  context,
}) => {
  await page.goto('/cutlist');
  await expect(
    page.getByRole('button', { name: 'Add custom panel', exact: true }),
  ).toBeEnabled();
  await page
    .getByRole('textbox', { name: 'Custom panel name', exact: true })
    .fill('Factory shelf');
  await page
    .getByRole('textbox', { name: 'Custom panel length (mm)', exact: true })
    .fill('600.5');
  await page
    .getByRole('textbox', { name: 'Custom panel width (mm)', exact: true })
    .fill('400.25');
  await page
    .getByRole('button', { name: 'Add custom panel', exact: true })
    .click();
  await expect(
    page.getByRole('textbox', { name: 'CUSTOM-1 length', exact: true }),
  ).toHaveValue('600.5');
  const quantity = page.getByRole('textbox', { name: 'CUSTOM-1 quantity' });
  const csv = page.getByRole('button', { name: 'Save CSV in Documents' });
  const length = page.getByRole('textbox', { name: 'CUSTOM-1 length' });
  await length.fill('5000');
  await expect(page.getByText(/Unplaced panels: CUSTOM-1/)).toBeVisible();
  await expect(csv).toBeDisabled();
  await expect(page.getByTestId('board-count')).toHaveCount(0);
  await expect(page.getByTestId('stock-count')).toHaveCount(0);
  await length.fill('600.5');
  await expect(page.getByTestId('stock-count')).toContainText('Board order');
  await expect(csv).toBeEnabled();
  await quantity.fill('5001');
  await expect(csv).toBeDisabled();
  await quantity.fill('1');
  await expect(csv).toBeEnabled();
  await offlineReady(page);
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'CUSTOM-1 width', exact: true }),
  ).toHaveValue('400.25');
  await page
    .getByRole('button', { name: 'Save CSV in Documents', exact: true })
    .click();
  await expect(
    page.getByText(
      'The CSV is saved in Documents. Open it there to download or share.',
    ),
  ).toBeVisible();
  await page.goto('/documents');
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Share Factory_cutlist.csv', exact: true })
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Factory_cutlist.csv');
  const content = await readFile((await file.path())!, 'utf8');
  expect(content).toContain('"600.5","400.25","1"');
  expect(content).toContain('"Factory shelf"');
});

test('saved manufacturing settings regenerate units only after explicit replacement', async ({
  page,
}) => {
  await page.goto('/cutlist');
  await page
    .getByRole('button', { name: 'Add unit and generate panels', exact: true })
    .click();
  const length = page.getByRole('textbox', { name: /WR-.* length$/ }).first();
  await expect(length).toBeVisible();
  const generated = await length.inputValue();
  await length.fill('1400.5');
  await page
    .getByRole('button', { name: 'Manufacturing settings', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Manufacturing settings', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Dimensions and machining', exact: true })
    .click();
  await page
    .getByRole('textbox', { name: 'Default edge band (mm)', exact: true })
    .fill('1.5');
  await page
    .getByRole('button', { name: 'Back to cutlist', exact: true })
    .click();
  await expect(
    page.getByRole('textbox', { name: /WR-.* length$/ }).first(),
  ).toHaveValue('1400.5');
  await page
    .getByRole('button', {
      name: 'Regenerate saved units with current settings',
      exact: true,
    })
    .click();
  await page
    .getByRole('button', { name: 'Keep current factory edits', exact: true })
    .click();
  await expect(
    page.getByRole('textbox', { name: /WR-.* length$/ }).first(),
  ).toHaveValue('1400.5');
  await page
    .getByRole('button', {
      name: 'Regenerate saved units with current settings',
      exact: true,
    })
    .click();
  await page
    .getByRole('button', { name: 'Replace generated panels', exact: true })
    .click();
  await expect(
    page.getByRole('textbox', { name: /WR-.* length$/ }).first(),
  ).not.toHaveValue('1400.5');
  expect(generated).not.toBe('1400.5');
});

test('offline cutlist retains separate finishes for carcass and shutters', async ({
  page,
  context,
}) => {
  await page.goto('/cutlist');
  await offlineReady(page);
  await context.setOffline(true);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  await button('Manufacturing settings').click();
  for (const name of ['Carcass walnut', 'Indigo shutter']) {
    await button('Add laminate').click();
    await field('Laminate name').fill(name);
    await button('Save laminate').click();
    await expect(button('Add laminate')).toBeEnabled();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
  await page.reload();
  await expect(page.getByText('Carcass walnut', { exact: true })).toBeVisible();
  await expect(page.getByText('Indigo shutter', { exact: true })).toBeVisible();
  await button('Back to cutlist').click();
  await button('Choose carcass outer face laminate').click();
  await button('Use Carcass walnut').click();
  await expect(field('Outer laminate')).toHaveValue('Carcass walnut');
  await field('Unit edge band (mm)').fill('1.25');
  await field('Shutter inner laminate').fill('Pearl shutter');
  await button('Choose shutter outer face laminate').click();
  await button('Use Indigo shutter').click();
  await expect(field('Shutter outer laminate')).toHaveValue('Indigo shutter');
  await field('Shutter edge band (mm)').fill('2');
  await page
    .getByRole('button', { name: 'Add unit and generate panels', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Details WR-LV', exact: true })
    .click();
  await expect(field('Face B / outer laminate')).toHaveValue('Carcass walnut');
  await expect(field('L1 thickness')).toHaveValue('1.25');
  await page
    .getByRole('button', { name: /^Details WR-SH-/ })
    .first()
    .click();
  await expect(field('Face A / inner laminate')).toHaveValue('Pearl shutter');
  await expect(field('Face B / outer laminate')).toHaveValue('Indigo shutter');
  await expect(field('L1 thickness')).toHaveValue('2');
  await page.reload();
  await page
    .getByRole('button', { name: /^Details WR-SH-/ })
    .first()
    .click();
  await expect(field('Face B / outer laminate')).toHaveValue('Indigo shutter');
  await expect(field('L1 thickness')).toHaveValue('2');
  await context.setOffline(false);
});

test('factory labels print one complete piece per selected paper size', async ({
  page,
}, info) => {
  await page.goto('/cutlist');
  await expect(
    page.getByRole('radio', { name: 'Wardrobe', exact: true }),
  ).toBeChecked();
  await page
    .getByRole('button', { name: 'Add unit and generate panels', exact: true })
    .click();
  await expect(
    page.getByText('Labels 1–7 of 7', { exact: true }),
  ).toBeVisible();
  const printLabels = page
    .getByRole('button', { name: 'Print draft / save PDF', exact: true })
    .last();
  await expect(page.getByText(/Unplaced panels: WR-BP/)).toBeVisible();
  await expect(page.getByText(/Select the 8 × 6 ft board/)).toBeVisible();
  await expect(printLabels).toBeDisabled();
  await page.getByRole('button', { name: '8 × 6 ft board' }).click();
  await expect(page.getByTestId('board-count')).toContainText('7 pieces');
  const machining = page.waitForEvent('popup');
  await page
    .getByRole('button', { name: 'Print machining sheet / save PDF' })
    .click();
  const sheet = await machining;
  await expect(
    sheet.getByRole('heading', { name: 'Panel machining' }),
  ).toBeVisible();
  await expect(
    sheet.getByRole('heading', { name: 'Panel hardware' }),
  ).toBeVisible();
  await expect(sheet.getByText('No machining specified').first()).toBeVisible();
  await sheet.close();
  await expect(printLabels).toBeEnabled();
  const opened = page.waitForEvent('popup');
  await printLabels.click();
  const printPage = await opened;
  await expect(printPage.locator('article.label')).toHaveCount(7);
  await printPage.emulateMedia({ media: 'print' });
  const pdf = await printPage.pdf({
    preferCSSPageSize: true,
    printBackground: true,
  });
  const document = await PDFDocument.load(pdf);
  expect(document.getPageCount()).toBe(7);
  for (const sheet of document.getPages()) {
    expect(Math.abs(sheet.getWidth() - (62 * 72) / 25.4)).toBeLessThan(1);
    expect(Math.abs(sheet.getHeight() - (60 * 72) / 25.4)).toBeLessThan(1);
  }
  await info.attach('factory-labels.pdf', {
    body: pdf,
    contentType: 'application/pdf',
  });
});

test('factory machining sheets print generated coordinates and review status', async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto('/cutlist');
  await button('Manufacturing settings').click();
  const machining = page.getByRole('switch', {
    name: 'Generate machining instructions',
  });
  await expect(machining).not.toBeChecked();
  await machining.click();
  await button('Back to cutlist').click();
  await button('Add unit and generate panels').click();
  await button('8 × 6 ft board').click();
  const opened = page.waitForEvent('popup');
  await button('Print machining sheet / save PDF').click();
  const sheet = await opened;
  const operation = sheet
    .getByRole('row', { name: /Review required.* L \d.* W \d/ })
    .first();
  await expect(operation).toBeVisible();
  await sheet.close();
});

test('offline quotation floors replace BOQ inputs only after confirmation', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/quotations');
  await offlineReady(page);
  await context.setOffline(true);
  await field('Floor 1 length (ft)').fill('18');
  await field('Floor 1 width (ft)').fill('55');
  await expect(field('Floor 1 height (ft)')).toHaveValue('11');
  await field('Slab thickness (in)').fill('5.25');
  await button('Copy floor 1').click();
  await expect(field('Floor 2 width (ft)')).toHaveValue('55');
  await expect(page.getByText('Built-up area · 1980.00 sqft')).toBeVisible();
  await expect(page.getByTestId('quotation-total')).toHaveText('₹35,64,000.00');
  await expect(page.getByText('Draft saved on this device')).toBeVisible();
  await page.goto('/boq');
  const addFloor = page.getByTestId('boq-add-floor');
  await expect(addFloor).toBeInViewport();
  await addFloor.click();
  await expect(field('Length (ft) · 2')).toHaveValue('40');
  await button('Remove floor 2').click();
  await button('Preview saved quotation floors').click();
  await button('Cancel').click();
  await expect(field('Length (ft) · 1')).toHaveValue('40');
  await expect(field('Slab thickness (in)')).toHaveValue('5');
  await expect(field('Length (ft) · 2')).toHaveCount(0);
  await button('Preview saved quotation floors').click();
  await button('Replace BOQ floors').click();
  await expect(field('Length (ft) · 2')).toHaveValue('18');
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(field('Floor-to-floor height (ft) · 2')).toHaveValue('11');
  await expect(field('Slab thickness (in)')).toHaveValue('5.25');
  await expect(field('Width (ft) · 1')).toHaveValue('55');
  await button('Generate quantities').click();
  await expect(page.getByText(/Generated from 2 floor/)).toBeVisible();
  const popup = page.waitForEvent('popup');
  await button('Print draft / save PDF').click();
  const print = await popup;
  await expect(print.getByText('Floor schedule')).toBeVisible();
  const floors = print.locator('section').first().locator('tbody tr');
  await expect(floors).toHaveCount(2);
  await expect(print.getByText('Work quantities')).toBeVisible();
  await print.close();
  const readyMix = page.getByRole('switch', { name: 'Use ready-mix concrete' });
  await expect(readyMix).toBeChecked();
  await readyMix.click();
  await expect(page.getByText(/Generated from 2 floor/)).toHaveCount(0);
  await button('Generate quantities').click();
  const siteMixWarning = page.getByText(/M20 site mix: provisional recipe/);
  await expect(siteMixWarning).toBeVisible();
  await expect(page.getByText(/concrete \(M20 ready-mix\)/)).toHaveCount(0);
  await page.reload();
  await expect(readyMix).not.toBeChecked();
  await expect(siteMixWarning).toBeVisible();
  await field('Slab thickness (in)').fill('6');
  await expect(page.getByText(/Generated from 2 floor/)).toHaveCount(0);
  await button('Generate quantities').click();
  await expect(page.getByText(/Generated from 2 floor/)).toBeVisible();
  const plaster = page.getByText('Cement (plaster)', { exact: true });
  await expect(plaster).toHaveCount(2);
  const singleCoat = await plaster.first().locator('..').innerText();
  const secondCoat = page.getByRole('switch', {
    name: 'Internal plaster second coat',
  });
  await expect(secondCoat).not.toBeChecked();
  await secondCoat.click();
  await expect(plaster).toHaveCount(0);
  await button('Generate quantities').click();
  await expect(plaster).toHaveCount(2);
  await expect(plaster.first().locator('..')).not.toHaveText(singleCoat);
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(secondCoat).toBeChecked();
  await expect(plaster).toHaveCount(2);
  await button('Remove floor 2').click();
  await expect(page.getByText(/Generated from 2 floor/)).toHaveCount(0);
  await context.setOffline(false);
});

test('BOQ uses measured window counts from the correct floor offline', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Add floor').click();
  await button('Generate quantities').click();
  const windowRows = page
    .getByRole('heading', { name: /: doors & windows$/ })
    .locator('..')
    .getByText('Windows', { exact: true });
  await expect(windowRows).toHaveCount(2);
  await button('Edit measurements for floor 1').click();
  const windows = page.getByRole('textbox', { name: 'Windows', exact: true });
  await windows.fill('1.5');
  await button('Generate quantities').click();
  await expect(page.getByText(/Enter windows as whole numbers/)).toBeVisible();
  await expect(windowRows).toHaveCount(0);
  await windows.fill('0');
  await button('Generate quantities').click();
  await expect(windowRows).toHaveCount(1);
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(windowRows).toHaveCount(1);
  await button('Edit measurements for floor 1').click();
  await expect(windows).toHaveValue('0');
  await button('Edit measurements for floor 2').click();
  await expect(windows).toHaveValue('');
  const schedule = page.getByRole('textbox', {
    name: 'Window sizes from the drawing',
  });
  await schedule.fill('2 × 4 × 5');
  await windows.fill('1');
  await button('Generate quantities').click();
  await expect(page.getByText(/window count must agree/)).toBeVisible();
  await windows.fill('');
  await button('Generate quantities').click();
  const sunshades = page.getByRole('heading', {
    name: 'Floor 2: window sunshades (from measured windows)',
  });
  await expect(sunshades).toBeVisible();
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(sunshades).toBeVisible();
  await button('Edit measurements for floor 2').click();
  await expect(schedule).toHaveValue('2 × 4 × 5');
  await context.setOffline(false);
});

test('measured walls deduct windows and doors from masonry and plaster offline', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Edit measurements for floor 1').click();
  await button('Add measured wall').click();
  await button('Generate quantities').click();
  await expect(page.getByText(/Complete the name, quantity/)).toBeVisible();
  await field('Wall 1 name').fill('Front facade');
  await field('Wall 1 quantity').fill('2');
  await field('Wall 1 length (ft)').fill('30');
  await field('Wall 1 height (ft)').fill('10');
  await field('Ventilators').fill('0');
  await field('Rolling shutters').fill('0');
  await field('Window sizes from the drawing').fill('2 × 4 × 5');
  await button('Edit door and vent sizes').click();
  const doorSizes = field('Main door sizes from the drawing');
  await doorSizes.fill('1 × 3 × 8');
  await button('Generate quantities').click();
  const brickwork = page
    .getByRole('heading', { name: 'Ground floor: brickwork + plaster' })
    .locator('..');
  const masonry = brickwork
    .getByText('9 in Front facade (external)', { exact: true })
    .locator('..');
  const plaster = brickwork
    .getByText('External plaster', { exact: true })
    .locator('..');
  await expect(masonry).toContainText('536 sqft');
  await expect(plaster).toContainText('536 sqft');
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(masonry).toContainText('536 sqft');
  await expect(plaster).toContainText('536 sqft');
  await button('Edit measurements for floor 1').click();
  await expect(field('Wall 1 name')).toHaveValue('Front facade');
  await button('Edit door and vent sizes').click();
  await expect(doorSizes).toHaveValue('1 × 3 × 8');
  await context.setOffline(false);
});

test('measured kitchen quantities change independently offline', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Edit measurements for floor 1').click();
  for (const [i, length, depth] of [
    [1, '10', '2'],
    [2, '12', '2.5'],
  ] as const) {
    await button('Add measured kitchen').click();
    await field(`Kitchen ${i} platform length (ft)`).fill(length);
    await field(`Kitchen ${i} platform depth (ft)`).fill(depth);
    await field(`Kitchen ${i} wall tile length (ft)`).fill('8');
    await field(`Kitchen ${i} wall tile height (ft)`).fill('2');
  }
  await button('Generate quantities').click();
  const kitchen = page
    .getByRole('heading', { name: 'Ground floor: kitchen' })
    .locator('..');
  const granite = kitchen
    .getByText('Kitchen platform granite', { exact: true })
    .locator('..');
  const sinks = kitchen
    .getByText('Kitchen sink', { exact: true })
    .locator('..');
  await expect(granite).toContainText('52.5 sqft');
  await expect(sinks).toContainText('2 each');
  await button('Remove kitchen 1').click();
  await button('Generate quantities').click();
  await expect(granite).toContainText('31.5 sqft');
  await expect(sinks).toContainText('1 each');
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(sinks).toContainText('1 each');
  await button('Edit measurements for floor 1').click();
  await expect(field('Kitchen 1 name')).toHaveValue('Kitchen 2');
  await button('Remove kitchen 1').click();
  await button('Generate quantities').click();
  await expect(kitchen).toHaveCount(0);
  await context.setOffline(false);
});

test('offline bathroom measurements can be reduced or omitted', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Edit measurements for floor 1').click();
  const sizes = page.getByRole('textbox', {
    name: 'Bathroom sizes from the drawing',
  });
  const tiles = page.getByText(/^Bathroom floor tiles \(anti-skid\)/);
  await sizes.fill('6 × 5, 7 × 4');
  await button('Generate quantities').click();
  await expect(tiles.locator('..')).toContainText('60.9 sqft');
  await sizes.fill('7 × 4');
  await button('Generate quantities').click();
  await expect(tiles.locator('..')).toContainText('29.4 sqft');
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(tiles.locator('..')).toContainText('29.4 sqft');
  await button('Edit measurements for floor 1').click();
  await expect(sizes).toHaveValue('7 × 4');
  await sizes.fill('');
  await page.getByRole('textbox', { name: 'Bathrooms', exact: true }).fill('0');
  await button('Generate quantities').click();
  await expect(tiles).toHaveCount(0);
  await context.setOffline(false);
});

test('room flooring uses room measurements and can be excluded offline', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const rooms = page.getByRole('textbox', {
    name: 'Room flooring measurements',
  });
  const tiles = page.getByText(/^Room flooring tiles/);
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Edit measurements for floor 1').click();
  await rooms.fill('Living = 12 × 10\nStudy = 8 × 6');
  await button('Generate quantities').click();
  await expect(tiles.locator('..')).toContainText('201.6 sqft');
  await rooms.fill('Living = 12 × 10');
  await button('Generate quantities').click();
  await expect(tiles.locator('..')).toContainText('141.4 sqft');
  await button('Exclude room flooring').click();
  await button('Generate quantities').click();
  await expect(tiles).toHaveCount(0);
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/calculated work items/)).toBeVisible();
  await expect(tiles).toHaveCount(0);
  await button('Edit measurements for floor 1').click();
  await button('Include room flooring').click();
  await expect(rooms).toHaveValue('Living = 12 × 10');
  await button('Generate quantities').click();
  await expect(tiles.locator('..')).toContainText('141.4 sqft');
  await context.setOffline(false);
});

test('offline BOQs use measured staircase granite and railing quantities', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  const granite = field('Staircase granite (sqft)');
  const railing = field('Staircase and balcony railing (ft)');
  const finish = page.getByText('Staircase granite', { exact: true });
  const rail = page.getByText('SS railing', { exact: true });
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Edit measurements for floor 1').click();
  await granite.fill('20');
  await railing.fill('12.5');
  await button('Generate quantities').click();
  await expect(finish.locator('..')).toContainText('21 sqft');
  await expect(rail.locator('..')).toContainText('12.5 running_ft');
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(rail.locator('..')).toContainText('12.5 running_ft');
  await button('Edit measurements for floor 1').click();
  await expect(granite).toHaveValue('20');
  await granite.fill('0');
  await railing.fill('0');
  await button('Generate quantities').click();
  await expect(finish).toHaveCount(0);
  await expect(rail).toHaveCount(0);
  await context.setOffline(false);
});

test('offline BOQs use measured parking tiles and ceiling paint areas', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  const parking = field('Parking flooring area (sqft)');
  const ceiling = field('Ceiling paint area (sqft)');
  const tiles = page.getByText(/^Parking tiles/);
  const paint = page.getByText(/^Interior painting/);
  const paintArea = async () => {
    const row = await paint.locator('..').innerText();
    const area = row.match(/([\d,.]+)\s+sqft\b/)?.[1];
    return Number(area?.replaceAll(',', ''));
  };
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Edit measurements for floor 1').click();
  await parking.fill('80');
  await ceiling.fill('0');
  await button('Generate quantities').click();
  await expect(tiles.locator('..')).toContainText('84 sqft');
  const wallsOnly = await paintArea();
  expect(wallsOnly).toBeGreaterThan(0);
  await ceiling.fill('125.5');
  await button('Generate quantities').click();
  await expect.poll(paintArea).toBeCloseTo(wallsOnly + 125.5, 2);
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect.poll(paintArea).toBeCloseTo(wallsOnly + 125.5, 2);
  await button('Edit measurements for floor 1').click();
  await parking.fill('0');
  await ceiling.fill('0');
  await button('Generate quantities').click();
  await expect(tiles).toHaveCount(0);
  await expect.poll(paintArea).toBeCloseTo(wallsOnly, 2);
  await context.setOffline(false);
});

test('offline BOQs retain measured terrace waterproofing after reload', async ({
  page,
  context,
}) => {
  const generate = page.getByRole('button', {
    name: 'Generate quantities',
    exact: true,
  });
  const area = page.getByRole('textbox', {
    name: 'Terrace waterproofing area (sqft)',
    exact: true,
  });
  const waterproofing = page.getByText('Terrace waterproofing', {
    exact: true,
  });
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await generate.click();
  await expect(waterproofing).toBeVisible();
  await area.fill('123.45');
  await generate.click();
  await expect(waterproofing.locator('..')).toContainText('123.45 sqft');
  await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  await page.reload();
  await expect(area).toHaveValue('123.45');
  await expect(waterproofing.locator('..')).toContainText('123.45 sqft');
  await area.fill('0');
  await generate.click();
  await expect(waterproofing).toHaveCount(0);
  await expect(page.getByText(/parapet wall \(3 ft\)$/)).toBeVisible();
  await context.setOffline(false);
});

test('offline BOQ allowances retain exact amounts and appear in the draft PDF', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  const print = button('Print draft / save PDF');
  await page.goto('/boq');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Add miscellaneous allowance').click();
  await field('Allowance 1 stage').fill('Finishes');
  await field('Allowance 1 description').fill('Protection');
  await field('Allowance 1 amount (INR)').fill('12.345');
  await button('Generate quantities').click();
  await expect(print).toBeDisabled();
  await field('Allowance 1 amount (INR)').fill('12.35');
  await button('Add miscellaneous allowance').click();
  await field('Allowance 2 stage').fill('Handover');
  await field('Allowance 2 description').fill('Cleaning');
  await field('Allowance 2 amount (INR)').fill('0.65');
  const total = page.getByText('Draft allowance total · INR 13.00');
  await expect(total).toBeVisible();
  await expect(print).toBeEnabled();
  await page.reload();
  await expect(total).toBeVisible();
  await expect(field('Allowance 1 amount (INR)')).toHaveValue('12.35');
  await button('Generate quantities').click();
  await expect(total).toBeVisible();
  const opened = page.waitForEvent('popup');
  await print.click();
  const printPage = await opened;
  await expect(
    printPage.getByRole('row', { name: 'Finishes Protection INR 12.35' }),
  ).toBeVisible();
  await expect(
    printPage.getByRole('row', { name: 'Handover Cleaning INR 0.65' }),
  ).toBeVisible();
  await printPage.close();
  await context.setOffline(false);
});

test('a conflicting quotation keeps unsaved edits until confirmed discard', async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  const title = (tab: Page) =>
    tab.getByRole('textbox', { name: 'Quotation title', exact: true });
  await page.goto('/quotations');
  await expect(title(page)).toBeVisible();
  await other.goto('/quotations');
  await expect(title(other)).toBeVisible();
  await title(page).fill('Saved quotation');
  await expect(page.getByText('Draft saved on this device')).toBeVisible();
  await title(other).fill('Unsaved quotation');
  await expect(other.getByText(/Another editor saved/)).toBeVisible();
  const discard = other.getByRole('button', {
    name: 'Discard my unsaved edits and reload saved draft',
  });
  await discard.click();
  await other.getByRole('button', { name: 'Keep my changes' }).click();
  await expect(title(other)).toHaveValue('Unsaved quotation');
  await discard.click();
  await other.getByRole('button', { name: 'Confirm discard' }).click();
  await expect(title(other)).toHaveValue('Saved quotation');
  await expect(other.getByText('Draft saved on this device')).toBeVisible();
  await other.close();
});

test('separate local quotations retain independent linked BOQs offline', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  await page.goto('/quotations');
  await offlineReady(page);
  await context.setOffline(true);
  for (const length of ['18', '35']) {
    await page.goto('/quotations');
    await button('New quotation').click();
    await expect(page).toHaveURL(/\/modules\/quotations\/estimate-/);
    await field('Quotation title').fill('Estimate ' + length);
    await field('Floor 1 length (ft)').fill(length);
    await button('Open linked BOQ').click();
    await expect(page).toHaveURL(/\/modules\/boq\/estimate-/);
    await button('Preview saved quotation floors').click();
    await button('Replace BOQ floors').click();
    await expect(field('Length (ft) · 1')).toHaveValue(length);
    await expect(page.getByText('Local draft', { exact: true })).toBeVisible();
  }
  await page.goto('/modules/quotations');
  await button('Open Estimate 18').click();
  await expect(field('Floor 1 length (ft)')).toHaveValue('18');
  await button('Open linked BOQ').click();
  await expect(field('Length (ft) · 1')).toHaveValue('18');
  await page.reload();
  await expect(field('Length (ft) · 1')).toHaveValue('18');
  await context.setOffline(false);
});

test('an offline construction schedule stays pinned to the project revision', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  await page.goto('/quotations');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Add payment stage').click();
  await field('Payment stage 1 name').fill('Planning');
  await field('Payment stage 1 share (%)').fill('20');
  await expect(
    page.getByText('Payment stages must add up to 100%.'),
  ).toBeVisible();
  await button('Add payment stage').click();
  await field('Payment stage 2 name').fill('Handover');
  await field('Payment stage 2 share (%)').fill('80');
  await expect(page.getByText('Planning · ₹4,32,000.00')).toBeVisible();
  await button('Link customer').click();
  await button('Select Sample customer A').click();
  await button('Open project draft').click();
  await button('Create linked project draft').click();
  const original = page.getByText('Planning · 20% · ₹4,32,000.00');
  await expect(original).toBeVisible();
  await button('Add milestone').click();
  await field('Name *').fill('Planning');
  await field('Planned start').fill('2028-02-29');
  await field('Planned end').fill('2028-03-01');
  const importStages = button('Add payment stages to milestone plan');
  await importStages.click();
  await expect(button('1. Planning')).toBeVisible();
  await expect(button('2. Handover')).toBeVisible();
  await expect(field('Planned start')).toHaveValue('');
  await field('Name *').fill('Final inspection');
  await expect(importStages).toHaveCount(0);
  await button('Open source quotation').click();
  await expect(field('Payment stage 1 share (%)')).toHaveValue('20');
  await field('Payment stage 1 share (%)').fill('30');
  await field('Payment stage 2 share (%)').fill('70');
  await expect(page.getByText('Planning · ₹6,48,000.00')).toBeVisible();
  await button('Open project draft').click();
  await expect(original).toBeVisible();
  await page.reload();
  await expect(original).toBeVisible();
  await expect(button('2. Final inspection')).toBeVisible();
  await expect(importStages).toHaveCount(0);
  await expect(page.getByText('Handover · 80% · ₹17,28,000.00')).toBeVisible();
  const projectPath = new URL(page.url()).pathname;
  const openPayment = button('Open payment draft for Planning');
  await openPayment.click();
  await saved(page);
  const paymentPath = new URL(page.url()).pathname;
  const amount = page.getByRole('textbox', { name: /^Amount/ });
  await expect(page.getByRole('textbox', { name: /^Party name/ })).toHaveValue(
    'Sample customer A',
  );
  await expect(amount).toHaveValue('');
  await page.getByRole('textbox', { name: /^Date/ }).fill('2028-02-29');
  await page.getByRole('radio', { name: 'Cash', exact: true }).click();
  await amount.fill('100.05');
  await saved(page);
  await expect(page.getByText('Total · INR 100.05')).toBeVisible();
  await page.goto(projectPath);
  await openPayment.click();
  await expect(page).toHaveURL(new RegExp(`${paymentPath}$`));
  await expect(amount).toHaveValue('100.05');
  await expect(
    page.getByRole('radio', { name: 'Cash', exact: true }),
  ).toBeChecked();
  await context.setOffline(false);
});

test('offline construction quotations copy a saved workspace payment template', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const field = (name: string) =>
    page.getByRole('textbox', { name, exact: true });
  await page.goto('/settings');
  await offlineReady(page);
  await context.setOffline(true);
  const save = button('Save payment template');
  const savedTemplate = page.getByText('Saved payment template · 2 stages', {
    exact: true,
  });
  await button('Add payment stage').click();
  await field('Payment stage 1 name').fill('Planning');
  await field('Payment stage 1 share (%)').fill('20');
  await expect(save).toBeDisabled();
  await button('Add payment stage').click();
  await field('Payment stage 2 name').fill('Handover');
  await field('Payment stage 2 share (%)').fill('80');
  await save.click();
  await expect(savedTemplate).toBeVisible();
  await page.goto('/quotations');
  await button('Use workspace payment template').click();
  await expect(field('Payment stage 1 share (%)')).toHaveValue('20');
  await expect(page.getByText('Planning · ₹4,32,000.00')).toBeVisible();
  await expect(page.getByText('Draft saved on this device')).toBeVisible();
  await page.goto('/settings');
  await field('Payment stage 1 share (%)').fill('30');
  await field('Payment stage 2 share (%)').fill('70');
  await save.click();
  await expect(save).toBeDisabled();
  await expect(savedTemplate).toBeVisible();
  await page.goto('/quotations');
  await expect(field('Payment stage 1 share (%)')).toHaveValue('20');
  await expect(button('Use workspace payment template')).toHaveCount(0);
  await button('New quotation').click();
  await button('Use workspace payment template').click();
  await expect(field('Payment stage 1 share (%)')).toHaveValue('30');
  await expect(page.getByText('Planning · ₹6,48,000.00')).toBeVisible();
  await expect(page.getByText('Draft saved on this device')).toBeVisible();
  const copiedQuotationPath = new URL(page.url()).pathname;
  await page.goto('/settings');
  await page.getByTestId('workspace-switch:B').click();
  await expect(page.getByTestId('workspace-active:B')).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(savedTemplate).toHaveCount(0);
  const missingTemplateMessage = page.getByText(
    'Save a construction payment template in Settings first.',
  );
  await page.goto('/quotations');
  await button('Use workspace payment template').click();
  await expect(missingTemplateMessage).toBeVisible();
  await expect(field('Payment stage 1 name')).toHaveCount(0);

  await page.goto('/settings');
  await page.getByTestId('workspace-switch:A').click();
  await expect(page.getByTestId('workspace-active:A')).toBeVisible();
  await expect(savedTemplate).toBeVisible();
  await button('Remove payment stage 2').click();
  await expect(save).toBeDisabled();
  await button('Remove payment stage 1').click();
  await save.click();
  const clearedTemplate = page.getByText('No saved payment template', {
    exact: true,
  });
  await expect(clearedTemplate).toBeVisible();
  await page.reload();
  await expect(clearedTemplate).toBeVisible();
  await expect(field('Payment stage 1 name')).toHaveCount(0);
  await page.goto(copiedQuotationPath);
  await expect(field('Payment stage 1 share (%)')).toHaveValue('30');
  await button('New quotation').click();
  await button('Use workspace payment template').click();
  await expect(missingTemplateMessage).toBeVisible();
  await expect(field('Payment stage 1 name')).toHaveCount(0);
  await context.setOffline(false);
});

test('project agreement PDFs are optional, scoped and recoverable offline', async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto('/quotations');
  await offlineReady(page);
  await context.setOffline(true);
  await button('Link customer').click();
  await button('Select Sample customer A').click();
  await button('Open project draft').click();
  await button('Create linked project draft').click();
  const invalid = page.waitForEvent('filechooser');
  await button('Attach agreement PDF').click();
  await (
    await invalid
  ).setFiles({
    name: 'not-an-agreement.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic rejected text'),
  });
  await expect(
    page.getByText('Choose PDF files for the project agreement.'),
  ).toBeVisible();
  await expect(button('Share not-an-agreement.txt')).toHaveCount(0);
  const document = await PDFDocument.create();
  document.addPage([144, 144]);
  const agreement = Buffer.from(await document.save());
  const picker = page.waitForEvent('filechooser');
  await button('Attach agreement PDF').click();
  await (
    await picker
  ).setFiles({
    name: 'fixture-agreement.pdf',
    mimeType: 'application/pdf',
    buffer: agreement,
  });
  await expect(button('Share fixture-agreement.pdf')).toBeVisible();
  await page.reload();
  const shared = page.waitForEvent('download');
  await button('Share fixture-agreement.pdf').click();
  const download = await shared;
  expect(download.suggestedFilename()).toBe('fixture-agreement.pdf');
  expect(await readFile((await download.path())!)).toEqual(agreement);
  await context.setOffline(false);
});

test('a local project pins its customer and quotation amount offline', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto('/quotations');
  await offlineReady(page);
  await context.setOffline(true);
  await click('Link customer');
  await click('Select Sample customer A');
  await click('Open project draft');
  await click('Create linked project draft');
  await expect(page.getByText('Before tax · ₹21,60,000.00')).toBeVisible();
  await page.getByRole('textbox', { name: 'Project name' }).fill('East villa');
  await expect(
    page.getByText('Saved on this device', { exact: true }),
  ).toBeVisible();
  await click('Add milestone');
  await page.getByRole('textbox', { name: 'Name *', exact: true }).fill('Site');
  await page.getByRole('textbox', { name: 'Planned start' }).fill('2028-02-29');
  await page.getByRole('textbox', { name: 'Planned end' }).fill('2028-03-01');
  await expect(
    page.getByText('Saved on this device', { exact: true }),
  ).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await click('Attach evidence');
  await (
    await chooser
  ).setFiles({
    name: 'inspection-note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic milestone evidence'),
  });
  await expect(
    page.getByText('inspection-note.txt', { exact: true }),
  ).toBeVisible();
  await click('Read inspection-note.txt');
  await expect(
    page.getByText('Synthetic milestone evidence', { exact: true }),
  ).toBeVisible();
  await click('Close preview');
  await page
    .getByRole('textbox', { name: 'Actual completion date (YYYY-MM-DD)' })
    .fill('2026-01-01');
  await click('Record completion with inspection-note.txt');
  await expect(
    page.getByText('Completion draft · Pending QC', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Saved on this device', { exact: true }),
  ).toBeVisible();
  await page.goto('/modules/projects');
  await click('Open East villa');
  await expect(page.getByRole('button', { name: '1. Site' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue(
    'East villa',
  );
  await click('Show today’s work');
  const day = page.getByRole('textbox', { name: /Planned work on/ });
  await day.fill('2028-03-01');
  const completedPlan = page.getByText('Site · Completion draft · 2026-01-01', {
    exact: true,
  });
  await expect(completedPlan).toBeVisible();
  await day.fill('2028-03-02');
  await expect(completedPlan).toHaveCount(0);
  await expect(
    page.getByText('No dated milestones planned for this day.'),
  ).toBeVisible();
  await click('Close daily plan');
  await click('Open daily report');
  await page.getByRole('textbox', { name: 'Report date' }).fill('2028-03-01');
  await expect(
    page.getByText('Completion draft · Site · 2026-01-01', { exact: true }),
  ).toBeVisible();
  await click('Close daily report');
  await click('1. Site');
  await expect(
    page.getByText('inspection-note.txt · Selected evidence', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await click('1. Site');
  await expect(
    page.getByText('Completion draft · Pending QC', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Completion draft · 2026-01-01/)).toBeVisible();
  await expect(
    page.getByText('inspection-note.txt · Selected evidence', { exact: true }),
  ).toBeVisible();
  await click('Clear completion draft');
  await expect(
    page.getByText('Saved on this device', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Completion draft · Pending QC', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText('inspection-note.txt', { exact: true }),
  ).toBeVisible();
  await click('Record completion with inspection-note.txt');
  await expect(page.getByText(/Completion draft · Pending QC/)).toBeVisible();
  await expect(
    page.getByText('Saved on this device', { exact: true }),
  ).toBeVisible();
  await removeSyntheticAttachmentPayload(page);
  await page.reload();
  await click('1. Site');
  await expect(
    page.getByText('inspection-note.txt · Selected evidence', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/The selected evidence is missing or has changed/),
  ).toBeVisible();
  await page.goto('/documents');
  await click('Remove inspection-note.txt');
  await click('Confirm file removal');
  await expect(
    page.getByText('No saved documents', { exact: true }),
  ).toBeVisible();
  await page.goto('/modules/projects');
  await click('Open East villa');
  await click('1. Site');
  await expect(
    page.getByText(/The selected evidence is missing or has changed/),
  ).toBeVisible();
  await click('Clear completion draft');
  await expect(page.getByText(/Completion draft · Pending QC/)).toHaveCount(0);
  await click('Show today’s work');
  await day.fill('2028-03-02');
  await expect(
    page.getByText('Site · Planned end 2028-03-01', { exact: true }),
  ).toBeVisible();
  await click('Close daily plan');
  await click('Open daily report');
  await page.getByRole('textbox', { name: 'Report date' }).fill('2028-02-29');
  await expect(page.getByText('Planned · Site')).toBeVisible();
  const curing = page.getByRole('textbox', { name: 'Curing areas and times' });
  await curing.fill('Slab at 8 am');
  await expect(page.getByText('Diary saved locally')).toBeVisible();
  const reportPicker = page.waitForEvent('filechooser');
  await click('Attach file to report');
  await (
    await reportPicker
  ).setFiles({
    name: 'curing-log.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic daily report evidence'),
  });
  const reportFile = page.getByText('curing-log.txt', { exact: true });
  const reportEvidence = page.getByText('Synthetic daily report evidence', {
    exact: true,
  });
  await expect(reportFile).toBeVisible();
  await click('Read curing-log.txt');
  await expect(reportEvidence).toBeVisible();
  await page.getByRole('textbox', { name: 'Report date' }).fill('2028-03-01');
  await expect(reportFile).toHaveCount(0);
  await expect(reportEvidence).toHaveCount(0);
  await curing.fill('Columns at noon');
  await expect(page.getByText('Diary saved locally')).toBeVisible();
  await page.reload();
  await click('Open daily report');
  await click('Browse saved entries');
  await expect(page.getByRole('button', { name: /^Open diary / })).toHaveText([
    'Open diary 2028-03-01',
    'Open diary 2028-02-29',
  ]);
  await click('Open diary 2028-02-29');
  await expect(curing).toHaveValue('Slab at 8 am');
  await expect(reportFile).toBeVisible();
  const reportDownload = page.waitForEvent('download');
  await click('Share curing-log.txt');
  const evidenceFile = await reportDownload;
  expect(evidenceFile.suggestedFilename()).toBe('curing-log.txt');
  expect(await readFile((await evidenceFile.path())!, 'utf8')).toBe(
    'Synthetic daily report evidence',
  );
  await click('Open source quotation');
  await page.getByRole('textbox', { name: 'Floor 1 length (ft)' }).fill('18');
  await click('Open project draft');
  await expect(page.getByText('Before tax · ₹21,60,000.00')).toBeVisible();
  await click('Open source quotation');
  await click('Interior');
  await click('Open project draft');
  await expect(
    page.getByText(/Could not verify the saved quotation and project link/),
  ).toBeVisible();
  await click('Construction');
  await click('Open project draft');
  await expect(page.getByText('Before tax · ₹21,60,000.00')).toBeVisible();
  await context.setOffline(false);
});

test('expense and payment drafts produce a dated report offline', async ({
  page,
  context,
}) => {
  await page.goto('/modules/expenses');
  await offlineReady(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'New local draft' }).click();
  await saved(page);
  const fill = (name: RegExp, value: string) =>
    page.getByRole('textbox', { name }).fill(value);
  await fill(/^Draft reference/, 'EXP-001');
  await fill(/^Party name/, 'Fixture supplier');
  await fill(/^Date/, '2028-02-29');
  await fill(/^Description/, 'Timber');
  await fill(/^Before tax/, '1250.50');
  await fill(/^Tax amount/, '20.05');
  await saved(page);
  await expect(page.getByText('Total · INR 1,270.55')).toBeVisible();
  const expensePath = new URL(page.url()).pathname;
  const supportingFile = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach supporting files' }).click();
  await (
    await supportingFile
  ).setFiles({
    name: 'timber-bill-fixture.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic timber bill'),
  });
  const bill = page.getByText('timber-bill-fixture.txt', { exact: true });
  await expect(bill).toBeVisible();

  await page.goto('/modules/payments');
  await page.getByRole('button', { name: 'New local draft' }).click();
  await saved(page);
  await fill(/^Draft reference/, 'PAY-001');
  await fill(/^Party name/, 'Fixture supplier');
  await fill(/^Date/, '2028-02-29');
  await fill(/^Description/, 'Test payment');
  await page.getByRole('radio', { name: 'Outgoing', exact: true }).click();
  await page.getByRole('radio', { name: 'UPI', exact: true }).click();
  await fill(/^Amount/, '100.05');
  await saved(page);
  const paymentPath = new URL(page.url()).pathname;
  await expect(bill).toHaveCount(0);
  await page.goto(expensePath);
  await expect(bill).toBeVisible();
  await page
    .getByRole('button', { name: 'Read timber-bill-fixture.txt' })
    .click();
  await expect(page.getByText('Synthetic timber bill')).toBeVisible();

  await page.goto('/modules/reports');
  await page.getByRole('button', { name: 'Finance draft summary' }).click();
  await expect(page.getByText('Expenses · 1 · INR 1,270.55')).toBeVisible();
  await expect(page.getByText('Net payments · INR -100.05')).toBeVisible();
  await fill(/^From date/, '2028-03-01');
  await expect(page.getByText('Expenses · 0 · INR 0.00')).toBeVisible();
  await expect(page.getByText('Net payments · INR 0.00')).toBeVisible();
  await fill(/^From date/, '2028-02-29');
  await fill(/^Through date/, '2028-02-29');
  await expect(page.getByText('Expenses · 1 · INR 1,270.55')).toBeVisible();
  await fill(/^Party name filter/, 'Unmatched organization');
  await expect(page.getByText('Expenses · 0 · INR 0.00')).toBeVisible();
  await expect(page.getByText('Net payments · INR 0.00')).toBeVisible();
  await fill(/^Party name filter/, 'FIXTURE SUPPLIER');
  await expect(page.getByText('Expenses · 1 · INR 1,270.55')).toBeVisible();
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Print draft / save PDF' }).click();
  const printPage = await opened;
  await expect(
    printPage.getByText(
      '2028-02-29 through 2028-02-29 · Party filter: FIXTURE SUPPLIER · Local drafts only',
    ),
  ).toBeVisible();
  await expect(
    printPage.getByRole('row', {
      name: 'UPI INR 0.00 INR 100.05 INR -100.05',
    }),
  ).toBeVisible();
  await printPage.close();

  const editor = await context.newPage();
  try {
    const newTotal = page.getByText('Net payments · INR -130.25');
    await editor.goto(paymentPath);
    await editor.getByRole('textbox', { name: /^Amount/ }).fill('130.25');
    await saved(editor);
    await expect(newTotal).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: /^Party name filter/ }),
    ).toHaveValue('FIXTURE SUPPLIER');
  } finally {
    await editor.close();
  }

  await page.getByRole('button', { name: 'Back to reports' }).click();
  await page.goto('/modules/expenses');
  await page.getByRole('button', { name: 'Open EXP-001' }).click();
  await saved(page);
  await expect(page.getByText('Total · INR 1,270.55')).toBeVisible();
  await fill(/^Date/, '2027-02-29');
  await expect(page.getByText('Total · INR 1,270.55')).toHaveCount(0);
  await expect(
    page.getByText('Enter a valid date in YYYY-MM-DD format.'),
  ).toBeVisible();
  await context.setOffline(false);
});

test('independent site drafts survive offline reopening', async ({
  page,
  context,
}) => {
  await page.goto('/operations/save_inventory_locations');
  await offlineReady(page);
  await context.setOffline(true);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Name *', exact: true });
  await field.fill('Main warehouse');
  await saved(page);
  await click('Manage drafts');
  await click('New separate draft');
  await expect(field).toHaveValue('');
  await field.fill('East warehouse');
  await saved(page);
  await page.reload();
  await expect(field).toHaveValue('Main warehouse');
  await click('Manage drafts');
  await page.getByRole('button', { name: /^Open East warehouse/ }).click();
  await expect(field).toHaveValue('East warehouse');
  await click('Manage drafts');
  await click('Open original draft');
  await expect(field).toHaveValue('Main warehouse');
  await context.setOffline(false);
});

test('BOQ rejects an outdated preview after another tab edits the quote', async ({
  page,
  context,
}) => {
  await page.goto('/quotations');
  const length = page.getByRole('textbox', { name: 'Floor 1 length (ft)' });
  const savedQuote = page.getByText('Draft saved on this device');
  await length.fill('24');
  await expect(savedQuote).toBeVisible();
  const boq = await context.newPage();
  await boq.goto('/boq');
  const click = (name: string) => boq.getByRole('button', { name }).click();
  await click('Preview saved quotation floors');
  await expect(
    boq.getByRole('button', { name: 'Replace BOQ floors' }),
  ).toBeVisible();
  await length.fill('36');
  await expect(savedQuote).toBeVisible();
  await click('Replace BOQ floors');
  await expect(boq.getByText(/The saved quotation changed/)).toBeVisible();
  const copied = boq.getByRole('textbox', { name: 'Length (ft) · 1' });
  await expect(copied).toHaveValue('40');
  await click('Preview saved quotation floors');
  await click('Replace BOQ floors');
  await expect(copied).toHaveValue('36');
});

test('named cutlists keep separate edits and return from settings offline', async ({
  page,
  context,
}) => {
  await page.goto('/cutlist');
  await offlineReady(page);
  await context.setOffline(true);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const title = page.getByRole('textbox', { name: 'Batch name' });
  const unit = page.getByRole('textbox', { name: 'Unit name' });
  await title.fill('Kitchen batch');
  await click('New cutlist');
  await expect(title).toHaveValue(/^Cutlist /);
  await title.fill('Bedroom batch');
  await unit.fill('Wardrobe B');
  await click('Manufacturing settings');
  await click('Back to cutlist');
  await expect(unit).toHaveValue('Wardrobe B');
  await click('Saved cutlists');
  await click('Open Kitchen batch');
  await expect(unit).toHaveValue('Wardrobe 1');
  await click('Saved cutlists');
  await click('Open Bedroom batch');
  await expect(title).toHaveValue('Bedroom batch');
  await page.reload();
  await expect(unit).toHaveValue('Wardrobe B');
  await context.setOffline(false);
});

test('site notes retain their source version offline', async ({
  page,
  context,
}) => {
  await page.goto('/operations/site_note');
  await offlineReady(page);
  await context.setOffline(true);
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await click('Sample villa inspection');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  const note = page.getByRole('textbox', { name: 'Site note *', exact: true });
  await note.fill('Check the entrance');
  await saved(page);
  await page.reload();
  await expect(note).toHaveValue('Check the entrance');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await click('Villa wiring task');
  await expect(
    page.getByText(/Use a separate draft for another source record/).first(),
  ).toBeVisible();
  await expect(note).toHaveValue('Check the entrance');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await click('Validate draft');
  await expect(
    page.getByText(/The draft passes the existing business schema/),
  ).toBeVisible();
  await context.setOffline(false);
});

test('offline transfers require distinct stores after reload', async ({
  page,
  context,
}) => {
  await page.goto('/operations/stock_transfer');
  await offlineReady(page);
  await context.setOffline(true);
  const choose = (field: string, name: string) =>
    page
      .getByTestId('reference-' + field)
      .getByRole('button', { name, exact: true })
      .click();
  const validate = () =>
    page.getByRole('button', { name: 'Validate draft' }).click();
  await choose('lot_id', 'VILLA-LOT-01');
  await choose('source_location_id', 'Villa store');
  await choose('destination_location_id', 'Villa store');
  await page.getByRole('textbox', { name: 'Quantity *' }).fill('2.5');
  await page.getByRole('textbox', { name: 'Reason *' }).fill('Site transfer');
  await saved(page);
  await page.reload();
  await validate();
  await expect(
    page.getByText(/Choose a destination different from the source/).first(),
  ).toBeVisible();
  await choose('destination_location_id', 'Villa annex');
  await saved(page);
  await validate();
  await expect(
    page.getByText(/The draft passes the existing business schema/),
  ).toBeVisible();
  await context.setOffline(false);
});

test('correct and link an offline customer after reopening', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto('/modules/customers');
  await offlineReady(page);
  await context.setOffline(true);
  await click('New local draft');
  await saved(page);
  const name = 'viLLa B';
  const customer = page.getByRole('textbox', { name: /^Customer name/ });
  await expect(customer).toHaveAttribute(
    'data-testid',
    'draft-field:display_name',
  );
  await customer.pressSequentially(name);
  const phone = page.getByRole('textbox', { name: 'Phone', exact: true });
  await phone.fill('123');
  await saved(page);
  await page.reload();
  await expect(customer).toHaveValue(name);
  await expect(phone).toHaveValue('123');
  const warning = page.getByText(/Use 7 to 15 digits/);
  await expect(warning).toBeVisible();
  await phone.fill('+91 90000 01234');
  await expect(warning).toHaveCount(0);
  await saved(page);
  await page.goto('/quotations');
  await click('Link customer');
  await click(`Select ${name} · +91 90000 01234`);
  await expect(
    page.getByRole('textbox', { name: 'Customer / prospect' }),
  ).toHaveValue(name);
  await context.setOffline(false);
});

test('material requests and work progress validate offline', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const fill = (name: string, value: string) =>
    page.getByRole('textbox', { name, exact: true }).fill(value);
  const validate = async () => {
    await saved(page);
    await click('Validate draft');
  };
  const valid = page.getByText(/The draft passes the existing business schema/);
  await page.goto('/operations/request_create');
  await offlineReady(page);
  await context.setOffline(true);
  await click('Villa interior test');
  await page
    .getByTestId('reference-source_location_id')
    .getByRole('button', { name: 'Villa store' })
    .click();
  await page
    .getByTestId('reference-destination_location_id')
    .getByRole('button', { name: 'Villa annex' })
    .click();
  await fill('Reason *', 'Foundation work');
  await click('Add materials row');
  await click('Sample cement');
  await fill('Purchase unit *', 'bag');
  await fill('Requested quantity *', '0');
  await validate();
  await expect(
    page.getByText(/quantity greater than zero/).first(),
  ).toBeVisible();
  await fill('Requested quantity *', '15');
  await saved(page);
  await page.reload();
  await validate();
  await expect(valid).toBeVisible();
  await page.goto('/operations/work_order_progress');
  await click('Villa flooring');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await fill('Completed % *', '60');
  await fill('Accepted % *', '60.000001');
  await validate();
  await expect(
    page.getByText(/Accepted work cannot exceed/).first(),
  ).toBeVisible();
  await fill('Accepted % *', '60');
  await validate();
  await expect(valid).toBeVisible();
  await context.setOffline(false);
});

test('inspection decisions recheck frozen results after reload', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const decide = (name: string) =>
    page.getByRole('radio', { name, exact: true }).click();
  await page.goto('/operations/inspection_approve');
  await offlineReady(page);
  await context.setOffline(true);
  await click('Villa QC review');
  await expect(page.getByRole('textbox', { name: 'Key *' })).toHaveValue(
    'entry_door',
  );
  await decide('passed');
  await decide('fail');
  await saved(page);
  await page.reload();
  await click('Validate draft');
  await expect(
    page.getByText(/A failed item prevents approval/).first(),
  ).toBeVisible();
  await decide('pass');
  await saved(page);
  await click('Validate draft');
  await expect(
    page.getByText(/The draft passes the existing business schema/),
  ).toBeVisible();
  await context.setOffline(false);
});

test('offline salaries retain net pay', async ({ page, context }) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const fill = (name: RegExp, value: string) =>
    page.getByRole('textbox', { name }).fill(value);
  await page.goto('/modules/salaries');
  await offlineReady(page);
  await context.setOffline(true);
  await click('New local draft');
  await saved(page);
  await fill(/^Employee name/, 'Sample staff');
  await fill(/^Salary month/, '2026-12');
  await fill(/^Gross pay/, '35800.10');
  await fill(/^Deductions/, '35800.11');
  await expect(
    page.getByText('Deductions cannot exceed gross pay.'),
  ).toBeVisible();
  await fill(/^Deductions/, '700.11');
  await saved(page);
  await page.goto('/modules/salaries');
  await click('Open Sample staff');
  await expect(page.getByText('Net pay · INR 35,099.99')).toBeVisible();
  await context.setOffline(false);
});

test('attendance stays with the selected date offline', async ({
  page,
  context,
}) => {
  await page.goto('/modules/employees');
  await offlineReady(page);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Open Villa supervisor' }).click();
  const day = page.getByRole('textbox', { name: 'Attendance date' });
  const notes = page.getByRole('textbox', { name: 'Attendance notes' });
  await day.fill('2028-02-29');
  const halfDay = page.getByRole('radio', { name: 'half day' });
  await expect(halfDay).not.toBeChecked();
  await halfDay.click();
  await expect(halfDay).toBeChecked();
  await notes.fill('Morning shift');
  await expect(page.getByText(/Attendance draft saved locally/)).toBeVisible();
  await expect(day).toHaveValue('2028-02-29');
  await day.fill('2028-03-01');
  await expect(notes).toHaveValue('');
  await expect(halfDay).not.toBeChecked();
  await page.reload();
  await day.fill('2028-02-29');
  await expect(notes).toHaveValue('Morning shift');
  await expect(halfDay).toBeChecked();
  await expect(page.getByText(/Attendance draft saved locally/)).toBeVisible();
  await context.setOffline(false);
});

test('offline snag assignment cannot move to another defect', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto('/operations/snag_assign');
  await offlineReady(page);
  await context.setOffline(true);
  await click('Villa door gap');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await click('Villa inspector');
  await saved(page);
  await page.reload();
  await click('Villa window gap');
  await expect(
    page.getByText(/Use a separate draft for another snag/).first(),
  ).toBeVisible();
  await click('Validate draft');
  await expect(page.getByText(/draft passes the existing/)).toBeVisible();
  await context.setOffline(false);
});

test('work orders and measured quantities survive offline review', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const fill = (name: string, value: string) =>
    page.getByRole('textbox', { name, exact: true }).fill(value);
  const validate = async () => {
    await saved(page);
    await click('Validate draft');
    await expect(page.getByText(/draft passes the existing/)).toBeVisible();
  };
  await page.goto('/operations/work_order_create');
  await offlineReady(page);
  await context.setOffline(true);
  await click('Villa execution plan');
  await click('Villa joinery');
  await click('Villa entrance');
  await fill('Title *', 'Entrance doors');
  await fill('Scope *', 'Install both doors');
  await fill('Unit *', 'each');
  await fill('Quantity *', '2');
  await fill('Agreed amount *', '15000.50');
  await saved(page);
  await page.reload();
  await validate();
  await page.goto('/operations/work_order_measure');
  await click('Villa flooring');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await fill('Measured quantity *', '20.125');
  await fill('Measurement note *', 'Entrance flooring');
  await saved(page);
  await page.reload();
  await click('Villa painting');
  await expect(
    page.getByText(/Use a separate draft for another work/).first(),
  ).toBeVisible();
  await validate();
  await page.goto('/operations/measurement_verify');
  await click('Villa floor measurement');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await fill('Reason *', 'Checked site dimensions');
  await validate();
  await context.setOffline(false);
});

test('handover review retains an unchanged warranty boundary offline', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto('/operations/handover_save');
  await offlineReady(page);
  await context.setOffline(true);
  await click('Villa handover checklist');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  const end = page.getByRole('textbox', { name: 'Warranty end' });
  await end.fill('2028-02-28');
  await saved(page);
  await page.reload();
  await click('Validate draft');
  await expect(page.getByText(/Blank dates keep saved/).first()).toBeVisible();
  await end.fill('2029-02-28');
  await saved(page);
  await click('Validate draft');
  await expect(page.getByText(/draft passes the existing/)).toBeVisible();
  await context.setOffline(false);
});

test('offline material approvals stay with the chosen request', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto('/operations/request_approve');
  await offlineReady(page);
  await context.setOffline(true);
  await click('Villa timber request');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await click('Add approvals row');
  await click('Villa timber line');
  const quantity = page.getByRole('textbox', {
    name: 'Total approved quantity *',
    exact: true,
  });
  await quantity.fill('-0.000001');
  await saved(page);
  await click('Validate draft');
  await expect(
    page.getByText(/approved quantity cannot be negative/).first(),
  ).toBeVisible();
  await quantity.fill('0');
  await saved(page);
  await click('Validate draft');
  await expect(
    page.getByText(/Approve a positive quantity or reject the request/).first(),
  ).toBeVisible();
  await quantity.fill('12.000002');
  await saved(page);
  await click('Validate draft');
  await expect(
    page.getByText(/Approved quantity cannot exceed the requested/).first(),
  ).toBeVisible();
  await quantity.fill('1.000001');
  await click('Villa paint line');
  await saved(page);
  await click('Validate draft');
  await expect(
    page.getByText(/Choose an item from the selected request/).first(),
  ).toBeVisible();
  await click('Villa timber line');
  await saved(page);
  await page.reload();
  await click('Villa paint request');
  await expect(
    page.getByText(/Use a separate draft for another request/).first(),
  ).toBeVisible();
  await expect(quantity).toHaveValue('1.000001');
  await click('Validate draft');
  await expect(page.getByText(/draft passes the existing/)).toBeVisible();
  await context.setOffline(false);
});

test('task and milestone progress remain bound to the reviewed source', async ({
  page,
  context,
}) => {
  const click = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto('/operations/task_progress');
  await offlineReady(page);
  await context.setOffline(true);
  for (const [action, original, alternate] of [
    ['task_progress', 'Sample villa inspection', 'Villa wiring task'],
    ['milestone_progress', 'Villa structure', 'Villa finishes'],
  ]) {
    await page.goto('/operations/' + action);
    await click(alternate);
    await expect(page.getByText('Selected version 2')).toBeVisible();
    await saved(page);
    // A source-only draft is still safe to reassign.
    await click(original);
    await expect(page.getByText('Selected version 1')).toBeVisible();
    const progress = page.getByRole('textbox', { name: 'Progress % *' });
    const inProgress = page.getByRole('radio', { name: 'in progress' });
    await inProgress.click();
    if (action === 'milestone_progress') {
      await progress.fill('100.000001');
      await saved(page);
      await click('Validate draft');
      await expect(
        page.getByText(/Enter a percentage from 0 to 100/).first(),
      ).toBeVisible();
    }
    await progress.fill('25.500001');
    await saved(page);
    await page.reload();
    await expect(inProgress).toBeChecked();
    await click(alternate);
    await expect(
      page.getByText(/Use a separate draft for another source record/).first(),
    ).toBeVisible();
    await expect(progress).toHaveValue('25.500001');
    await expect(page.getByText('Selected version 1')).toBeVisible();
    await click('Validate draft');
    await expect(page.getByText(/draft passes the existing/)).toBeVisible();
  }
  await context.setOffline(false);
});

test('offline task dependency review keeps links inside the project', async ({
  page,
  context,
}) => {
  const choose = (field: string, name: string) =>
    page
      .getByTestId('reference-' + field)
      .getByRole('button', { name, exact: true })
      .click();
  const validate = async () => {
    await saved(page);
    await page.getByRole('button', { name: 'Validate draft' }).click();
  };
  await page.goto('/operations/dependency_add');
  await offlineReady(page);
  await context.setOffline(true);
  await choose('id', 'Sample villa inspection');
  await expect(page.getByText('Selected version 1')).toBeVisible();
  await choose('predecessor_id', 'Sample villa inspection');
  await validate();
  await expect(page.getByText(/own predecessor/).first()).toBeVisible();
  await choose('predecessor_id', 'Task from separate project');
  await saved(page);
  await page.reload();
  await validate();
  await expect(page.getByText(/same project/).first()).toBeVisible();
  await choose('predecessor_id', 'Villa wiring task');
  await validate();
  await expect(page.getByText(/draft passes the existing/)).toBeVisible();
  await context.setOffline(false);
});

test('offline site issue respects the remaining request approval', async ({
  page,
  context,
}) => {
  const choose = (field: string, name: string) =>
    page
      .getByTestId('reference-' + field)
      .getByRole('button', { name, exact: true })
      .click();
  const validate = async () => {
    await saved(page);
    await page.getByRole('button', { name: 'Validate draft' }).click();
  };
  await page.goto('/operations/stock_issue_to_site');
  await offlineReady(page);
  await context.setOffline(true);
  await choose('project_id', 'Villa interior test');
  await choose('lot_id', 'VILLA-LOT-01');
  await choose('source_location_id', 'Villa store');
  await choose('destination_location_id', 'Villa annex');
  await choose('request_item_id', 'Villa cement allocation');
  await page.getByRole('textbox', { name: 'Received by *' }).fill('Test team');
  await page.getByRole('textbox', { name: 'Reason *' }).fill('Stage delivery');
  const quantity = page.getByRole('textbox', { name: 'Quantity *' });
  await quantity.fill('2.000002');
  await saved(page);
  await page.reload();
  await validate();
  await expect(
    page.getByText(/within the approved balance/).first(),
  ).toBeVisible();
  await quantity.fill('2.000001');
  await validate();
  await expect(page.getByText(/draft passes the existing/)).toBeVisible();
  await context.setOffline(false);
});
