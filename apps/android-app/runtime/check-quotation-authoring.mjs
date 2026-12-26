import assert from 'node:assert/strict';
import {
  authoringConstructionId,
  authoringInteriorId,
  legacyAuthoringId,
  stalePackageId,
  interiorPackageId,
} from './quotation-studio-fixture.mjs';

/** Actual shared UI and fixed bridge projections. Exact server receipts and
 * current native grant/reference enforcement are independently tested there. */
export async function checkQuotationAuthoring({
  open,
  navigate,
  entries,
  url,
  store,
  sections,
  commands,
}) {
  const before = structuredClone([...sections.drafts.entries()]);
  const beforeSubmissions = sections.submissions.length;
  const beforeCommands = commands.length;
  let page = await open(url(authoringConstructionId) + '?mode=custom');
  const active = () => page.locator('main.qs-main:visible');
  const custom = () => active().locator('.qs-custom-price-workspace');
  const area = () =>
    custom().getByLabel('Built-up construction area (SFT)', { exact: true });
  const interior = () =>
    active().getByRole('region', { name: 'Interior BOQ editor', exact: true });
  const draft = (id, section) => sections.drafts.get(sections.key(id, section));
  const wait = async (predicate) => {
    for (let attempt = 0; attempt < 100 && !predicate(); attempt++)
      await page.waitForTimeout(50);
    assert.ok(predicate(), 'Expected native authoring acknowledgement');
  };
  const selectCustom = async () =>
    active()
      .getByRole('combobox', {
        name: 'Select construction quotation package',
        exact: true,
      })
      .selectOption('custom');

  // Existing saved SFT package precedence remains unchanged. Choosing Custom
  // Quote is an explicit UI action, then each raw form persists independently.
  await selectCustom();
  await area().fill('4321');
  const brand = await custom()
    .getByRole('combobox', { name: 'Select Cement brand', exact: true })
    .inputValue();
  assert.ok(brand);
  await wait(
    () =>
      draft(authoringConstructionId, 'custom-pricing')?.values?.form.area ===
      '4321',
  );
  await navigate(page, url(authoringInteriorId));
  await interior()
    .getByRole('combobox', { name: 'Company package', exact: true })
    .selectOption('custom');
  await interior().getByLabel('Length (feet) *', { exact: true }).fill('8.25');
  await interior()
    .getByLabel('Breadth / height (feet) *', { exact: true })
    .fill('7.50');
  await interior()
    .getByLabel('Selling rate (₹ / sq ft) *', { exact: true })
    .fill('900');
  // The shared preview uses the same rounded quantity as the saved line:
  // 61.88 square feet, then its rate, rather than the raw 61.875 product.
  await interior()
    .getByText(/55,692\.00/)
    .waitFor();
  assert.match(
    await interior().locator('.qs-totals-bar').textContent(),
    /61\.88/,
  );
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
  await wait(
    () =>
      draft(authoringInteriorId, 'interior')?.values?.form.entry.remarks ===
      'Unfinished wardrobe details',
  );
  assert.equal(sections.submissions.length, beforeSubmissions);
  const customRaw = structuredClone(
    draft(authoringConstructionId, 'custom-pricing').values,
  );
  const interiorRaw = structuredClone(
    draft(authoringInteriorId, 'interior').values,
  );
  await page.close();

  // Fresh document restoration comes before explicit Save, with no mutation
  // payload supplied by the browser and no calculated rate/total in the queue.
  page = await open(url(authoringConstructionId) + '?mode=custom');
  await selectCustom();
  await custom()
    .getByText('Restored unfinished changes from this phone.', { exact: true })
    .waitFor();
  assert.equal(await area().inputValue(), '4321');
  assert.equal(
    await custom()
      .getByRole('combobox', { name: 'Select Cement brand', exact: true })
      .inputValue(),
    brand,
  );
  await custom()
    .getByRole('button', { name: 'Save quotation →', exact: true })
    .click();
  await custom()
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  const customRow = sections.submissions[beforeSubmissions];
  assert.equal(customRow.kind, 'custom-brand');
  assert.deepEqual(customRow.input, {
    id: authoringConstructionId,
    version: 7,
    ids: [brand],
    areaSqft: '4321',
  });
  assert.deepEqual(
    draft(authoringConstructionId, 'custom-pricing').values,
    customRaw,
  );
  assert.equal(await area().inputValue(), '4321');
  assert.equal(await area().isDisabled(), true);
  assert.equal(await custom().locator('.qs-custom-verified').count(), 0);
  assert.ok(
    (
      await custom()
        .getByRole('link', { name: '◉ View PDF', exact: true })
        .getAttribute('href')
    ).includes('version=7'),
  );
  assert.equal(
    await custom()
      .getByRole('button', {
        name: 'Start from current quotation',
        exact: true,
      })
      .count(),
    0,
  );

  await navigate(page, url(authoringInteriorId));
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
  await interior()
    .getByRole('button', { name: '＋ Add item to quotation', exact: true })
    .click();
  await interior()
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  const lineRow = sections.submissions[beforeSubmissions + 1];
  assert.equal(lineRow.kind, 'interior-line');
  assert.deepEqual(lineRow.input, {
    id: authoringInteriorId,
    version: 7,
    ...interiorRaw.form.entry,
  });
  assert.deepEqual(draft(authoringInteriorId, 'interior').values, interiorRaw);
  assert.equal(
    await interior()
      .getByLabel('Length (feet) *', { exact: true })
      .inputValue(),
    '8',
  );
  assert.equal(
    await interior()
      .getByLabel('Item specification / additional notes', { exact: true })
      .inputValue(),
    'Unfinished wardrobe details',
  );
  assert.equal(
    await interior()
      .getByRole('button', { name: '＋ Add item to quotation', exact: true })
      .isDisabled(),
    true,
  );
  assert.equal(
    await interior()
      .getByRole('button', {
        name: 'Start from current quotation',
        exact: true,
      })
      .count(),
    0,
  );
  assert.equal(sections.submissions.length, beforeSubmissions + 2);
  assert.equal(commands.length, beforeCommands);
  await page.close();

  // Simulate acknowledged native delivery and a fresh authorized server
  // snapshot. No browser request transmits these operations in this fixture.
  sections.confirm(customRow.key, { id: authoringConstructionId, version: 8 });
  sections.confirm(lineRow.key, { id: authoringInteriorId, version: 8 });
  const currentCustom = entries[url(authoringConstructionId)];
  currentCustom.version = 'c'.repeat(64);
  currentCustom.props.revisionVersion = 8;
  currentCustom.props.conditions.version = 8;
  currentCustom.props.existingSft = null;
  currentCustom.props.rates[0].ratePerSqft = '125';
  currentCustom.props.rates[0].unitPrice = '125';
  currentCustom.props.existingCustomQuote = {
    areaSqft: '4321',
    ratePerSqft: '125',
    total: '540125',
    selections: [
      {
        id: brand,
        category: 'Cement',
        name: 'Fixture cement',
        specification: 'Synthetic grade',
        unitPrice: '125',
        priceUnit: 'sqft',
        consumptionPerSqft: '1',
        ratePerSqft: '125',
      },
    ],
  };
  currentCustom.props.total = '540125';
  const currentInterior = entries[url(authoringInteriorId)];
  currentInterior.version = 'd'.repeat(64);
  currentInterior.props.revisionVersion = 8;
  currentInterior.props.conditions.version = 8;
  currentInterior.props.lines.push({
    id: 'a0000000-0000-4000-8000-000000000099',
    name: 'Living Room — TV Unit',
    description: 'Unfinished wardrobe details',
    quantity: '56.00',
    unit: 'sq ft',
    rate: '900',
    amount: '50400',
    optional: false,
  });
  currentInterior.props.total = '110400';

  page = await open(url(authoringConstructionId) + '?mode=custom');
  await selectCustom();
  await custom()
    .getByRole('button', { name: 'Start from current quotation', exact: true })
    .waitFor();
  assert.equal(await area().inputValue(), '4321');
  assert.equal(await area().isDisabled(), true);
  await custom()
    .getByRole('button', { name: 'Start from current quotation', exact: true })
    .click();
  await custom()
    .getByText('Started a new unfinished section from the current quotation.', {
      exact: true,
    })
    .waitFor();
  assert.equal(await area().isDisabled(), false);
  assert.deepEqual(
    draft(authoringConstructionId, 'custom-pricing').archives[0].values,
    customRaw,
  );
  await area().fill('4500');
  await custom()
    .getByRole('button', { name: 'Save quotation →', exact: true })
    .click();
  await custom()
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  assert.equal(sections.submissions[beforeSubmissions + 2].input.version, 8);
  assert.equal(
    sections.submissions[beforeSubmissions + 2].input.areaSqft,
    '4500',
  );
  assert.equal(await custom().locator('.qs-custom-verified').count(), 0);

  await navigate(
    page,
    url(authoringInteriorId) + '?package=' + interiorPackageId,
  );
  await interior()
    .getByRole('button', { name: 'Start from current quotation', exact: true })
    .waitFor();
  // Before the explicit restart the old complete raw form is retained.
  assert.equal(
    await interior()
      .getByLabel('Length (feet) *', { exact: true })
      .inputValue(),
    '8',
  );
  await interior()
    .getByRole('button', { name: 'Start from current quotation', exact: true })
    .click();
  await interior()
    .getByText('Started a new unfinished section from the current quotation.', {
      exact: true,
    })
    .waitFor();
  assert.deepEqual(
    draft(authoringInteriorId, 'interior').archives[0].values,
    interiorRaw,
  );
  assert.equal(
    await interior()
      .getByRole('combobox', { name: 'Company package', exact: true })
      .inputValue(),
    interiorPackageId,
  );
  assert.equal(
    draft(authoringInteriorId, 'interior').values.form.entry.length,
    '',
  );
  const quantity = () =>
    interior().getByLabel('Quantity (unit)', { exact: true });
  await quantity().fill('2');
  await interior()
    .getByRole('button', { name: '+ Add company package', exact: true })
    .click();
  await interior()
    .getByText('Saved on phone. Pending sync and server approval.', {
      exact: true,
    })
    .waitFor();
  const packageRow = sections.submissions[beforeSubmissions + 3];
  assert.equal(packageRow.kind, 'interior-package');
  assert.deepEqual(packageRow.input, {
    id: authoringInteriorId,
    version: 8,
    packageId: interiorPackageId,
    quantity: '2',
  });
  assert.equal(await quantity().inputValue(), '2');
  assert.equal(await quantity().isDisabled(), true);
  assert.equal(
    draft(authoringInteriorId, 'interior').values.form.packageId,
    interiorPackageId,
  );
  assert.equal(sections.submissions.length, beforeSubmissions + 4);
  const immutable = structuredClone(
    store.rows.filter((row) =>
      [authoringConstructionId, authoringInteriorId].includes(row.input.id),
    ),
  );
  await page.waitForTimeout(300);
  assert.deepEqual(
    store.rows.filter((row) =>
      [authoringConstructionId, authoringInteriorId].includes(row.input.id),
    ),
    immutable,
  );
  await page.close();

  // A legacy saved module can keep raw inputs but cannot acquire new action
  // authority from absent metadata. Stale package references fail explicitly.
  page = await open(url(legacyAuthoringId) + '?mode=custom');
  await selectCustom();
  await area().fill('900');
  await wait(
    () =>
      draft(legacyAuthoringId, 'custom-pricing')?.values?.form.area === '900',
  );
  assert.equal(await area().isDisabled(), false);
  assert.equal(
    await custom()
      .getByRole('button', { name: 'Save quotation →', exact: true })
      .isDisabled(),
    true,
  );
  await custom()
    .getByText(
      'Saving this custom quote is unavailable with the current quotation access. Your unfinished inputs can stay on this phone.',
      { exact: true },
    )
    .waitFor();
  await navigate(page, url(stalePackageId));
  await interior()
    .getByRole('combobox', { name: 'Company package', exact: true })
    .selectOption(interiorPackageId);
  await quantity().fill('3');
  await wait(
    () =>
      draft(stalePackageId, 'interior')?.values?.form.packageQuantity === '3',
  );
  const retained = structuredClone(draft(stalePackageId, 'interior').values);
  entries[url(stalePackageId)].props.industryPackages = [];
  await interior()
    .getByRole('button', { name: '+ Add company package', exact: true })
    .click();
  await interior()
    .getByText(
      'A selected saved reference is unavailable. Your inputs remain saved for review.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await quantity().inputValue(), '3');
  assert.equal(await quantity().isDisabled(), true);
  assert.deepEqual(draft(stalePackageId, 'interior').values, retained);
  assert.equal(draft(stalePackageId, 'interior').status, 'draft');
  assert.equal(sections.submissions.length, beforeSubmissions + 4);
  for (const [key, value] of before)
    assert.deepEqual(sections.drafts.get(key), value);
  assert.equal(commands.length, beforeCommands);
  await page.close();
}
