// Run after build.mjs. Chromium exercises production JS with only a simulated native bridge.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const dir = new URL(
  '../hybrid/build/generated/runtime/studio/',
  import.meta.url,
);
try {
  for (const offline of [false, true]) {
    const context = await browser.newContext({
      offline,
      viewport: { width: 390, height: 840 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const failures = [];
    page.on('pageerror', (e) => failures.push(e.message));
    const options = {
      verified: Date.now(),
      expires: Date.now() + 604800000,
      defaultCurrency: 'INR',
      industries: [{ key: 'construction', name: 'Construction' }],
      leads: [
        {
          id: 'a',
          name: 'Sample Client',
          phone: '9999999999',
          email: '',
          industryKey: 'construction',
          location: 'Hyderabad',
          project_size: '110',
          floorCount: 2,
          lead_number: 'A1',
        },
      ],
      pricing: {
        rates: [],
        packages: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            name: 'Standard',
            code: 'STD',
            ratePerSqft: '2000',
            specSections: [],
            status: 'active',
          },
        ],
      },
    };
    const address = 'https://local.test/dashboard/device-quotation';
    await page.route('**/*', async (r) => {
      const url = r.request().url();
      if (url === address)
        return r.fulfill({
          contentType: 'text/html',
          body: `<div id="studio" data-editor-owner="fixture"></div><script id="options" type="application/json">${JSON.stringify(options)}</script><link rel="stylesheet" href="/studio.css"><script src="/studio.js"></script>`,
        });
      if (/^https:\/\/local\.test\/studio\.(js|css)$/.test(url))
        return r.fulfill({
          body: await readFile(new URL(url.split('/').pop(), dir)),
          contentType: url.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      failures.push(url);
      return r.abort();
    });
    await page.addInitScript(() => {
      window.saved = JSON.parse(
        sessionStorage.getItem('fixture') || 'null',
      ) || { rows: [], version: 0 };
      window.BusinessSyncSettings = {
        postMessage(raw) {
          window.printed = JSON.parse(raw);
        },
      };
      window.BusinessEditorStore = {
        postMessage(text) {
          const { id, owner, version, rows, contactDraft } = JSON.parse(text);
          const ok =
            owner === 'fixture' && (!rows || version === window.saved.version);
          if (ok && contactDraft) window.saved.contactDraft = contactDraft;
          if (ok && rows) window.saved = { rows, version: version + 1 };
          sessionStorage.setItem('fixture', JSON.stringify(window.saved));
          this.onmessage({ data: JSON.stringify({ id, ok, ...window.saved }) });
        },
      };
    });
    await page.goto(address);
    await page.locator('select').first().selectOption('a');
    await page.locator('textarea').fill('Keep the staircase on the south side');
    await page.waitForFunction(() =>
      window.saved.contactDraft?.data.notes?.includes('staircase'),
    );
    assert.equal(await page.evaluate(() => window.saved.rows.length), 0);
    options.contactDraft = await page.evaluate(() => window.saved.contactDraft);
    await page.reload();
    assert.equal(
      await page.locator('textarea').inputValue(),
      'Keep the staircase on the south side',
    );
    delete options.contactDraft;
    await page.locator('button[type=submit]').click();
    await page
      .locator('.qs-build-package select')
      .selectOption({ label: 'Standard' });
    await page.locator('.qs-work-summary').waitFor();
    assert.match(
      await page.locator('.qs-work-summary').innerText(),
      /2 floors/,
    );
    const saved = await page.evaluate(() => window.saved);
    assert.equal(saved.rows.length, 1);
    assert.equal(saved.rows[0].state, 'draft');
    assert.equal(saved.rows[0].floors, 2);
    for (const [field, value] of [
      ['lengthFeet', '55'],
      ['widthFeet', '18'],
      ['heightFeet', '11'],
    ]) {
      await page
        .locator('input[aria-label$="' + field + '"]')
        .first()
        .fill(value);
    }
    const totals = await page.locator('.qs-work-summary').innerText();
    assert.match(totals, /1,980 SFT/);
    assert.match(totals, /39,60,000/);
    await page.waitForFunction(
      () => window.saved.rows[0].pricingDraft?.rows?.[0]?.heightFeet === '11',
    );
    assert.equal(
      await page.evaluate(() => window.saved.rows[0].state),
      'draft',
    );
    await page.goto(address);
    await page.getByText('Continue quotation').click();
    await page.waitForFunction(() =>
      document
        .querySelector('.qs-work-summary')
        ?.innerText.includes('39,60,000'),
    );
    await page.getByText('Save draft PDF').click();
    assert.match(
      JSON.stringify(await page.evaluate(() => window.printed)),
      /3960000/,
    );
    await page.locator('[data-studio-save="quote"]').click();
    await page.waitForFunction(() => window.saved.rows[0].state === 'pending');
    assert.equal(
      await page.evaluate(() => window.saved.rows[0].pricingDraft),
      undefined,
    );
    assert.equal(await page.evaluate(() => window.saved.rows.length), 1);
    await page.goto(address);
    await page.reload();
    await page.getByText('Continue quotation').click();
    await page.waitForFunction(() =>
      document
        .querySelector('.qs-work-summary')
        ?.innerText.includes('39,60,000'),
    );
    assert.equal(await page.evaluate(() => window.saved.rows.length), 1);
    await page.evaluate(() =>
      window.dispatchEvent(new Event('business-access-revoked')),
    );
    await page.getByRole('button', { name: 'Refresh access' }).waitFor();
    assert.equal(await page.locator('.qs-work-summary').count(), 0);
    assert.equal(
      await page.evaluate(() => window.saved.rows[0].state),
      'pending',
    );
    assert.deepEqual(failures, []);
    console.log(
      offline ? 'Offline' : 'Online',
      'G+1 draft created, no external traffic',
    );
    await context.close();
  }
} finally {
  await browser.close();
}
