import { test, expect, chromium, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
async function newLead(page: Page, name: string) {
  await page.goto('/modules/leads');
  await page
    .getByRole('button', { name: 'New local draft', exact: true })
    .click();
  await saved(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
  await saved(page);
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
  await saved(page);
  await page.goto('/modules/leads');
  await expect(
    page.getByRole('button', { name: 'Open Edited with no network' }),
  ).toBeVisible();
  await page.goto(path);
  await expect(page.getByRole('textbox', { name: /^Name/ })).toHaveValue(
    'Edited with no network',
  );
  await context.setOffline(false);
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
  await page.goto('/settings');
  await page
    .getByRole('button', { name: 'Switch to test workspace B' })
    .click();
  await expect(page.getByText('Active synthetic workspace: B')).toBeVisible();
  await page.getByRole('link', { name: 'L Leads', exact: true }).click();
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
  await page.goto('/quotations');
  await page.getByRole('button', { name: 'Interior', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Item 1 quantity', exact: true })
    .fill('1.25');
  await page
    .getByRole('textbox', { name: 'Item 1 rate', exact: true })
    .fill('100.50');
  await page
    .getByRole('textbox', { name: 'Quotation discount (%)', exact: true })
    .fill('10');
  await expect(page.getByTestId('quotation-total')).toHaveText('₹113.06');
  await expect(page.getByText('Draft saved on this device')).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'Item 1 quantity', exact: true }),
  ).toHaveValue('1.25');
  await expect(page.getByTestId('quotation-total')).toHaveText('₹113.06');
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
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Share site-note.txt' }),
  ).toBeVisible();
  await page
    .getByRole('link', { name: 'S Sync & settings', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Switch to test workspace B' })
    .click();
  await expect(page.getByText('Active synthetic workspace: B')).toBeVisible();
  await page
    .getByRole('link', { name: 'F Documents & photos', exact: true })
    .click();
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
