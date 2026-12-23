import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { projectDetail, projectId } from './project-workspace-fixture.mjs';
import { projectScheduleDraftFixture } from './project-schedule-draft-fixture.mjs';
import {
  projectGateDraftFixture,
  projectGateReceiptFixture,
} from './project-gate-draft-fixture.mjs';

/** Actual Labour drawer and PhoneSync helper with synthetic native/server
 * transports. Their tests separately prove grants, transactions and SQL receipts. */
export async function checkProjectGateWorkspace({
  context,
  offline,
  dir,
  shell,
  nextEntries = false,
}) {
  const base = 'https://local.test/dashboard/projects/' + projectId;
  const rootUrl = base + '/labour',
    timeline = base + '/timeline';
  const organizationId = 'b1000000-0000-4000-8000-000000000001';
  const userId = 'b2000000-0000-4000-8000-000000000002';
  const owner = userId + ':' + organizationId;
  const generation = 'fixture-project-gate-generation';
  const stageId = '66666666-6666-4666-8666-666666666666';
  const detail = structuredClone(projectDetail);
  detail.data.org = organizationId;
  detail.data.flow.userId = userId;
  detail.gateAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.scheduleAccess = { schemaVersion: 1, complete: true, submit: true };
  detail.scheduleSources = [
    {
      id: `${stageId}:work:0`,
      stageId,
      kind: 'work',
      index: 0,
      title: 'Excavate foundation trenches',
      version: 0,
      plannedStart: null,
      plannedFinish: null,
      note: '',
    },
    {
      id: `${stageId}:check:0`,
      stageId,
      kind: 'check',
      index: 0,
      title: 'Verify founding depth',
      version: 0,
      plannedStart: null,
      plannedFinish: null,
      note: '',
    },
  ];
  const entries = {};
  let version = 0;
  function update() {
    const next = String(++version).padStart(64, '0');
    for (const path of [rootUrl, timeline])
      entries[path] = {
        module: 'project-workspaces:' + projectId,
        version: next,
        verified: Date.now(),
        persistViews: true,
        props: structuredClone(detail),
        shell: { ...shell, currentHref: '/dashboard/projects' },
      };
  }
  update();
  const store = { rows: [], version: 0 };
  const gate = projectGateDraftFixture({
    entries,
    rootUrl,
    projectId,
    generation,
    store,
  });
  const dates = projectScheduleDraftFixture({
    entries,
    rootUrl: timeline,
    generation,
    store,
  });
  const server = projectGateReceiptFixture();
  const requests = [],
    generic = [],
    errors = [],
    otherRequests = [];
  let documents = 0,
    nativeReads = 0;
  let holdRead = false,
    releaseRead;
  let holdStart = false,
    releaseStart;
  let loseNextReply = false;
  let loseSubmitReply = false;
  let beforeNextSave;
  let holdSaveReply = false,
    releaseSave;
  let holdNextReply = false,
    releaseNext;
  let loseResponse = true;
  async function open() {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5000);
    tab.on('pageerror', (error) => errors.push(error.message));
    await tab.exposeFunction('gateStore', async (request, pageUrl) => {
      assert.equal(request.owner, owner);
      let result = { ok: true };
      if (request.projectGateDraft) {
        if (request.projectGateDraft.action === 'save' && beforeNextSave) {
          const action = beforeNextSave;
          beforeNextSave = undefined;
          action();
        }
        result = gate.handle(request, pageUrl);
        if (request.projectGateDraft.action === 'save' && holdSaveReply) {
          holdSaveReply = false;
          await new Promise((resolve) => {
            releaseSave = resolve;
          });
        }
        if (request.projectGateDraft.action === 'submit' && loseSubmitReply) {
          loseSubmitReply = false;
          result = {
            ok: false,
            message: 'Gate submission acknowledgement was lost.',
          };
        }
        if (holdStart && request.projectGateDraft.action === 'startAnother') {
          holdStart = false;
          await new Promise((resolve) => {
            releaseStart = resolve;
          });
        }
        if (request.projectGateDraft.action === 'writeNext') {
          if (loseNextReply) {
            loseNextReply = false;
            // Native committed, but the typed acknowledgement did not arrive.
            // Report that ambiguity immediately instead of waiting 15 seconds.
            result = {
              ok: false,
              message: 'Next entry acknowledgement was lost.',
            };
          } else if (holdNextReply) {
            holdNextReply = false;
            await new Promise((resolve) => {
              releaseNext = resolve;
            });
          }
        }
      } else if (request.projectGateCommand)
        result = gate.command(request, pageUrl);
      else if (request.projectScheduleDraft)
        result = dates.handle(request, pageUrl);
      else {
        nativeReads++;
        for (const name of [
          'rows',
          'part',
          'contactDraft',
          'recovery',
          'quotationDraft',
          'operationDraft',
          'operationCommand',
          'quotationCommand',
          'conditionsCommand',
        ])
          assert.equal(
            name in request,
            false,
            'The dedicated entry lifecycle cannot use generic writes',
          );
        if (holdRead) {
          holdRead = false;
          await new Promise((resolve) => {
            releaseRead = resolve;
          });
        }
      }
      return {
        id: request.id,
        generation,
        rows: structuredClone(store.rows),
        version: store.version,
        ...result,
      };
    });
    await tab.exposeFunction('gateModules', (request) => ({
      url: request.url,
      options: entries[request.url] ?? null,
    }));
    await tab.exposeFunction('gateGeneric', (request) => {
      generic.push(request);
      return { queued: true };
    });
    await tab.addInitScript(() => {
      window.businessPhoneEdit = (request) => window.gateGeneric(request);
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          void window
            .gateStore(JSON.parse(raw), location.href)
            .then((result) =>
              this.onmessage?.({ data: JSON.stringify(result) }),
            );
        },
      };
      window.BusinessModules = {
        onmessage: null,
        postMessage(raw) {
          const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
          if (request.remember) return;
          void window.gateModules(request).then((result) => {
            this.onmessage?.({ data: JSON.stringify(result) });
            window.gateModuleReplies = (window.gateModuleReplies ?? 0) + 1;
          });
        },
      };
    });
    await tab.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.pathname === '/api/mobile/editor') {
        assert.equal(request.method(), 'POST');
        assert.equal(request.headers()['x-business-editor'], '1');
        const body = request.postDataJSON();
        assert.equal(body.owner, owner);
        requests.push(structuredClone(body));
        const result = server.post(body);
        if (body.kind === 'project-gate' && loseResponse) {
          loseResponse = false;
          return route.abort('failed');
        }
        return route.fulfill({
          status: result.ok ? 200 : 409,
          contentType: 'application/json',
          body: JSON.stringify(result),
        });
      }
      if (!['GET', 'HEAD'].includes(request.method()))
        otherRequests.push({ method: request.method(), url: url.href });
      if (url.href === rootUrl || url.href === timeline) {
        documents++;
        return route.fulfill({
          contentType: 'text/html',
          body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(entries[url.href])}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
        });
      }
      if (/^\/workspace\.(js|css)$/.test(url.pathname))
        return route.fulfill({
          body: await readFile(new URL(url.pathname.slice(1), dir)),
          contentType: url.pathname.endsWith('js')
            ? 'application/javascript'
            : 'text/css',
        });
      if (url.pathname.includes('/site/media/'))
        return route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZyG8AAAAASUVORK5CYII=',
            'base64',
          ),
        });
      errors.push(url.href);
      return route.abort();
    });
    await tab.goto(rootUrl);
    return tab;
  }
  let page = await open();
  const active = () => page.locator('main.pv2-page:visible');
  const drawer = () => active().locator('#project-gate-entry');
  const description = () =>
    drawer().getByRole('textbox', { name: 'Description', exact: true });
  const notes = () =>
    drawer().getByRole('textbox', { name: 'Notes', exact: true });
  const kind = () =>
    drawer().getByRole('combobox', { name: 'Entry type', exact: true });
  const wait = async (predicate, message = 'Expected gate entry state') => {
    for (let index = 0; index < 100; index++) {
      if (await predicate()) return;
      await page.waitForTimeout(50);
    }
    assert.ok(await predicate(), message);
  };
  const ready = () => wait(async () => !(await description().isDisabled()));
  const openDrawer = async () => {
    await active()
      .getByRole('heading', {
        name: 'Curing, Security & Gate Register',
        exact: true,
      })
      .waitFor();
    await drawer().locator('summary').first().click();
    await description().waitFor();
  };
  const navigate = async (url) => {
    await page.evaluate(
      (url) =>
        window.dispatchEvent(
          new CustomEvent('business-route', {
            cancelable: true,
            detail: { url },
          }),
        ),
      url,
    );
    await page.waitForURL(url);
  };
  const syncOn = async (predicate) => {
    // This explicit synthetic connected interval exercises the actual helper;
    // native consent and worker behavior have independent tests.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', {
        configurable: true,
        get: () => true,
      });
      window.businessPhoneOffline = () => false;
      window.dispatchEvent(new Event('business-network-changed'));
    });
    await wait(predicate);
    await page.waitForFunction(() => window.businessEditorBusy !== true);
    await page.evaluate(() => {
      window.businessPhoneOffline = () => true;
      window.dispatchEvent(new Event('phone-editor-updated'));
    });
  };
  const resume = async () => {
    const before = await page.evaluate(() => window.gateModuleReplies ?? 0);
    await page.evaluate(
      (version) =>
        window.dispatchEvent(
          new CustomEvent('business-workspace-resume', { detail: { version } }),
        ),
      entries[rootUrl].version,
    );
    await page.waitForFunction(
      (before) => window.gateModuleReplies > before,
      before,
    );
  };

  await active()
    .getByRole('heading', {
      name: 'Curing, Security & Gate Register',
      exact: true,
    })
    .waitFor();
  assert.equal(
    gate.reads.length,
    0,
    'A closed gate drawer performs no native draft read',
  );
  assert.equal(gate.writes.length, 0);
  await openDrawer();
  await ready();
  const raw = {
    kind: 'visitor',
    description: '  Visitor recorded at the site gate  ',
    notes: '  Retain this unfinished note\nexactly  ',
  };
  await kind().selectOption(raw.kind);
  await description().fill(raw.description);
  await wait(() => gate.slot.values?.form.description === raw.description);
  holdRead = true;
  await notes().fill(raw.notes);
  await navigate(timeline);
  await wait(() => typeof releaseRead === 'function');
  releaseRead();
  releaseRead = undefined;
  await wait(() => gate.slot.values?.form.notes === raw.notes);
  assert.ok(
    gate.writes.some(
      (write) =>
        write.url === timeline && write.values.form.notes === raw.notes,
    ),
    'The last typed text saves after same-document navigation through its original token',
  );
  assert.equal(store.rows.length, 0);
  assert.deepEqual(requests, []);
  await page.close();

  page = await open();
  await openDrawer();
  await ready();
  assert.equal(await kind().inputValue(), raw.kind);
  assert.equal(await description().inputValue(), raw.description);
  assert.equal(await notes().inputValue(), raw.notes);
  assert.equal(await description().getAttribute('maxlength'), '16000');
  assert.equal(await notes().getAttribute('maxlength'), '16000');
  const restoredReads = gate.reads.length;
  await drawer().locator('summary').first().click();
  await drawer().locator('summary').first().click();
  assert.equal(gate.reads.length, restoredReads);
  // Retain an earlier raw write in flight while the user reverses the edit.
  // The last acknowledged value is not the latest queued value.
  holdSaveReply = true;
  await description().fill('😀😀');
  await wait(() => typeof releaseSave === 'function');
  await drawer()
    .getByRole('button', { name: 'Save site entry', exact: true })
    .click();
  await drawer()
    .getByText(
      'Choose an entry type and enter at least 3 characters of description.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    store.rows.length,
    0,
    'Canonical code-point validation runs before submission',
  );
  await ready();
  assert.equal(await description().isDisabled(), false);
  await description().fill(raw.description);
  await page.waitForTimeout(250);
  releaseSave();
  releaseSave = undefined;
  await wait(
    () => gate.slot.values?.form.description === raw.description,
    'Reversing an edit must save after the earlier in-flight raw write',
  );

  if (nextEntries) {
    const saveButton = () =>
      drawer().getByRole('button', { name: 'Save site entry', exact: true });
    const nextButton = () =>
      drawer().getByRole('button', { name: 'Write next entry', exact: true });
    const checkNext = () =>
      drawer().getByRole('button', { name: 'Check next entry', exact: true });
    const reviewButton = () =>
      drawer().getByRole('button', { name: 'Review saved entry', exact: true });
    await saveButton().click();
    await wait(() => store.rows.length === 1);
    await nextButton().waitFor();
    const first = store.rows[0],
      firstInput = structuredClone(first.input);
    const firstDraft = gate.slot.draftId;
    assert.equal(first.state, 'pending');
    assert.equal(requests.length, 0);

    // An unconfirmed transition cannot overwrite a newer draft written by a
    // different binding, even when the retry carries its original request ID.
    loseNextReply = true;
    await nextButton().click();
    await checkNext().waitFor();
    const firstNext = gate.traffic
      .filter((item) => item.action === 'writeNext')
      .at(-1);
    const secondId = gate.slot.draftId;
    assert.notEqual(secondId, firstDraft);
    assert.equal(await description().inputValue(), raw.description);
    const originalPage = page;
    page = await open();
    await openDrawer();
    await ready();
    const second = {
      kind: 'curing',
      description: 'Second gate event captured offline',
      notes: '  Written by another mounted form\n  ',
    };
    await kind().selectOption(second.kind);
    await description().fill(second.description);
    await notes().fill(second.notes);
    await wait(() => gate.slot.values?.form.notes === second.notes);
    await page.close();
    page = originalPage;
    await checkNext().click();
    await drawer()
      .getByText(
        'The next entry changed. Keep the original visible values and review the saved entry.',
        { exact: true },
      )
      .waitFor();
    assert.equal(await description().inputValue(), raw.description);
    assert.equal(await notes().inputValue(), raw.notes);
    const rejectedRetry = gate.traffic
      .filter((item) => item.action === 'writeNext')
      .at(-1);
    assert.equal(rejectedRetry.next, firstNext.next);
    assert.equal(rejectedRetry.token, firstNext.token);
    assert.equal(gate.slot.draftId, secondId);
    assert.deepEqual(gate.slot.values, { form: second });
    await reviewButton().click();
    await ready();
    assert.equal(await notes().inputValue(), second.notes);
    loseSubmitReply = true;
    await saveButton().click();
    await wait(() => store.rows.length === 2);
    await drawer()
      .getByText('Gate submission acknowledgement was lost.', { exact: true })
      .waitFor();
    await saveButton().waitFor();
    assert.equal(
      await notes().isDisabled(),
      true,
      'An actually attempted submission with no acknowledgement holds its saved raw copy',
    );
    assert.equal(await notes().inputValue(), second.notes);
    await reviewButton().click();
    await nextButton().waitFor();
    const secondRow = store.rows[1],
      secondInput = structuredClone(secondRow.input);
    assert.equal(first.state, 'pending');
    assert.equal(secondRow.state, 'pending');
    assert.notEqual(first.key, secondRow.key);
    assert.deepEqual(first.input, firstInput);
    assert.deepEqual(secondRow.input.values, second);
    assert.equal(requests.length, 0);

    // A second lost acknowledgement retries exactly once against the unchanged
    // native transition, and does not clear the previous fields before its ack.
    await nextButton().waitFor();
    loseNextReply = true;
    await nextButton().click();
    await checkNext().waitFor();
    const nextAttempt = gate.traffic
      .filter((item) => item.action === 'writeNext')
      .at(-1);
    const thirdId = gate.slot.draftId;
    assert.notEqual(thirdId, secondId);
    assert.equal(await notes().inputValue(), second.notes);
    holdNextReply = true;
    await checkNext().click();
    await wait(() => typeof releaseNext === 'function');
    assert.equal(await notes().inputValue(), second.notes);
    const exactRetry = gate.traffic
      .filter((item) => item.action === 'writeNext')
      .at(-1);
    assert.equal(exactRetry.next, nextAttempt.next);
    assert.equal(exactRetry.token, nextAttempt.token);
    releaseNext();
    releaseNext = undefined;
    await ready();
    assert.equal(await kind().inputValue(), 'labour');
    assert.equal(await description().inputValue(), '');
    assert.equal(await notes().inputValue(), '');
    assert.equal(gate.slot.draftId, thirdId);
    assert.equal(store.rows.length, 2);
    const third = {
      kind: 'labour',
      description: 'Third entry remains an unfinished draft',
      notes: '  Keep these unfinished values  ',
    };
    await description().fill(third.description);
    await notes().fill(third.notes);
    await wait(() => gate.slot.values?.form.notes === third.notes);
    const thirdReads = gate.reads.length;
    await notes().evaluate((node) => {
      window.thirdGateNode = node;
    });
    // Model an independently admitted native background claim between C's
    // displayed admission and its final raw SAVE. Phase13 separately exercises
    // the actual helper's first-send HTTP path; this is the controlled race.
    beforeNextSave = () => {
      const claimed = gate.command(
        { generation, projectGateCommand: { action: 'claim', key: first.key } },
        rootUrl,
      ).projectGateCommand;
      assert.equal(claimed.row.state, 'sending');
      server.post({
        owner,
        kind: 'project-gate',
        input: firstInput,
        submissionId: first.key,
      });
      loseResponse = false;
      gate.command(
        {
          generation,
          projectGateCommand: {
            action: 'resolve',
            key: first.key,
            claim: claimed.claim,
            result: {},
          },
        },
        rootUrl,
      );
    };
    third.notes += '\nEdited immediately before explicit Save.';
    const beforeRaceSubmit = gate.traffic.filter(
      (item) => item.action === 'submit',
    ).length;
    // Hold the raw-save acknowledgement until Save is clicked under the old
    // displayed admission. Its response then narrows Submit before any command
    // can be sent, without depending on input batching or debounce timing.
    holdSaveReply = true;
    await notes().fill(third.notes);
    await wait(() => typeof releaseSave === 'function');
    await saveButton().click();
    releaseSave();
    releaseSave = undefined;
    await drawer()
      .getByText(
        'The unfinished entry is saved. Review current delivery admission before submitting.',
        { exact: true },
      )
      .waitFor();
    await ready();
    assert.equal(
      await notes().isDisabled(),
      false,
      'A confirmed raw SAVE admission downgrade does not disable further raw capture',
    );
    assert.equal(
      gate.traffic.filter((item) => item.action === 'submit').length,
      beforeRaceSubmit,
    );
    assert.equal(store.rows.length, 2);
    assert.equal(first.state, 'review');
    assert.equal(server.mutations.length, 1);
    assert.equal(secondRow.state, 'pending');
    assert.equal('receiptVersion' in secondRow.projectGate, false);
    assert.equal(
      await notes().evaluate((node) => node === window.thirdGateNode),
      true,
    );
    assert.equal(gate.slot.draftId, thirdId);
    assert.deepEqual(gate.slot.values, { form: third });

    // An earlier uncertainty blocks Submit, while the independent raw token
    // still permits saving a later unfinished entry without any native READ.
    third.notes +=
      '\nRaw capture continues while the earlier receipt is unknown.';
    await notes().fill(third.notes);
    await wait(() => gate.slot.values?.form.notes === third.notes);
    assert.equal(await notes().isDisabled(), false);
    await wait(() => saveButton().isDisabled());
    assert.equal(gate.reads.length, thirdReads);
    assert.equal(store.rows.length, 2);
    await drawer().getByText('Earlier saved entries', { exact: true }).click();
    await drawer()
      .getByRole('button', { name: 'Review earlier entries', exact: true })
      .click();
    await drawer()
      .getByRole('article', {
        name: 'Saved gate entry ' + first.key,
        exact: true,
      })
      .getByRole('heading', {
        name: 'Delivery needs confirmation',
        exact: true,
      })
      .waitFor();
    await drawer()
      .getByRole('article', {
        name: 'Saved gate entry ' + secondRow.key,
        exact: true,
      })
      .getByRole('heading', { name: 'Pending confirmation', exact: true })
      .waitFor();
    assert.equal(
      await notes().evaluate((node) => node === window.thirdGateNode),
      true,
    );
    assert.equal(await notes().inputValue(), third.notes);
    assert.equal(gate.reads.length, thirdReads);
    assert.equal(await saveButton().isDisabled(), true);

    gate.failWrites = true;
    const failedTail =
      third.notes +
      '\nThis visible tail did not receive a storage acknowledgement.';
    await notes().fill(failedTail);
    await drawer()
      .getByText(
        'Gate storage did not confirm this write. Keep the visible values for review.',
        { exact: true },
      )
      .waitFor();
    await syncOn(() => server.lookups.length === 1);
    assert.equal(first.state, 'review');
    assert.equal(secondRow.state, 'pending');
    assert.equal(await notes().inputValue(), failedTail);
    assert.equal(
      await notes().evaluate((node) => node === window.thirdGateNode),
      true,
    );
    assert.deepEqual(gate.slot.values, { form: third });
    const retainedPage = page;

    gate.failWrites = false;
    server.reveal();
    page = await open();
    await openDrawer();
    await ready();
    assert.equal(await notes().inputValue(), third.notes);
    assert.equal(await saveButton().isDisabled(), true);
    const beforeReceipt = gate.reads.length;
    await notes().evaluate((node) => {
      window.currentGateNode = node;
    });
    await syncOn(() => first.state === 'done' && secondRow.state === 'done');
    assert.deepEqual(first.input, firstInput);
    assert.deepEqual(secondRow.input, secondInput);
    assert.deepEqual(
      server.mutations.map((body) => body.submissionId),
      [first.key, secondRow.key],
    );
    assert.deepEqual(
      requests.map((body) => body.kind),
      ['project-gate-receipt', 'project-gate-receipt', 'project-gate'],
    );
    assert.equal(gate.slot.draftId, thirdId);
    assert.deepEqual(gate.slot.values, { form: third });
    assert.equal(gate.reads.length, beforeReceipt);
    assert.equal(
      await notes().evaluate((node) => node === window.currentGateNode),
      true,
    );
    assert.equal(await saveButton().isDisabled(), true);
    assert.equal(
      await retainedPage.evaluate(() => window.thirdGateNode.isConnected),
      true,
    );
    assert.equal(
      await retainedPage.evaluate(() => window.thirdGateNode.value),
      failedTail,
    );

    third.notes += '\nEdited after both earlier receipts were confirmed.';
    await notes().fill(third.notes);
    await wait(() => gate.slot.values?.form.notes === third.notes);
    assert.equal(
      await saveButton().isDisabled(),
      true,
      'A later raw acknowledgement cannot silently renew the mounted Submit hold',
    );
    await drawer().getByText('Earlier saved entries', { exact: true }).click();
    await drawer()
      .getByRole('button', { name: 'Review earlier entries', exact: true })
      .click();
    for (const row of [first, secondRow])
      await drawer()
        .getByRole('article', {
          name: 'Saved gate entry ' + row.receipt.entryId,
          exact: true,
        })
        .getByRole('heading', { name: 'Acknowledged entry', exact: true })
        .waitFor();
    assert.equal(await notes().inputValue(), third.notes);
    assert.equal(gate.reads.length, beforeReceipt);
    assert.equal(await saveButton().isDisabled(), true);
    await reviewButton().click();
    await ready();
    await wait(async () => !(await saveButton().isDisabled()));
    assert.equal(gate.slot.draftId, thirdId);
    assert.equal(await notes().inputValue(), third.notes);
    assert.equal(gate.reads.length, beforeReceipt + 1);

    const legacy = {
      key: 'b6000000-0000-4000-8000-000000000006',
      kind: 'site',
      state: 'review',
      label: 'Earlier unverified gate entry',
      created: Date.now(),
      input: {
        operation: 'gate_add',
        projectId,
        target: {},
        values: {
          kind: 'visitor',
          description: 'Legacy original entry',
          notes: 'Earlier raw text',
        },
      },
    };
    store.rows.push(legacy);
    store.version++;
    third.notes +=
      '\nRaw capture remains available under the legacy delivery hold.';
    await notes().fill(third.notes);
    await wait(() => gate.slot.values?.form.notes === third.notes);
    await wait(() => saveButton().isDisabled());
    assert.equal(await notes().isDisabled(), false);
    assert.equal(
      await nextButton().count(),
      0,
      'An unsent raw draft is not silently parked or submitted',
    );
    const beforeLegacy = requests.length,
      beforeLegacyRead = nativeReads;
    await syncOn(() => nativeReads > beforeLegacyRead);
    assert.equal(requests.length, beforeLegacy);
    assert.equal(legacy.state, 'review');
    assert.equal('projectGate' in legacy, false);
    assert.equal(store.rows.length, 3);
    assert.equal(gate.slot.status, 'draft');
    assert.equal(
      await retainedPage.evaluate(() => window.thirdGateNode.value),
      failedTail,
    );
    assert.equal(documents, 4);
    assert.deepEqual(generic, []);
    assert.deepEqual(otherRequests, []);
    assert.deepEqual(errors, []);
    await retainedPage.close();
    await page.close();
    console.log(
      offline ? 'offline then reconnect' : 'online with explicit Sync',
      'gate next entries: immutable pending sources, exact lost-ack retry/no newer-draft overwrite, independent raw capture and held Submit, older receipts preserve active/failed tails, explicit own review',
    );
    return;
  }

  await navigate(timeline);
  const schedule = active().locator(`#project-schedule-${stageId}-work-0`);
  await schedule.locator('.pv2-item-schedule-toggle').click();
  const scheduleNote = schedule.getByLabel('Planning note (optional)', {
    exact: true,
  });
  await wait(async () => !(await scheduleNote.isDisabled()));
  dates.failed.add(`${stageId}:work:0`);
  const otherTail =
    'Keep another editor’s failed-write text during gate review';
  await scheduleNote.fill(otherTail);
  await schedule
    .getByText(
      'Planning storage did not confirm this write. Keep the visible values for review.',
      { exact: true },
    )
    .waitFor();
  await scheduleNote.evaluate((node) => {
    window.retainedGateNeighbor = node;
  });
  await navigate(rootUrl);
  assert.equal(await notes().inputValue(), raw.notes);
  await drawer()
    .getByRole('button', { name: 'Save site entry', exact: true })
    .click();
  await wait(() => store.rows.length === 1);
  const original = store.rows[0],
    frozen = structuredClone(original.input);
  assert.deepEqual(frozen, {
    operation: 'gate_add',
    projectId,
    target: {},
    values: raw,
  });
  assert.equal(original.state, 'pending');
  assert.equal(requests.length, 0);
  assert.equal(await kind().inputValue(), raw.kind);
  assert.equal(await description().inputValue(), raw.description);
  await drawer()
    .getByRole('button', { name: 'Save site entry', exact: true })
    .waitFor();
  await syncOn(
    () => original.state === 'review' && server.mutations.length === 1,
  );
  assert.equal(original.projectGate.receiptVersion, 1);
  assert.deepEqual(requests[0], {
    owner,
    kind: 'project-gate',
    input: frozen,
    submissionId: original.key,
  });
  assert.deepEqual(original.input, frozen);
  assert.deepEqual(gate.slot.values, { form: raw });
  assert.equal(await notes().inputValue(), raw.notes);
  assert.equal(await notes().isDisabled(), true);

  const beforeReview = gate.reads.length;
  const historyLength = await page.evaluate(() => history.length);
  await description().evaluate((node) => {
    window.originalGateNode = node;
  });
  detail.data.stages[0].activities = [];
  detail.scheduleSources = [];
  update();
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .click();
  await drawer()
    .getByText(
      'The record changed during review. Review the current form again.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    gate.reads.length,
    beforeReview,
    'A changed descriptor never silently adopts a fresh native token',
  );
  assert.equal(
    await description().evaluate((node) => node === window.originalGateNode),
    true,
  );
  assert.equal(
    await page.evaluate(() => window.retainedGateNeighbor.isConnected),
    true,
  );
  assert.equal(
    await page.evaluate(() => window.retainedGateNeighbor.value),
    otherTail,
  );
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .click();
  await wait(() => gate.reads.length === beforeReview + 1);
  assert.equal(
    await description().evaluate((node) => node === window.originalGateNode),
    false,
  );
  assert.equal(
    await page.evaluate(() => window.retainedGateNeighbor.isConnected),
    true,
  );
  assert.equal(
    await page.evaluate(() => window.retainedGateNeighbor.value),
    otherTail,
  );
  assert.equal(await notes().inputValue(), raw.notes);
  assert.equal(
    await drawer()
      .getByRole('button', { name: 'Start another entry', exact: true })
      .count(),
    0,
  );
  assert.equal(await page.evaluate(() => history.length), historyLength);
  assert.equal(documents, 2);
  await syncOn(
    () =>
      server.lookups.length === 1 &&
      gate.commands.some((command) => command.action === 'reconcile'),
  );
  assert.equal(original.state, 'review');
  assert.equal(server.mutations.length, 1);
  assert.equal(
    await page.evaluate(() => window.retainedGateNeighbor.isConnected),
    true,
  );
  const retainedPage = page;

  server.reveal();
  const lookup = {
    owner,
    kind: 'project-gate-receipt',
    input: frozen,
    submissionId: original.key,
  };
  assert.equal(
    server.probe({
      ...lookup,
      submissionId: 'b3000000-0000-4000-8000-000000000003',
    }).ok,
    false,
  );
  assert.equal(
    server.probe({
      ...lookup,
      owner: 'b4000000-0000-4000-8000-000000000004:' + organizationId,
    }).ok,
    false,
  );
  assert.equal(
    server.probe({
      ...lookup,
      input: { ...frozen, values: { ...raw, notes: 'Different entry' } },
    }).ok,
    false,
  );
  page = await open();
  await openDrawer();
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .waitFor();
  assert.equal(await notes().inputValue(), raw.notes);
  const beforeReceipt = gate.reads.length;
  await syncOn(() => original.state === 'done');
  assert.equal(gate.reads.length, beforeReceipt);
  assert.equal(server.mutations.length, 1);
  assert.equal(server.lookups.length, 2);
  assert.deepEqual(server.lookups[1], lookup);
  assert.deepEqual(original.input, frozen);
  assert.deepEqual(gate.slot.values, { form: raw });
  assert.equal(original.receipt.submissionId, original.key);
  assert.equal(await notes().inputValue(), raw.notes);
  assert.equal(
    await drawer()
      .getByRole('button', { name: 'Start another entry', exact: true })
      .count(),
    0,
  );
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .click();
  await drawer()
    .getByRole('button', { name: 'Start another entry', exact: true })
    .waitFor();
  holdStart = true;
  await drawer()
    .getByRole('button', { name: 'Start another entry', exact: true })
    .click();
  await wait(() => typeof releaseStart === 'function');
  assert.equal(
    await description().inputValue(),
    raw.description,
    'Restart does not clear the visible entry before its native acknowledgement',
  );
  assert.equal(await notes().inputValue(), raw.notes);
  releaseStart();
  releaseStart = undefined;
  await ready();
  assert.equal(await kind().inputValue(), 'labour');
  assert.equal(await description().inputValue(), '');
  assert.equal(await notes().inputValue(), '');
  await drawer().getByText('Earlier saved entries', { exact: true }).click();
  await drawer()
    .getByRole('button', { name: 'Review earlier entries', exact: true })
    .click();
  const archive = drawer().getByRole('article', {
    name: 'Saved gate entry ' + original.receipt.entryId,
    exact: true,
  });
  await archive
    .getByRole('heading', { name: 'Acknowledged entry', exact: true })
    .waitFor();
  assert.equal(
    await archive.locator('dd').nth(1).textContent(),
    raw.description,
  );
  assert.equal(await archive.locator('dd').nth(2).textContent(), raw.notes);
  assert.equal(
    await retainedPage.evaluate(() => window.retainedGateNeighbor.isConnected),
    true,
  );
  assert.equal(
    await retainedPage.evaluate(() => window.retainedGateNeighbor.value),
    otherTail,
  );

  const permissionReads = gate.reads.length;
  detail.gateAccess.submit = false;
  update();
  await resume();
  assert.equal(await notes().isDisabled(), true);
  assert.equal(gate.reads.length, permissionReads);
  assert.equal(
    await drawer()
      .getByRole('button', { name: 'Start another entry', exact: true })
      .count(),
    0,
  );
  detail.gateAccess.submit = true;
  update();
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .click();
  await drawer()
    .getByText(
      'The record changed during review. Review the current form again.',
      { exact: true },
    )
    .waitFor();
  assert.equal(gate.reads.length, permissionReads);
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .click();
  await ready();
  await description().fill('Second independent site entry');
  await notes().fill('  Retain behind an older unknown delivery  ');
  await drawer()
    .getByRole('button', { name: 'Save site entry', exact: true })
    .click();
  await wait(() => store.rows.length === 2);
  assert.equal(store.rows[1].state, 'pending');
  assert.notEqual(store.rows[1].key, original.key);
  const legacy = {
    key: 'b5000000-0000-4000-8000-000000000005',
    kind: 'site',
    state: 'review',
    label: 'Earlier unverified gate entry',
    created: Date.now(),
    input: {
      operation: 'gate_add',
      projectId,
      target: {},
      values: {
        kind: 'visitor',
        description: 'Legacy original entry',
        notes: 'Earlier raw text',
      },
    },
  };
  store.rows.push(legacy);
  store.version++;
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .click();
  await drawer()
    .getByText(
      'An earlier project save needs confirmation. This entry remains saved.',
      { exact: true },
    )
    .waitFor();
  assert.equal(await description().isDisabled(), true);
  assert.equal(
    await drawer()
      .getByRole('button', { name: 'Start another entry', exact: true })
      .count(),
    0,
  );
  const beforeLegacy = requests.length,
    beforeLegacyRead = nativeReads;
  await syncOn(() => nativeReads > beforeLegacyRead);
  assert.equal(requests.length, beforeLegacy);
  assert.equal(legacy.state, 'review');
  assert.equal('projectGate' in legacy, false);
  assert.equal(store.rows[1].state, 'pending');
  assert.equal(
    await description().inputValue(),
    'Second independent site entry',
  );

  detail.scheduleAccess.submit = false;
  update();
  await drawer()
    .getByRole('button', { name: 'Review saved entry', exact: true })
    .click();
  await page
    .getByText(
      'Workspace access needs verification. Reconnect and sync this workspace. Saved drafts remain on this device.',
      { exact: false },
    )
    .waitFor();
  assert.equal(
    store.rows[1].input.values.notes,
    '  Retain behind an older unknown delivery  ',
  );
  assert.equal(
    await retainedPage.evaluate(() => window.retainedGateNeighbor.isConnected),
    true,
  );
  assert.equal(documents, 3);
  assert.deepEqual(generic, []);
  assert.deepEqual(otherRequests, []);
  assert.deepEqual(errors, []);
  await retainedPage.close();
  await page.close();
  console.log(
    offline ? 'offline then reconnect' : 'online with explicit Sync',
    'gate entry: lazy raw restore and navigation flush, immutable typed create/receipt, isolated review preserves other failed tail, explicit acknowledged archive, revoked/legacy holds',
  );
}
