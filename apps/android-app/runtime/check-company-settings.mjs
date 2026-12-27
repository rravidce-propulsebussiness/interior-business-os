import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

/** Exercises the actual bundled Settings controls. Native transactional storage
 * and server receipts have separate JVM/SQL tests; this transport is synthetic. */
export async function checkCompanySettings({ context, offline, dir, shell }) {
  const fixture = await build({
    stdin: {
      contents:
        "export * from '../../business-app/src/app/dashboard/settings/company-settings.test-fixtures.ts'; export { validateCompanySettingsSubmission } from '../../business-app/src/app/dashboard/settings/company-settings-schema.ts';",
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const {
    settingsContext,
    settingsOrg: organizationId,
    validateCompanySettingsSubmission,
  } = await import(
    'data:text/javascript;base64,' +
      Buffer.from(fixture.outputFiles[0].contents).toString('base64')
  );
  const data = settingsContext(),
    owner = '11111111-1111-4111-8111-111111111111:' + organizationId;
  const generation = 'fixture-company-settings',
    address = 'https://local.test/dashboard/settings?tab=branding';
  const digest = (value) =>
    createHash('sha256')
      .update(
        typeof value === 'string' || Buffer.isBuffer(value)
          ? value
          : JSON.stringify(value),
      )
      .digest('hex');
  let version = 1,
    lose = null,
    full = false,
    documents = 0,
    submissions = 0,
    lookups = 0;
  let heldTerms = null,
    releaseSave;
  const slots = new Map(),
    histories = new Map(),
    cancellations = new Map(),
    originals = new Map();
  const store = { version: 0, rows: [] },
    traffic = [],
    errors = [],
    networkWrites = [];
  const source = (key) => data.sources.find((row) => row.target.key === key);
  function options() {
    return {
      module: 'settings',
      version: String(version).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      shell: { ...shell, currentHref: '/dashboard/settings' },
      props: {
        organizationId,
        companySettingsAccess: {
          schemaVersion: 1,
          complete: true,
          submit: data.sources.some((row) => row.submit),
          readSections: data.read_sections,
        },
        companySettingsSources: [],
        companySettingsSourceIndex: data.sources.map(
          ({ target, submit, blockers, values }) => ({
            target,
            submit,
            blockers,
            valuesHash: digest(values),
          }),
        ),
        companySettingsTemplates: data.templates,
        companySettingsReason: null,
        sections: [
          {
            id: 'business',
            title: 'Business & Company',
            description: 'Company',
            cards: ['company', 'branding', 'invoice', 'payments'].map(
              (tab) => ({
                id: tab,
                title: tab,
                description: tab,
                icon: 'company',
                tone: 'orange',
                href: '/dashboard/settings?tab=' + tab,
              }),
            ),
          },
        ],
      },
    };
  }
  const token = (key) =>
    digest([key, source(key) ?? null, slots.get(key) ?? null]);
  function view(key) {
    const current = source(key),
      slot = slots.get(key),
      target = slot?.target ?? current?.target;
    assert.ok(target, 'A removed Settings source needs its retained original');
    const status = slot?.status ?? 'draft',
      same = isDeepStrictEqual(target, current?.target);
    const canSave = Boolean(current?.submit && same && status === 'draft');
    let canSubmit = false;
    if (
      canSave &&
      slot?.values &&
      Object.values(slot.files).every(
        (file) => file.complete && file.preparedHash,
      )
    ) {
      try {
        validateCompanySettingsSubmission(target.section, slot.values);
        canSubmit = true;
      } catch {}
    }
    return {
      supported: true,
      organizationId,
      key,
      token: token(key),
      target: structuredClone(target),
      currentTarget: structuredClone(current?.target ?? null),
      currentValues: structuredClone(current?.values ?? null),
      currentValuesHash: current ? digest(current.values) : null,
      values: structuredClone(slot?.values ?? null),
      attachments: structuredClone(slot?.files ?? {}),
      status,
      conflict: !current?.submit || !same,
      message: '',
      canSave,
      canSubmit,
      canStartCurrent: Boolean(current?.submit && status === 'done' && !same),
      canStartFresh: Boolean(
        current?.submit && slot && status === 'draft' && !same,
      ),
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
    };
  }
  function archive(key, status, request) {
    const slot = slots.get(key),
      id = digest([key, slot, status, request]);
    histories.set(key, [
      ...(histories.get(key) ?? []),
      {
        id,
        status,
        target: structuredClone(slot.target),
        values: structuredClone(slot.values),
        attachments: structuredClone(slot.files),
      },
    ]);
    return id;
  }
  const response = (request) => ({
    id: request.id,
    ok: true,
    generation,
    rows: structuredClone(store.rows),
    version: store.version,
    companySettingsDrafts: 1,
    companySettingsAttachments: 1,
    companySettingsCancellations: 1,
    companySettingsSavedAvailable: slots.size > 0,
    companySettingsCancellationAvailable: cancellations.size > 0,
  });
  function cancellation(key) {
    const accepted = cancellations.get(key);
    if (accepted) return structuredClone(accepted);
    const row = store.rows.find((item) => item.key === key);
    assert.ok(row);
    const slot = slots.get(row.input.target.key);
    assert.ok(slot);
    return {
      supported: true,
      organizationId,
      sourceKey: slot.target.key,
      key,
      target: structuredClone(slot.target),
      values: structuredClone(slot.values),
      attachments: structuredClone(slot.files),
      status: slot.status,
      token: digest([key, slot]),
      canCancel: slot.status === 'pending' && !slot.attempted,
      reason: slot.attempted
        ? 'Check the original receipt; this change may have been sent.'
        : 'The original change has not been sent.',
    };
  }
  function handle(request) {
    assert.equal(request.owner, owner);
    const reply = response(request);
    try {
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(
          field in request,
          false,
          'Settings must use its dedicated channel',
        );
      const input =
        request.companySettingsDraft ??
        request.companySettingsAttachment ??
        request.companySettingsCancellation;
      if (!input) return reply;
      assert.equal(request.generation, generation);
      traffic.push(structuredClone(input));
      if (request.companySettingsCancellation) {
        if (input.action === 'list')
          reply.companySettingsCancellation = {
            supported: true,
            history: { items: [...cancellations.values()], next: null },
          };
        else {
          assert.equal(input.organizationId, organizationId);
          const current = cancellation(input.key);
          assert.equal(input.sourceKey, current.sourceKey);
          if (input.action === 'cancel') {
            assert.equal(input.confirm, 'cancel_without_dispatch');
            if (current.status === 'cancelled') {
              assert.equal(input.token, current.token);
              assert.equal(input.cancellation, current.cancellation);
            } else {
              assert.equal(current.canCancel, true);
              assert.equal(input.token, current.token);
              const id = archive(
                current.sourceKey,
                'cancelled',
                input.cancellation,
              );
              const result = {
                ...current,
                status: 'cancelled',
                canCancel: false,
                archive: id,
                cancellation: input.cancellation,
              };
              cancellations.set(input.key, result);
              slots.delete(current.sourceKey);
              store.rows = store.rows.filter((row) => row.key !== input.key);
              store.version++;
            }
          } else assert.equal(input.action, 'inspect');
          reply.companySettingsCancellation = cancellation(input.key);
        }
      } else if (request.companySettingsDraft) {
        if (input.action === 'list')
          reply.companySettingsDraft = {
            supported: true,
            saved: {
              items: [...slots].map(([key, slot]) => ({
                organizationId,
                key,
                section: slot.target.section,
                title: slot.target.title,
              })),
              next: null,
            },
          };
        else {
          assert.equal(input.organizationId, organizationId);
          const key = input.key;
          if (input.action === 'history')
            reply.companySettingsDraft = {
              supported: true,
              organizationId,
              key,
              history: { items: histories.get(key) ?? [], next: null },
            };
          else {
            if (
              [
                'save',
                'submit',
                'start',
                'startFresh',
                'checkReceipt',
              ].includes(input.action)
            )
              assert.equal(input.token, token(key));
            if (input.action === 'save') {
              assert.equal(view(key).canSave, true);
              assert.deepEqual(input.target, source(key).target);
              if (full)
                throw Error(
                  'Storage is full. The previous settings remain retained.',
                );
              slots.set(key, {
                ...(slots.get(key) ?? {}),
                target: structuredClone(input.target),
                values: structuredClone(input.values),
                files: slots.get(key)?.files ?? {},
                status: 'draft',
                receipt: null,
                submissionId: null,
              });
            } else if (input.action === 'submit') {
              assert.equal(view(key).canSubmit, true);
              const slot = slots.get(key);
              slot.status = 'pending';
              slot.submissionId = input.submission;
              store.rows.push({
                key: input.submission,
                label: 'Company settings · ' + slot.target.title,
                kind: 'record',
                state: 'pending',
                companySettings: {
                  format: 1,
                  sourceId: key,
                  epoch: randomUUID(),
                },
                input: {
                  operation: 'settings_save',
                  organizationId,
                  target: structuredClone(slot.target),
                  values: structuredClone(slot.values),
                },
              });
              store.version++;
              submissions++;
            } else if (input.action === 'checkReceipt') {
              const slot = slots.get(key);
              assert.ok(['review', 'sending'].includes(slot.status));
              lookups++;
              if (slot.serverReceipt) {
                slot.status = 'done';
                slot.receipt = structuredClone(slot.serverReceipt);
                const row = store.rows.find(
                  (row) => row.key === slot.submissionId,
                );
                if (row) row.state = 'done';
              }
            } else if (
              input.action === 'start' ||
              input.action === 'startFresh'
            ) {
              assert.equal(
                input.action === 'start'
                  ? view(key).canStartCurrent
                  : view(key).canStartFresh,
                true,
              );
              assert.deepEqual(input.target, source(key).target);
              assert.deepEqual(input.values, source(key).values);
              archive(key, slots.get(key).status, input.restart);
              slots.set(key, {
                target: structuredClone(input.target),
                values: structuredClone(input.values),
                files: {},
                status: 'draft',
                receipt: null,
                submissionId: null,
              });
            } else assert.equal(input.action, 'read');
            reply.companySettingsDraft = {
              ...view(key),
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
      } else {
        assert.equal(input.organizationId, organizationId);
        assert.equal(input.key, 'branding');
        const key = input.key,
          field = input.field;
        if (input.action === 'begin') {
          assert.equal(input.token, token(key));
          assert.equal(view(key).canSave, true);
          const before = slots.get(key),
            original = before?.files[field];
          const same =
            original &&
            original.key === input.upload &&
            original.sha256 === input.sha256;
          slots.set(key, {
            ...(before ?? {}),
            target: structuredClone(input.target),
            values: structuredClone(input.values),
            status: 'draft',
            receipt: null,
            submissionId: null,
            files: {
              ...before?.files,
              [field]: same
                ? original
                : {
                    key: input.upload,
                    name: input.name,
                    mime: input.mime,
                    byteSize: input.byteSize,
                    sha256: input.sha256,
                    bytes: 0,
                    complete: false,
                    preparedHash: null,
                  },
            },
          });
          if (!same) originals.set(input.upload, Buffer.alloc(0));
          reply.companySettingsAttachment = view(key);
        } else {
          const slot = slots.get(key),
            file = slot?.files[field];
          assert.ok(file);
          assert.equal(input.upload, file.key);
          if (input.action === 'part') {
            const bytes = Buffer.from(input.data, 'base64');
            assert.equal(input.part * 192 * 1024, file.bytes);
            originals.set(
              file.key,
              Buffer.concat([originals.get(file.key), bytes]),
            );
            file.bytes += bytes.length;
            reply.companySettingsAttachment = {
              supported: true,
              organizationId,
              key,
              field,
              upload: file.key,
              part: input.part,
              bytes: file.bytes,
              complete: false,
            };
          } else if (input.action === 'seal') {
            assert.equal(file.bytes, file.byteSize);
            assert.equal(digest(originals.get(file.key)), file.sha256);
            file.complete = true;
            reply.companySettingsAttachment = view(key);
          } else if (input.action === 'read') {
            reply.companySettingsAttachment = {
              supported: true,
              organizationId,
              key,
              field,
              upload: file.key,
              part: input.part,
              data: originals
                .get(file.key)
                .subarray(
                  input.part * 192 * 1024,
                  Math.min((input.part + 1) * 192 * 1024, file.byteSize),
                )
                .toString('base64'),
            };
          } else if (input.action === 'prepare') {
            assert.equal(input.token, token(key));
            assert.equal(file.complete, true);
            slot.values = structuredClone(input.values);
            file.preparedHash = digest(input.values[field]);
            reply.companySettingsAttachment = view(key);
          } else throw Error('Unexpected image action');
        }
      }
      if (lose === input.action) {
        lose = null;
        throw Error('Original ' + input.action + ' acknowledgement was lost.');
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
      if (error.name === 'AssertionError') errors.push(error.message);
    }
    return {
      ...reply,
      rows: structuredClone(store.rows),
      version: store.version,
      companySettingsSavedAvailable: slots.size > 0,
      companySettingsCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('settingsStore', async (request) => {
    const reply = handle(request);
    if (
      request.companySettingsDraft?.action === 'save' &&
      request.companySettingsDraft.values.defaultTerms === heldTerms
    ) {
      heldTerms = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('settingsModules', (request) => ({
    url: request.url,
    options: options(),
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .settingsStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .settingsModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      networkWrites.push(request.url());
    if (url.href === address) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(options())}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        body: await readFile(new URL(url.pathname.slice(1), dir)),
        contentType: url.pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
      });
    errors.push(url.href);
    return route.abort();
  });
  const wait = async (predicate, label = 'Settings acknowledgement') => {
    for (let i = 0; i < 200; i++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const active = () => page.locator('main.us-shell:visible');
  const buttons = (name) => active().getByRole('button', { name, exact: true });
  const field = (name) => active().getByRole('textbox', { name, exact: true });
  const ready = () =>
    wait(
      async () =>
        !(await field('Quotation prefix').isDisabled()) &&
        !(await buttons('Review current settings source').isDisabled()),
    );
  const openBranding = async () => {
    await active()
      .getByRole('button', {
        name: source('branding').target.title,
        exact: true,
      })
      .first()
      .click();
    await buttons('Reopen saved phone copy').click();
    await ready();
  };
  const fill = async (name, key, value) => {
    await ready();
    await field(name).fill(value);
    await wait(() => slots.get('branding')?.values[key] === value);
    await ready();
  };
  await page.goto(address, { waitUntil: 'domcontentloaded' });
  try {
    await active()
      .getByRole('navigation', { name: 'Current editable settings sources' })
      .waitFor();
  } catch (error) {
    console.error(
      JSON.stringify({ errors, text: await page.locator('body').innerText() }),
    );
    throw error;
  }
  assert.equal(slots.size, 0);
  await openBranding();
  assert.equal(slots.size, 0, 'Opening a source must not save or submit');
  await fill('Quotation validity in days', 'validityDays', '1e');
  await fill(
    'Default quotation terms',
    'defaultTerms',
    '  original unfinished\n',
  );
  assert.equal(await buttons('Queue saved settings').isDisabled(), true);
  await page.reload();
  await openBranding();
  assert.equal(await field('Quotation validity in days').inputValue(), '1e');
  assert.equal(
    await field('Default quotation terms').inputValue(),
    '  original unfinished\n',
  );
  await fill('Quotation validity in days', 'validityDays', '031');
  heldTerms = 'B';
  await field('Default quotation terms').fill('B');
  await wait(() => typeof releaseSave === 'function');
  await field('Default quotation terms').fill('  original unfinished\n');
  assert.equal(await buttons('Queue saved settings').isDisabled(), true);
  releaseSave();
  releaseSave = undefined;
  await wait(
    () =>
      slots.get('branding').values.defaultTerms === '  original unfinished\n',
  );
  await ready();
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  );
  lose = 'part';
  await active().locator('input[type=file]').first().setInputFiles({
    name: 'original-logo.png',
    mimeType: 'image/png',
    buffer: image,
  });
  await wait(
    () => slots.get('branding')?.files.logoDataUri?.bytes === image.length,
  );
  await active()
    .getByText('Original part acknowledgement was lost.', { exact: true })
    .waitFor();
  await buttons('Reopen saved phone copy').click();
  await ready();
  assert.equal(await buttons('Queue saved settings').isDisabled(), true);
  const originalUpload = slots.get('branding').files.logoDataUri.key;
  await active().locator('input[type=file]').first().setInputFiles({
    name: 'original-logo.png',
    mimeType: 'image/png',
    buffer: image,
  });
  await wait(() => slots.get('branding').files.logoDataUri.complete);
  await ready();
  assert.equal(slots.get('branding').files.logoDataUri.key, originalUpload);
  assert.equal(
    traffic.filter((item) => item.action === 'part').length,
    1,
    'Resuming must reuse the retained original bytes',
  );
  await buttons('Prepare company logo').click();
  await wait(() => slots.get('branding').files.logoDataUri.preparedHash);
  await ready();
  assert.equal(
    slots.get('branding').values.logoDataUri,
    'data:image/png;base64,' + image.toString('base64'),
  );
  full = true;
  await field('Quotation prefix').fill('FULL');
  await active()
    .getByText('Storage is full. The previous settings remain retained.', {
      exact: true,
    })
    .waitFor();
  assert.equal(slots.get('branding').values.prefix, 'Q');
  full = false;
  await buttons('Reopen saved phone copy').click();
  await ready();
  lose = 'save';
  await field('Quotation prefix').fill('QX');
  await active()
    .getByText('Original save acknowledgement was lost.', { exact: true })
    .waitFor();
  await buttons('Reopen saved phone copy').click();
  await ready();
  assert.equal(await field('Quotation prefix').inputValue(), 'QX');
  const raw = structuredClone(slots.get('branding').values),
    originalTarget = structuredClone(slots.get('branding').target);
  lose = 'submit';
  await buttons('Queue saved settings').click();
  await active()
    .getByText('Original submit acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(submissions, 1);
  await buttons('Reopen saved phone copy').click();
  await wait(async () => await field('Quotation prefix').isDisabled());
  assert.equal(submissions, 1);
  const slot = slots.get('branding');
  slot.status = 'review';
  slot.attempted = true;
  store.rows[0].state = 'review';
  slot.serverReceipt = {
    ok: true,
    operation: 'settings_save',
    organizationId,
    submissionId: slot.submissionId,
    target: structuredClone(originalTarget),
    values: structuredClone(raw),
    result: {
      saved: true,
      recordId: originalTarget.recordId,
      version: originalTarget.version + 1,
    },
  };
  source('branding').target.version++;
  source('branding').values.prefix = 'CURRENT';
  version++;
  await buttons('Review current settings source').click();
  await wait(
    async () => !(await buttons('Review current settings source').isDisabled()),
  );
  await buttons('Review current settings source').click();
  await buttons('Check original settings receipt').waitFor();
  await buttons('Check original settings receipt').click();
  await wait(() => slots.get('branding').status === 'done');
  assert.equal(lookups, 1);
  assert.deepEqual(slots.get('branding').values, raw);
  assert.deepEqual(slots.get('branding').receipt.values, raw);
  await buttons('Start another settings change').click();
  await ready();
  assert.equal(await field('Quotation prefix').inputValue(), 'CURRENT');
  assert.equal(histories.get('branding').length, 1);
  assert.deepEqual(histories.get('branding')[0].values, raw);
  await buttons('Queue saved settings').click();
  await wait(() => slots.get('branding').status === 'pending');
  const originalSecond = slots.get('branding').submissionId;
  const phone = page.getByRole('complementary', { name: 'Phone saves' });
  await phone
    .getByRole('button', { name: 'Review settings cancellation', exact: true })
    .click();
  lose = 'cancel';
  await phone
    .getByRole('button', {
      name: 'Cancel unsent settings change and keep copy',
      exact: true,
    })
    .click();
  await phone
    .getByRole('button', {
      name: 'Retry same settings cancellation',
      exact: true,
    })
    .click();
  await wait(() => cancellations.has(originalSecond));
  assert.equal(
    store.rows.some((row) => row.key === originalSecond),
    false,
  );
  assert.equal(submissions, 2);
  assert.deepEqual(
    cancellations.get(originalSecond).values,
    source('branding').values,
  );
  assert.deepEqual(networkWrites, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 2);
  await page.close();
  console.log(
    (offline ? 'offline' : 'online') +
      ' retained Settings: indexed sources, unfinished text restore, delayed raw edits, original image resume/preparation, full storage and lost replies, exact receipt recovery, explicit restart and never-dispatched cancellation',
  );
}
