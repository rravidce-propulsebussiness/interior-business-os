import assert from 'node:assert/strict';
import {
  savedConstructionId,
  savedInteriorId,
} from './quotation-studio-fixture.mjs';

export async function checkQuotationDrafts({
  page,
  open,
  navigate,
  entries,
  url,
  store,
  sections,
  commands,
}) {
  const active = () => page.locator('main.qs-main:visible');
  const terms = () =>
    active().getByRole('region', {
      name: 'Quotation terms and inclusions',
      exact: true,
    });
  const inclusions = () =>
    terms().getByRole('textbox', { name: /^Inclusions/ });
  const amount = () =>
    active().getByRole('spinbutton', {
      name: 'Payment amount for Fixture agreement building Fixture advance',
      exact: true,
    });
  const draft = (id, section) => sections.drafts.get(sections.key(id, section));
  const wait = async (predicate) => {
    for (let attempt = 0; attempt < 100 && !predicate(); attempt++)
      await page.waitForTimeout(50);
    assert.ok(predicate(), 'Expected native draft acknowledgement');
  };
  const tab = async (name) =>
    active().getByRole('button', { name, exact: true }).click();

  await tab('Terms & Inclusions');
  await terms()
    .getByLabel(/Quotation validity/)
    .fill('2027-02-01');
  await inclusions().fill('Unsubmitted construction inclusions');
  await wait(
    () =>
      draft(savedConstructionId, 'terms')?.values?.form.inclusions ===
      'Unsubmitted construction inclusions',
  );
  const constructionReads = sections.reads.filter(
    (x) => x.id === savedConstructionId && x.section === 'terms',
  ).length;
  await navigate(page, url(savedInteriorId) + '?step=files');
  await terms()
    .getByLabel(/Quotation validity/)
    .fill('2027-02-02');
  await inclusions().fill('Durable interior inclusions');
  await page.goBack();
  await page.waitForURL(url(savedConstructionId));
  assert.equal(
    await terms()
      .getByLabel(/Quotation validity/)
      .inputValue(),
    '2027-02-01',
  );
  assert.equal(
    await inclusions().inputValue(),
    'Unsubmitted construction inclusions',
  );
  assert.equal(
    sections.reads.filter(
      (x) => x.id === savedConstructionId && x.section === 'terms',
    ).length,
    constructionReads,
  );
  await navigate(page, url(savedInteriorId) + '?step=files');
  await tab('Payments & Work');
  await active()
    .getByRole('heading', {
      name: 'Interior workflow · Payments & Work',
      exact: true,
    })
    .waitFor();
  await amount().fill('60000');
  await active()
    .getByLabel('Project start date', { exact: true })
    .fill('2027-03-01');
  await active()
    .getByRole('checkbox', { name: 'Skip Sundays', exact: true })
    .uncheck();
  await wait(
    () =>
      draft(savedInteriorId, 'payments')?.values?.form.startDate ===
        '2027-03-01' &&
      draft(savedInteriorId, 'payments')?.values?.form.skipSundays === false,
  );
  assert.equal(
    draft(savedInteriorId, 'terms').values.form.inclusions,
    'Durable interior inclusions',
  );
  assert.equal(draft(savedInteriorId, 'terms').status, 'draft');
  assert.equal(draft(savedInteriorId, 'payments').status, 'draft');
  assert.deepEqual(sections.submissions, []);
  assert.deepEqual(commands, []);
  const paymentCopy = structuredClone(draft(savedInteriorId, 'payments'));

  // A new document has no retained React state; both independent sections come
  // exclusively from their generation-bound bridge reads.
  await page.close();
  page = await open(url(savedInteriorId) + '?step=files');
  await terms()
    .getByText('Restored unfinished changes from this phone.', { exact: true })
    .waitFor();
  assert.equal(await inclusions().inputValue(), 'Durable interior inclusions');
  assert.equal(
    await terms()
      .getByLabel(/Quotation validity/)
      .inputValue(),
    '2027-02-02',
  );
  await terms().locator('[data-studio-save="files"]').click();
  await terms()
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(sections.submissions.length, 1);
  assert.equal(sections.submissions[0].kind, 'conditions');
  assert.equal(sections.submissions[0].input.id, savedInteriorId);
  assert.equal(sections.submissions[0].input.version, 7);
  assert.equal(
    sections.submissions[0].input.conditions.validUntil,
    '2027-02-02',
  );
  assert.deepEqual(draft(savedInteriorId, 'payments'), paymentCopy);
  assert.equal(await inclusions().isDisabled(), true);
  assert.equal(
    await terms()
      .getByRole('button', {
        name: 'Start from current quotation',
        exact: true,
      })
      .count(),
    0,
  );
  await tab('Payments & Work');
  await amount().waitFor();
  await active()
    .getByText('Restored unfinished changes from this phone.', { exact: true })
    .waitFor();
  assert.equal(await amount().inputValue(), '60000');
  assert.equal(
    await active()
      .getByLabel('Project start date', { exact: true })
      .inputValue(),
    '2027-03-01',
  );
  assert.equal(
    await active()
      .getByRole('checkbox', { name: 'Skip Sundays', exact: true })
      .isChecked(),
    false,
  );
  await active()
    .getByRole('button', { name: 'Save payment schedule', exact: true })
    .click();
  await active()
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(sections.submissions.length, 2);
  assert.notEqual(sections.submissions[0].key, sections.submissions[1].key);
  assert.equal(sections.submissions[1].input.version, 7);
  assert.equal(sections.submissions[1].input.conditions.kind, 'payments');
  assert.equal(
    sections.submissions[1].input.conditions.program.paymentOverrides[
      'preconstruction|0|fixture-advance'
    ],
    60000,
  );

  // Custom and interior inputs survive unavailable authoritative adapters.
  await navigate(page, url(savedConstructionId) + '?mode=custom');
  await active()
    .getByRole('combobox', {
      name: 'Select construction quotation package',
      exact: true,
    })
    .selectOption('custom');
  const customArea = () =>
    active().getByLabel('Built-up construction area (SFT)', { exact: true });
  await customArea().fill('4321');
  const brand = () =>
    active().getByRole('combobox', {
      name: 'Select Cement brand',
      exact: true,
    });
  const chosenBrand = await brand().inputValue();
  assert.ok(chosenBrand);
  await active()
    .getByRole('button', { name: 'Save quotation →', exact: true })
    .click();
  await active()
    .getByText('Open the online studio for custom brand pricing.', {
      exact: true,
    })
    .waitFor();
  assert.equal(
    draft(savedConstructionId, 'custom-pricing').values.form.area,
    '4321',
  );
  assert.equal(draft(savedConstructionId, 'custom-pricing').status, 'draft');
  await navigate(page, url(savedInteriorId));
  const interior = () =>
    active().getByRole('region', { name: 'Interior BOQ editor', exact: true });
  await interior()
    .getByRole('combobox', { name: 'Company package', exact: true })
    .selectOption('custom');
  await interior().getByLabel('Length (feet) *', { exact: true }).fill('8');
  await interior()
    .getByLabel('Breadth / height (feet) *', { exact: true })
    .fill('7');
  await interior()
    .getByLabel('Selling rate (₹ / sq ft) *', { exact: true })
    .fill('900');
  await interior()
    .getByLabel('Item specification / additional notes', { exact: true })
    .fill('Unfinished wardrobe details');
  await interior()
    .getByRole('button', { name: '＋ Add item to quotation', exact: true })
    .click();
  await interior()
    .getByText('Open the connected workspace for this action.', { exact: true })
    .waitFor();
  assert.equal(
    draft(savedInteriorId, 'interior').values.form.entry.remarks,
    'Unfinished wardrobe details',
  );
  assert.equal(draft(savedInteriorId, 'interior').status, 'draft');
  assert.equal(sections.submissions.length, 2);
  await page.close();
  page = await open(url(savedConstructionId) + '?mode=custom');
  await active()
    .getByRole('combobox', {
      name: 'Select construction quotation package',
      exact: true,
    })
    .selectOption('custom');
  await active()
    .getByText('Restored unfinished changes from this phone.', { exact: true })
    .waitFor();
  assert.equal(await customArea().inputValue(), '4321');
  assert.equal(await brand().inputValue(), chosenBrand);
  await navigate(page, url(savedInteriorId));
  await interior()
    .getByText('Restored unfinished changes from this phone.', { exact: true })
    .waitFor();
  assert.equal(
    await interior()
      .getByLabel('Length (feet) *', { exact: true })
      .inputValue(),
    '8',
  );
  assert.equal(
    await interior()
      .getByLabel('Breadth / height (feet) *', { exact: true })
      .inputValue(),
    '7',
  );
  assert.equal(
    await interior()
      .getByLabel('Selling rate (₹ / sq ft) *', { exact: true })
      .inputValue(),
    '900',
  );
  assert.equal(
    await interior()
      .getByLabel('Item specification / additional notes', { exact: true })
      .inputValue(),
    'Unfinished wardrobe details',
  );

  // Another native editor wins the CAS. Activity hide/show must retain this
  // mounted form's blocked token and text, never silently reopen the other copy.
  await navigate(page, url(savedConstructionId) + '?step=files');
  await terms()
    .getByText('Restored unfinished changes from this phone.', { exact: true })
    .waitFor();
  const changed = draft(savedConstructionId, 'terms');
  changed.values.form.inclusions = 'Other reviewed copy';
  changed.values.conditions.inclusions = 'Other reviewed copy';
  changed.epoch++;
  await inclusions().fill('Unacknowledged local wording');
  await terms()
    .getByText('Saved section changed. Reopen to review both copies.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await inclusions().isDisabled(), true);
  assert.equal(changed.values.form.inclusions, 'Other reviewed copy');
  const staleReads = sections.reads.filter(
    (x) => x.id === savedConstructionId && x.section === 'terms',
  ).length;
  const staleWrites = sections.writes.length;
  await navigate(page, url(savedInteriorId) + '?step=files');
  await page.goBack();
  await page.waitForURL(url(savedConstructionId) + '?step=files');
  await terms()
    .getByText('Saved section changed. Reopen to review both copies.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await inclusions().inputValue(), 'Unacknowledged local wording');
  assert.equal(await inclusions().isDisabled(), true);
  assert.equal(
    sections.reads.filter(
      (x) => x.id === savedConstructionId && x.section === 'terms',
    ).length,
    staleReads,
  );
  assert.equal(sections.writes.length, staleWrites);
  assert.equal(changed.values.form.inclusions, 'Other reviewed copy');

  // Fresh current metadata can expose an old draft for review, but cannot rebase
  // it. Only a confirmed done slot gets an explicit start-current affordance.
  changed.version = 7;
  const heldPayments = draft(savedInteriorId, 'payments');
  heldPayments.status = 'review';
  store.rows.find((row) => row.key === sections.submissions[1].key).state =
    'review';
  heldPayments.message =
    'Payment delivery needs review. These inputs remain saved.';
  const confirmedTerms = draft(savedInteriorId, 'terms');
  confirmedTerms.status = 'done';
  store.rows.find((row) => row.key === sections.submissions[0].key).state =
    'done';
  store.version++;
  const current = entries[url(savedInteriorId)];
  current.version = 'b'.repeat(64);
  current.props.revisionVersion = 8;
  current.props.conditions.version = 8;
  current.props.conditions.terms = 'Inclusions:\nCurrent approved inclusions';
  current.props.conditions.valid_until = '2027-04-01';
  const heldCopy = structuredClone(heldPayments);
  await page.close();
  page = await open(url(savedConstructionId) + '?step=files');
  await terms()
    .getByText(
      'This saved section uses an earlier quotation version. Review it before continuing.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await inclusions().inputValue(), 'Other reviewed copy');
  assert.equal(await inclusions().isDisabled(), true);
  assert.equal(
    await terms()
      .getByRole('button', {
        name: 'Start from current quotation',
        exact: true,
      })
      .count(),
    0,
  );
  await navigate(page, url(savedInteriorId) + '?step=payments');
  await active()
    .getByText('Payment delivery needs review. These inputs remain saved.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await amount().inputValue(), '60000');
  assert.equal(await amount().isDisabled(), true);
  assert.equal(
    await active()
      .getByRole('button', { name: 'Save payment schedule', exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(
    await active()
      .getByRole('button', {
        name: 'Start from current quotation',
        exact: true,
      })
      .count(),
    0,
  );
  await tab('Terms & Inclusions');
  await terms()
    .getByRole('button', { name: 'Start from current quotation', exact: true })
    .waitFor();
  assert.equal(await inclusions().inputValue(), 'Durable interior inclusions');
  await terms()
    .getByRole('button', { name: 'Start from current quotation', exact: true })
    .click();
  await terms()
    .getByText('Started a new unfinished section from the current quotation.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await inclusions().inputValue(), 'Current approved inclusions');
  assert.equal(
    await terms()
      .getByLabel(/Quotation validity/)
      .inputValue(),
    '2027-04-01',
  );
  assert.equal(await inclusions().isDisabled(), false);
  assert.equal(sections.restarts.length, 1);
  assert.equal(
    confirmedTerms.archives[0].values.form.inclusions,
    'Durable interior inclusions',
  );
  assert.deepEqual(heldPayments, heldCopy);
  assert.equal(sections.submissions.length, 2);
  await terms().getByText('Earlier saved copies', { exact: true }).click();
  await terms()
    .getByRole('button', { name: 'Review earlier copies', exact: true })
    .click();
  const archive = terms().getByRole('article', {
    name: 'Saved section version 7',
    exact: true,
  });
  await archive
    .getByText('Durable interior inclusions', { exact: true })
    .waitFor();
  assert.equal(
    await archive.locator('input,textarea,select,button').count(),
    0,
  );
  await inclusions().fill('Updated approved terms');
  await terms().locator('[data-studio-save="files"]').click();
  await terms()
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(sections.submissions.length, 3);
  assert.equal(sections.submissions[2].input.version, 8);
  assert.equal(
    sections.submissions[2].input.conditions.inclusions,
    'Updated approved terms',
  );
  assert.deepEqual(heldPayments, heldCopy);
  assert.deepEqual(commands, []);
  assert.equal(store.rows.filter((row) => row.kind === 'conditions').length, 3);
  return page;
}
