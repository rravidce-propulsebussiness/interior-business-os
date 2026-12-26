// Run after build.mjs. Chromium exercises production JS with only a simulated native bridge.
import { remaining } from './lease.mjs';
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
    // Native constructs both ends of the seven-day grant from one issue time.
    const verified = Date.now();
    const expires = verified + 604800000;
    assert.equal(remaining({ verified, expires }, verified), 604800000);
    assert.equal(remaining({ verified, expires: expires + 1 }, verified), 0);
    assert.equal(remaining({ verified, expires }, expires), 0);
    const day = 86400000;
    for (const age of [day, 2 * day, 7 * day - 1]) {
      assert.equal(
        remaining({ verified, expires }, verified + age),
        7 * day - age,
      );
      assert.equal(remaining({ verified }, verified + age), 0);
    }
    assert.equal(remaining({ verified, expires }, verified - 1), 0);
    const options = {
      verified,
      expires,
      defaultCurrency: 'INR',
      contactToken: 'contact-1',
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
        {
          id: 'b',
          name: 'Earlier Client',
          phone: '9999999998',
          email: '',
          industryKey: 'construction',
          location: 'Hyderabad',
          project_size: '110',
          floorCount: 2,
          lead_number: 'B1',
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
    const leadId = '00000000-0000-4000-8000-000000000005';
    options.leads.push({
      ...options.leads[0],
      id: leadId,
      name: 'Lead handoff',
      lead_number: 'C1',
    });
    const leadAddress = address + '?lead=' + leadId;
    const missingLead = leadAddress.replace('000000000005', '000000000006');
    const chosen =
      address +
      '?package=' +
      options.pricing.packages[0].id +
      '&industry=construction';
    const unavailable = chosen.replace('000000000001', '000000000002');
    await page.route('**/*', async (r) => {
      const url = r.request().url();
      if (
        [address, chosen, unavailable, leadAddress, missingLead].includes(url)
      )
        return r.fulfill({
          contentType: 'text/html',
          body: `<div id="studio" data-editor-owner="fixture"></div><script id="options" type="application/json">${JSON.stringify(options)}</script><script>const optionsNode=document.getElementById('options');const initial=JSON.parse(optionsNode.textContent);initial.contactToken=window.saved.contactToken;initial.contactDraft=window.saved.contactDraft??null;optionsNode.textContent=JSON.stringify(initial);</script><link rel="stylesheet" href="/studio.css"><script src="/studio.js"></script>`,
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
      window.contactBoots =
        Number(sessionStorage.getItem('contact-boots') || 0) + 1;
      sessionStorage.setItem('contact-boots', String(window.contactBoots));
      window.saved = JSON.parse(
        sessionStorage.getItem('fixture') || 'null',
      ) || {
        rows: [],
        version: 0,
        contactToken: 'contact-1',
        contactRevision: 1,
        archives: [],
        requests: [],
        rejected: [],
        receipts: {},
      };
      window.BusinessSyncSettings = {
        postMessage(raw) {
          window.printed = JSON.parse(raw);
        },
      };
      window.BusinessEditorStore = {
        postMessage(text) {
          const input = JSON.parse(text);
          const {
            id,
            owner,
            version,
            rows,
            contactDraft,
            contactToken,
            recovery,
          } = input;
          const state = window.saved;
          state.requests.push(input);
          const response = { id, ok: true, generation: 'fixture-generation' };
          const rotate = () => {
            state.contactToken = 'contact-' + ++state.contactRevision;
          };
          try {
            if (owner !== 'fixture') throw Error('Wrong fixture owner');
            if (
              (rows ||
                contactDraft ||
                recovery?.action === 'contact_restore') &&
              input.generation !== 'fixture-generation'
            )
              throw Error('Stale menu generation');
            if (recovery) {
              const copies = [state.earlier, ...state.archives].filter(Boolean);
              const selected = copies.find(
                (copy) =>
                  copy.source === recovery.source &&
                  copy.key === recovery.key &&
                  copy.fingerprint === recovery.fingerprint,
              );
              if (recovery.action === 'list')
                response.recovery = { items: [], next: null };
              else if (recovery.action === 'contact_list')
                response.recovery = {
                  items: copies.map((copy) => {
                    const item = { ...copy };
                    delete item.draft;
                    return item;
                  }),
                  next: null,
                };
              else if (recovery.action === 'contact_inspect') {
                if (!selected) throw Error('Contact source changed');
                response.contactRecovery = {
                  draft: selected.draft,
                  currentDraft: state.contactDraft ?? null,
                  currentExists: !!state.contactDraft,
                  contactToken: state.contactToken,
                };
              } else if (recovery.action === 'contact_restore') {
                const receipt =
                  recovery.source +
                  recovery.fingerprint +
                  recovery.expectedContactToken;
                if (state.receipts[receipt] === state.contactToken)
                  response.recovery = {
                    restored: true,
                    already: true,
                    contactToken: state.contactToken,
                    reopen: '/dashboard/device-quotation',
                  };
                else {
                  if (
                    !selected ||
                    recovery.expectedContactToken !== state.contactToken ||
                    recovery.replaceCurrent !== true
                  )
                    throw Error('Current contact changed');
                  if (state.contactDraft)
                    state.archives.push({
                      source: 'archive:' + state.contactToken,
                      key: state.contactDraft.key,
                      fingerprint: state.contactToken,
                      kind: 'contact',
                      label: 'Preserved current contact',
                      state: 'draft',
                      draft: structuredClone(state.contactDraft),
                    });
                  state.contactDraft = structuredClone(selected.draft);
                  if (selected === state.earlier) state.earlier = null;
                  rotate();
                  state.receipts[receipt] = state.contactToken;
                  response.recovery = {
                    restored: true,
                    contactToken: state.contactToken,
                    reopen: '/dashboard/device-quotation',
                  };
                }
              } else throw Error('Unexpected recovery command');
            } else if (contactDraft) {
              if (contactToken !== state.contactToken)
                throw Error('Stale mounted contact form');
              state.contactDraft = contactDraft;
              rotate();
              response.contactToken = state.contactToken;
            } else if (rows) {
              if (version !== state.version) throw Error('Stale queue version');
              const before = new Set(state.rows.map((row) => row.key));
              const created = rows.filter(
                (row) => row.kind === 'quote' && !before.has(row.key),
              );
              if (created.length) {
                if (
                  contactToken !== state.contactToken ||
                  created.length !== 1 ||
                  created[0].key !== state.contactDraft?.key
                )
                  throw Error('Stale contact creation');
                delete state.contactDraft;
                rotate();
                response.contactToken = state.contactToken;
              }
              state.rows = rows;
              state.version++;
            }
          } catch (error) {
            response.ok = false;
            response.message = error.message;
            state.rejected.push({ id, message: error.message });
          }
          sessionStorage.setItem('fixture', JSON.stringify(window.saved));
          this.onmessage({
            data: JSON.stringify({
              ...response,
              rows: state.rows,
              version: state.version,
              recoveryAvailable: !!state.earlier || state.archives.length > 0,
            }),
          });
        },
      };
    });
    await page.goto(missingLead);
    await page.getByRole('link', { name: 'Return to leads' }).waitFor();
    assert.equal(await page.locator('.qs-create-form').count(), 0);
    await page.goto(leadAddress);
    assert.equal(await page.locator('select').first().inputValue(), leadId);
    assert.equal(
      await page.getByPlaceholder('Enter client name').inputValue(),
      'Lead handoff',
    );
    await page.goto(unavailable);
    await page.getByRole('alert').getByText('Return to packages').waitFor();
    assert.equal(await page.locator('.qs-create-form').count(), 0);
    await page.goto(chosen);
    await page.getByText(/Package selected · Your lead/).waitFor();
    await page.goto(address);
    try {
      await page.locator('select').first().selectOption('a');
    } catch (error) {
      console.error('Synthetic quotation startup', {
        offline,
        failures,
        remaining: remaining(options, Date.now()),
        headings: await page.locator('h1,h2').allTextContents(),
      });
      throw error;
    }
    await page.locator('textarea').fill('Keep the staircase on the south side');
    await page.waitForFunction(() =>
      window.saved.contactDraft?.data.notes?.includes('staircase'),
    );
    assert.equal(await page.evaluate(() => window.saved.rows.length), 0);
    options.contactDraft = await page.evaluate(() => window.saved.contactDraft);
    await page.goto(leadAddress);
    await page.getByRole('link', { name: 'Resume saved contact' }).waitFor();
    assert.equal(await page.locator('.qs-create-form').count(), 0);
    assert.deepEqual(
      await page.evaluate(() => window.saved.contactDraft),
      options.contactDraft,
    );
    await page.getByRole('link', { name: 'Resume saved contact' }).click();
    await page.waitForURL(address);
    assert.equal(
      await page.locator('textarea').inputValue(),
      'Keep the staircase on the south side',
    );
    await page.reload();
    assert.equal(
      await page.locator('textarea').inputValue(),
      'Keep the staircase on the south side',
    );
    // Exercise contact restoration through the actual packaged form. The
    // bridge is synthetic; native authorization/CAS has separate tests.
    const oldMountedToken = await page.evaluate(
      () => window.saved.contactToken,
    );
    const priorContactBoots = await page.evaluate(() => window.contactBoots);
    options.initialLeadId = 'a';
    await page.evaluate(() => {
      const draft = structuredClone(window.saved.contactDraft);
      draft.key = '00000000-0000-4000-8000-000000000003';
      draft.leadId = 'b';
      draft.data.clientName = 'Earlier Client';
      draft.data.notes = 'Earlier saved contact requirements';
      window.saved.earlier = {
        source: 'menu:' + 'a'.repeat(64),
        key: draft.key,
        fingerprint: 'b'.repeat(64),
        kind: 'contact',
        label: 'Earlier contact requirements',
        state: 'draft',
        draft,
      };
      sessionStorage.setItem('fixture', JSON.stringify(window.saved));
      window.dispatchEvent(new Event('phone-editor-updated'));
    });
    await page.getByText('Earlier contact drafts', { exact: true }).click();
    await page
      .getByRole('button', { name: 'Find contact drafts', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Review contact copy', exact: true })
      .click();
    await page
      .getByRole('region', { name: 'Saved contact comparison' })
      .getByText('Earlier saved contact requirements', { exact: true })
      .waitFor();
    await page
      .locator('textarea')
      .fill('Latest typing retained before recovery');
    await page.evaluate(() =>
      history.replaceState(null, '', '?lead=a&mode=sft#phone-stale-form'),
    );
    const acceptContact = (dialog) => dialog.accept();
    page.on('dialog', acceptContact);
    await page
      .getByRole('button', { name: 'Open contact draft', exact: true })
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector('textarea')?.value ===
        'Earlier saved contact requirements',
    );
    assert.equal(page.url(), address);
    assert.equal(
      await page.evaluate(() => window.contactBoots),
      priorContactBoots + 1,
    );
    assert.equal(await page.locator('select').first().inputValue(), 'b');
    page.off('dialog', acceptContact);
    assert.equal(await page.evaluate(() => window.saved.rows.length), 0);
    assert.equal(
      await page.evaluate(() =>
        window.saved.archives.some(
          (copy) =>
            copy.draft.data.notes === 'Latest typing retained before recovery',
        ),
      ),
      true,
    );
    assert.equal(await page.locator('textarea').isEnabled(), true);
    await page.locator('textarea').fill('Recovered contact remains editable');
    await page.waitForFunction(
      () =>
        window.saved.contactDraft?.data.notes ===
        'Recovered contact remains editable',
    );
    await page.evaluate((oldToken) => {
      const stale = structuredClone(window.saved.contactDraft);
      stale.data.notes = 'Late stale autosave';
      window.BusinessEditorStore.postMessage(
        JSON.stringify({
          id: 'stale-contact-check',
          owner: 'fixture',
          generation: 'fixture-generation',
          contactToken: oldToken,
          contactDraft: stale,
        }),
      );
    }, oldMountedToken);
    assert.equal(
      await page.evaluate(() => window.saved.contactDraft.data.notes),
      'Recovered contact remains editable',
    );
    assert.equal(
      await page.evaluate(() =>
        window.saved.rejected.some((item) => item.id === 'stale-contact-check'),
      ),
      true,
    );
    assert.equal(await page.evaluate(() => window.saved.rows.length), 0);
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
      'Contact drafts restored without submission; G+1 draft created, no external traffic',
    );
    await context.close();
  }
} finally {
  await browser.close();
}
