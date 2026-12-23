import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { leadDetail, leadHistory, leadId } from './lead-workspace-fixture.mjs';

export async function checkLeadWorkspace({ context, offline, dir, shell }) {
  const url = 'https://local.test/dashboard/crm/leads/' + leadId;
  const base = {
    module: 'lead-workspaces:' + leadId,
    props: leadDetail,
    verified: Date.now(),
    version: 'a'.repeat(64),
    persistViews: true,
    shell: { ...shell, currentHref: '/dashboard/crm/leads' },
  };
  const values = Object.fromEntries(
    [1, 2].map((page) => [
      page === 1 ? url : url + '?page=' + page,
      {
        ...base,
        props: {
          ...leadDetail,
          history: leadHistory.slice((page - 1) * 25, page * 25),
          historyPage: page,
        },
      },
    ]),
  );
  // Previous links explicitly use ?page=1, while the canonical URL has no query.
  values[url + '?page=1'] = values[url];
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const mutations = [];
  let documents = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      mutations.push({ url: target.href, method: request.method() });
    if (target.href === url) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="fixture"></div><script id="options" type="application/json">${JSON.stringify(base)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(target.pathname))
      return route.fulfill({
        body: await readFile(new URL(target.pathname.slice(1), dir)),
        contentType: target.pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
      });
    errors.push(target.href);
    return route.abort();
  });
  await page.addInitScript((entries) => {
    window.leadFixtureEntries = entries;
    window.leadCommands = [];
    window.leadCategoryState = null;
    window.leadNativeWrites = [];
    window.leadModuleReplies = 0;
    window.businessPhoneEdit = async (change) => {
      window.leadCommands.push(structuredClone(change));
      if (change.kind === 'cmd_lead_category')
        window.leadCategoryState = 'pending';
      return { queued: true };
    };
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        const request = JSON.parse(raw);
        const write =
          'rows' in request || 'part' in request || 'contactDraft' in request;
        if (write) window.leadNativeWrites.push(request);
        queueMicrotask(() =>
          this.onmessage?.({
            data: JSON.stringify({
              id: request.id,
              ok: !write,
              rows: [],
              version: 0,
              generation: 'fixture-generation',
            }),
          }),
        );
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (request.remember) return;
        const entry = entries[request.url];
        const options =
          request.version && request.version === entry?.version
            ? {
                unchanged: true,
                version: entry.version,
                verified: entry.verified,
                leadCategoryState: window.leadCategoryState,
              }
            : entry
              ? {
                  ...entry,
                  props: {
                    ...entry.props,
                    phoneCategoryState: window.leadCategoryState ?? undefined,
                  },
                }
              : null;
        queueMicrotask(() => {
          this.onmessage?.({
            data: JSON.stringify({ url: request.url, options }),
          });
          window.leadModuleReplies++;
        });
      },
    };
  }, values);
  await page.goto(url);
  const active = page.locator('main.crm-lead-history-page:visible');
  const history = active.locator('#lead-history');
  await active
    .getByRole('heading', { name: 'Fixture homeowner', exact: true })
    .waitFor();
  await history.getByText('Conversation 1', { exact: true }).waitFor();
  assert.equal(await history.locator('.crm-history-timeline > li').count(), 25);
  assert.equal(
    await active
      .getByRole('link', { name: 'Call', exact: true })
      .getAttribute('href'),
    'tel:919111111111',
  );
  assert.equal(
    await active
      .getByRole('link', { name: 'WhatsApp', exact: true })
      .getAttribute('href'),
    'https://wa.me/919111111111',
  );
  await active
    .locator('.crm-quote-summary-top')
    .getByText('QUOTE-042', { exact: true })
    .waitFor();
  const descriptor = JSON.parse(
    decodeURIComponent(await active.getAttribute('data-phone-lead')),
  );
  assert.deepEqual(descriptor, {
    id: leadId,
    version: 7,
    fields: {
      name: leadDetail.lead.name,
      phone: leadDetail.lead.phone,
      location: leadDetail.lead.location,
      notes: leadDetail.lead.notes,
    },
  });
  await history.getByRole('button', { name: 'Calls', exact: true }).click();
  assert.equal(await history.locator('.crm-history-timeline > li').count(), 12);
  await history.getByRole('button', { name: 'All', exact: true }).click();
  await active.getByText('Edit customer details', { exact: true }).click();
  const edit = active.locator('.crm-history-edit');
  await edit
    .getByLabel('Name', { exact: true })
    .fill('Unsubmitted homeowner name');
  await active
    .getByRole('navigation', { name: 'Pagination' })
    .getByRole('link', { name: 'Next', exact: true })
    .click();
  await page.waitForURL(url + '?page=2');
  await history.getByText('Conversation 26', { exact: true }).waitFor();
  assert.equal(await history.locator('.crm-history-timeline > li').count(), 6);
  assert.equal(
    await history.getByText('Conversation 1', { exact: true }).count(),
    0,
  );
  assert.match(
    await active.getByRole('navigation', { name: 'Pagination' }).innerText(),
    /31 records · Page 2/,
  );
  await page.goBack();
  await page.waitForURL(url);
  assert.equal(
    await edit.getByLabel('Name', { exact: true }).inputValue(),
    'Unsubmitted homeowner name',
  );
  assert.equal(await edit.evaluate((node) => node.open), true);
  await edit
    .getByRole('button', { name: 'Save customer details', exact: true })
    .click();
  await edit
    .getByText('Saved on this phone. Sync will start when connected.', {
      exact: true,
    })
    .waitFor();
  assert.deepEqual(await page.evaluate(() => window.leadCommands[0]), {
    kind: 'leads',
    record: leadId,
    version: 7,
    patch: { name: 'Unsubmitted homeowner name' },
  });
  // Pending local work must not pretend that the authoritative lead changed.
  await active
    .getByRole('heading', { name: 'Fixture homeowner', exact: true })
    .waitFor();
  // Classification is saved as one exact-version request. The authoritative
  // service label and lead version remain unchanged until server confirmation.
  const category = edit.locator('.crm-lead-category-editor');
  await category.getByLabel('Service category').selectOption('interior');
  await category
    .getByRole('button', { name: 'Save category', exact: true })
    .click();
  await category
    .getByRole('status')
    .getByText(
      'Service change saved on phone. Pending sync and server confirmation.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await category
      .getByRole('button', { name: 'Save category', exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(
    await category.getByLabel('Service category').isDisabled(),
    true,
  );
  const categoryRequest = await page.evaluate(() => window.leadCommands[1]);
  assert.equal(categoryRequest.kind, 'cmd_lead_category');
  assert.equal(categoryRequest.record, leadId);
  assert.equal(categoryRequest.version, 0);
  assert.deepEqual(JSON.parse(categoryRequest.patch.payload), {
    leadId,
    version: 7,
    category: 'interior',
  });
  assert.match(
    await active.locator('.crm-history-contact-summary').innerText(),
    /Construction/,
  );
  assert.equal(await page.evaluate(() => window.leadCommands.length), 2);
  // A background delivery hold updates just the queue status even when the
  // authorized module version is unchanged. Other open inputs stay mounted.
  await page.evaluate(() => {
    window.leadCategoryState = 'review';
    window.dispatchEvent(
      new CustomEvent('business-workspace-resume', {
        detail: { version: 'a'.repeat(64) },
      }),
    );
  });
  await category
    .getByRole('status')
    .getByText(
      'Service change needs review. Check the saved lead before submitting again.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await edit.getByLabel('Name', { exact: true }).inputValue(),
    'Unsubmitted homeowner name',
  );
  const update = active.locator('.crm-update-form');
  // The implicit label contains every option's text. Check the control's
  // accessible name instead of matching that complete label text exactly.
  await update
    .getByRole('combobox', { name: 'Outcome', exact: true })
    .selectOption('Spoke with customer');
  await update
    .getByLabel('What did the customer say?', { exact: true })
    .fill('Synthetic request to review the foundation plan');
  await update
    .getByRole('button', { name: 'Save update', exact: true })
    .click();
  await update
    .getByRole('status')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  const contact = await page.evaluate(() => window.leadCommands[2]);
  assert.equal(contact.kind, 'cmd_log_contact');
  assert.deepEqual(JSON.parse(contact.patch.payload), {
    leadId,
    activityType: 'phone_call',
    outcome: 'Spoke with customer',
    note: 'Synthetic request to review the foundation plan',
    nextFollowUpAt: null,
  });
  assert.equal(await history.locator('.crm-history-timeline > li').count(), 25);
  await active
    .getByRole('button', { name: '+ Schedule Activity', exact: true })
    .click();
  const schedule = active.locator('.crm-activity-form');
  const tomorrow = await page.evaluate(() => {
    const date = new Date(Date.now() + 86400000);
    const pad = (value) => String(value).padStart(2, '0');
    return (
      date.getFullYear() +
      '-' +
      pad(date.getMonth() + 1) +
      '-' +
      pad(date.getDate()) +
      'T' +
      pad(date.getHours()) +
      ':' +
      pad(date.getMinutes())
    );
  });
  await schedule.getByLabel('Date & time', { exact: true }).fill(tomorrow);
  await schedule
    .getByLabel('Notes / purpose (optional)', { exact: true })
    .fill('Synthetic scope review');
  await schedule
    .getByRole('button', { name: 'Save Activity', exact: true })
    .click();
  await schedule
    .getByRole('alert')
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  const appointment = await page.evaluate(() => window.leadCommands[3]);
  assert.equal(appointment.kind, 'cmd_appointment');
  assert.equal(JSON.parse(appointment.patch.payload).leadId, leadId);
  assert.equal(
    JSON.parse(appointment.patch.payload).notes,
    'Synthetic scope review',
  );
  assert.equal(await page.evaluate(() => window.leadCommands.length), 4);
  assert.deepEqual(await page.evaluate(() => window.leadNativeWrites), []);
  assert.deepEqual(mutations, []);

  const before = await page.evaluate(() => {
    for (const entry of Object.values(window.leadFixtureEntries)) {
      entry.version = 'b'.repeat(64);
      for (const key of [
        'manage',
        'followUp',
        'visit',
        'note',
        'quote',
        'win',
        'convert',
        'assign',
      ])
        entry.props.permissions[key] = false;
    }
    const result = {
      history: window.history.length,
      replies: window.leadModuleReplies,
    };
    window.dispatchEvent(
      new CustomEvent('business-workspace-resume', {
        detail: { version: 'b'.repeat(64) },
      }),
    );
    return result;
  });
  await page.waitForFunction(
    (count) => window.leadModuleReplies === count + 1,
    before.replies,
  );
  assert.equal(await active.getAttribute('data-phone-lead'), null);
  assert.equal(
    await page
      .locator('.crm-history-edit,.crm-update-form,.crm-activity-scheduler')
      .count(),
    0,
  );
  assert.equal(
    await active
      .getByRole('combobox', { name: 'Assigned salesperson' })
      .count(),
    0,
  );
  assert.equal(
    await active
      .getByRole('link', { name: '+ Prepare quotation', exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.evaluate(() => window.history.length),
    before.history,
  );
  await active
    .getByRole('navigation', { name: 'Pagination' })
    .getByRole('link', { name: 'Next', exact: true })
    .click();
  await page.waitForURL(url + '?page=2');
  await history.getByText('Conversation 26', { exact: true }).waitFor();
  assert.equal(await history.locator('.crm-history-timeline > li').count(), 6);
  assert.equal(await active.getAttribute('data-phone-lead'), null);
  assert.equal(
    documents,
    1,
    'lead detail pagination must stay within one document',
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(mutations, []);
  await page.evaluate(() =>
    window.dispatchEvent(new Event('business-access-revoked')),
  );
  await page
    .getByRole('button', { name: 'Refresh access', exact: true })
    .waitFor();
  assert.doesNotMatch(
    await page.locator('#workspace').innerText(),
    /Fixture homeowner|Conversation 26/,
  );
  assert.equal(await page.evaluate(() => window.leadCommands.length), 4);
  console.log(
    offline ? 'offline' : 'online',
    'shared lead detail, history pagination, local edits/activity, permission refresh and revocation with one document',
  );
  await page.close();
}
