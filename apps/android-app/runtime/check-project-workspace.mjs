import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  photoId,
  privateProjectDetail,
  privateProjectId,
  projectDetail,
  projectId,
  projectViews,
} from './project-workspace-fixture.mjs';

/** Browser checks cover the shared renderer and bridge navigation. Native JVM
 * tests cover authorization of the projection before it reaches this boundary. */
export async function checkProjectWorkspace({ context, offline, dir, shell }) {
  const base = 'https://local.test/dashboard/projects/';
  const rootUrl = base + projectId;
  const privateUrl = base + privateProjectId;
  const options = (detail, url) => ({
    module: 'project-workspaces:' + detail.id,
    props: detail,
    verified: Date.now(),
    version: (detail.id === projectId ? '4' : '5').repeat(64),
    persistViews: true,
    shell: { ...shell, currentHref: new URL(url).pathname },
  });
  const values = Object.fromEntries(
    [projectDetail, privateProjectDetail].flatMap((detail) =>
      projectViews.map((view) => {
        const url = base + detail.id + view;
        return [
          url,
          view === '/payments' && !detail.data.permissions.payments
            ? null
            : options(detail, url),
        ];
      }),
    ),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const mutations = [];
  const mediaRequests = [];
  let documents = 0;
  let deniedDocuments = 0;
  const html = (value) =>
    `<div id="workspace" data-editor-owner="fixture"></div><script id="options" type="application/json">${JSON.stringify(value)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`;
  const assets = async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      mutations.push({ method: request.method(), url: url.href });
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        body: await readFile(new URL(url.pathname.slice(1), dir)),
        contentType: url.pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
      });
    if (url.href === rootUrl + '/site/media/' + photoId) {
      mediaRequests.push(url.href);
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZyG8AAAAASUVORK5CYII=',
          'base64',
        ),
      });
    }
    errors.push(url.href);
    return route.abort();
  };
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url === rootUrl) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: html(values[url]),
      });
    }
    if (url === privateUrl + '/payments') {
      deniedDocuments++;
      // A null native response falls back out of the packaged document. This
      // fixture deliberately supplies no financial data in that fallback.
      return route.fulfill({
        status: 403,
        contentType: 'text/html',
        body: '<h1>Project access unavailable</h1>',
      });
    }
    return assets(route);
  });
  await page.addInitScript((entries) => {
    window.projectFixtureEntries = entries;
    window.projectModuleReads = [];
    window.projectModuleResponses = 0;
    window.projectNativeWrites = [];
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        const request = JSON.parse(raw);
        const write =
          'rows' in request || 'contactDraft' in request || 'part' in request;
        if (write) window.projectNativeWrites.push(request);
        queueMicrotask(() =>
          this.onmessage?.({
            data: JSON.stringify({
              id: request.id,
              ok: !write,
              rows: [],
              syncConnected: window.clientAccessConnected === true,
              version: 0,
            }),
          }),
        );
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        const { url, version } = request;
        const entry = entries[url];
        if (request.remember) return;
        window.projectModuleReads.push({
          url,
          version,
          allowed: Boolean(entry),
        });
        queueMicrotask(() => {
          this.onmessage?.({
            data: JSON.stringify({
              url,
              options:
                version && entry?.version === version
                  ? { version, verified: entry.verified, unchanged: true }
                  : (entry ?? null),
            }),
          });
          window.projectModuleResponses++;
        });
      },
    };
  }, values);
  await page.goto(rootUrl);
  const active = page.locator('main.pv2-page:visible');
  const tabs = page.getByRole('navigation', { name: 'Project sections' });
  await active
    .getByRole('heading', { name: 'Courtyard house', exact: true })
    .waitFor();
  await active
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  await active
    .getByText('Excavate foundation trenches', { exact: true })
    .waitFor();
  await active
    .locator('.pv2-header-drawer > summary')
    .filter({ hasText: 'Share with client' })
    .click();
  assert.equal(
    await active.getByLabel('Client email').inputValue(),
    'homeowner@example.test',
  );
  assert.equal(await active.locator('#client-portal-access select').count(), 0);
  await active.getByLabel('Client email').fill('unsubmitted@example.test');
  const portal = active.locator('#client-portal-access');
  await portal
    .getByRole('button', { name: 'Share project', exact: true })
    .click();
  await portal
    .getByText(
      'Turn on Sync and connect to change client access. No request was sent.',
      { exact: true },
    )
    .waitFor();
  assert.equal(
    await portal.getByLabel('Client email').inputValue(),
    'unsubmitted@example.test',
  );
  assert.equal(
    await portal.getByRole('button', { name: 'Revoke access' }).count(),
    0,
  );
  assert.deepEqual(mutations, []);
  if (!offline) {
    const requests = [];
    await page.route(
      'https://local.test/api/mobile/client-access',
      async (route) => {
        const req = route.request();
        const command = req.postDataJSON();
        requests.push({
          command,
          scope: req.headers()['x-workspace-scope'],
          method: req.method(),
        });
        return route.fulfill({
          json: {
            ...command,
            ok: true,
            message: 'Fixture access confirmed',
            requestId: requests.length === 1 ? 'stale' : command.requestId,
          },
        });
      },
    );
    await page.evaluate(() => {
      window.clientAccessConnected = true;
    });
    const share = portal.getByRole('button', {
      name: 'Share project',
      exact: true,
    });
    const revoke = portal.getByRole('button', {
      name: 'Revoke access',
      exact: true,
    });
    await share.click();
    await portal
      .getByText(
        'Client access was not confirmed. Refresh the project before trying again.',
        { exact: true },
      )
      .waitFor();
    assert.equal(await revoke.count(), 0);
    assert.equal(requests.length, 1);
    await share.click();
    await revoke.click();
    await portal
      .getByRole('button', { name: 'Restore access', exact: true })
      .waitFor();
    assert.deepEqual(
      requests.map(({ command }) => command.active),
      [true, true, false],
    );
    assert.equal(
      new Set(requests.map(({ command }) => command.requestId)).size,
      3,
    );
    for (const { command, scope, method } of requests) {
      assert.equal(scope, 'fixture');
      assert.equal(method, 'POST');
      assert.equal(command.projectId, projectId);
      assert.equal(command.customerId, projectDetail.clientAccess.customerId);
      assert.equal(command.email, 'unsubmitted@example.test');
    }
    await page.evaluate(() => {
      window.clientAccessConnected = false;
    });
  }
  await page
    .getByRole('button', { name: 'Open navigation', exact: true })
    .click();
  const resumeBefore = await page.evaluate(() => {
    window.scrollTo({ top: 180, behavior: 'instant' });
    window.resumeInput = document.querySelector('#client-portal-access input');
    return {
      history: history.length,
      y: scrollY,
      replies: window.projectModuleResponses,
    };
  });
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('business-workspace-resume', {
        detail: {
          version: window.projectFixtureEntries[location.href].version,
        },
      }),
    ),
  );
  await page.waitForFunction(
    (count) => window.projectModuleResponses === count + 1,
    resumeBefore.replies,
  );
  assert.equal(
    await active.getByLabel('Client email').inputValue(),
    'unsubmitted@example.test',
  );
  assert.equal(
    await page
      .getByRole('button', { name: 'Open navigation', exact: true })
      .getAttribute('aria-expanded'),
    'true',
  );
  assert.deepEqual(
    await page.evaluate(() => ({
      sameInput:
        window.resumeInput ===
        document.querySelector('#client-portal-access input'),
      history: history.length,
      y: scrollY,
    })),
    { sameInput: true, history: resumeBefore.history, y: resumeBefore.y },
  );
  assert.equal(documents, 1, 'unchanged resume must not navigate a document');
  await page
    .getByRole('complementary', { name: 'Company navigation' })
    .getByRole('button', { name: 'Close navigation', exact: true })
    .click();
  await active
    .locator('.pv2-header-drawer > summary')
    .filter({ hasText: 'Share with client' })
    .click();

  const cases = [
    [
      'Materials',
      '/procurement',
      'Procurement & Materials',
      'PPC cement for foundation',
    ],
    ['Designs', '/designs', 'Designs & Plans', 'PLAN-042-REV2'],
    ['Agreement', '/documents', 'Project Documents', 'signed-agreement.pdf'],
    [
      'Payments & Expenses',
      '/payments',
      'Client Payment Transactions',
      'RECEIPT-042',
    ],
    [
      'Labour',
      '/labour',
      'Labour & Site Attendance',
      'Foundation trenches marked and checked',
    ],
    ['Team', '/team', 'Team & Access', 'Fixture site engineer'],
  ];
  for (const [label, path, title, record] of cases) {
    await tabs.getByRole('link', { name: label, exact: true }).click();
    await page.waitForURL(rootUrl + path);
    await active.getByRole('heading', { name: title, exact: true }).waitFor();
    const recordRegion =
      label === 'Team' ? active.locator('.pv2-team-list') : active;
    await recordRegion.getByText(record, { exact: true }).waitFor();
    assert.equal(
      await tabs
        .getByRole('link', { name: label, exact: true })
        .getAttribute('aria-current'),
      'page',
    );
    assert.equal(
      await active
        .getByRole('heading', { name: 'Courtyard house', exact: true })
        .count(),
      1,
    );
    assert.deepEqual(errors, []);
  }
  await page.goBack();
  await page.waitForURL(rootUrl + '/labour');
  await active.getByText('Evening gate secured', { exact: true }).waitFor();
  await page.goForward();
  await page.waitForURL(rootUrl + '/team');
  await active
    .locator('.pv2-team-list')
    .getByText('Fixture site engineer', { exact: true })
    .waitFor();
  await tabs.getByRole('link', { name: 'Milestones', exact: true }).click();
  await page.waitForURL(rootUrl);
  await active
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  const navigate = async (url) => {
    await page.evaluate((href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
      link.remove();
    }, url);
    await page.waitForURL(url);
  };
  for (const alias of ['/overview', '/milestones', '/timeline']) {
    await navigate(rootUrl + alias);
    await active
      .getByRole('heading', { name: 'Project milestones', exact: true })
      .waitFor();
    assert.equal(
      await tabs
        .getByRole('link', { name: 'Milestones', exact: true })
        .getAttribute('aria-current'),
      'page',
    );
  }
  await tabs.getByRole('link', { name: 'Team', exact: true }).click();
  await page.waitForURL(rootUrl + '/team');
  await active
    .getByText('＋ Add Project Team Member', { exact: true })
    .waitFor();
  const changedBefore = await page.evaluate((module) => {
    for (const [url, entry] of Object.entries(window.projectFixtureEntries)) {
      if (entry?.module !== module) continue;
      entry.version = '6'.repeat(64);
      entry.props.data.permissions.manage = false;
      entry.props.data.permissions.finance = false;
      entry.props.data.permissions.payments = false;
      entry.props.data.site.canManage = false;
      entry.props.data.site.role = 'viewer';
      entry.props.clientAccess = null;
      if (new URL(url).pathname.endsWith('/payments'))
        window.projectFixtureEntries[url] = null;
    }
    const before = {
      history: history.length,
      replies: window.projectModuleResponses,
    };
    window.dispatchEvent(
      new CustomEvent('business-workspace-resume', {
        detail: { version: '6'.repeat(64) },
      }),
    );
    return before;
  }, 'project-workspaces:' + projectId);
  await page.waitForFunction(
    (count) => window.projectModuleResponses === count + 1,
    changedBefore.replies,
  );
  assert.equal(
    await active
      .getByText('＋ Add Project Team Member', { exact: true })
      .count(),
    0,
  );
  await active
    .locator('.pv2-team-list')
    .getByText('Fixture site engineer', { exact: true })
    .waitFor();
  assert.equal(
    await tabs
      .getByRole('link', { name: 'Payments & Expenses', exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.locator('.pv2-project-tabs a[href$="/payments"]').count(),
    0,
    'old permission-bearing views must be removed, including hidden tabs',
  );
  assert.equal(
    await page.evaluate(() => history.length),
    changedBefore.history,
  );
  assert.equal(documents, 1, 'changed resume must not navigate a document');
  await tabs.getByRole('link', { name: 'Milestones', exact: true }).click();
  await page.waitForURL(rootUrl);
  await active
    .getByRole('heading', { name: 'Project milestones', exact: true })
    .waitFor();
  assert.equal(
    await tabs
      .getByRole('link', { name: 'Payments & Expenses', exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page.evaluate(() => window.projectModuleReads.at(-1).version ?? null),
    null,
    'a related view must request a new projection instead of keeping old permission props',
  );
  await navigate(privateUrl);
  await active
    .getByRole('heading', { name: 'Restricted payment project', exact: true })
    .waitFor();
  assert.equal(
    await tabs
      .getByRole('link', { name: 'Payments & Expenses', exact: true })
      .count(),
    0,
  );
  assert.doesNotMatch(await active.innerText(), /MUST-NOT-DISPLAY-RECEIPT/);
  assert.equal(
    documents,
    1,
    'authorized project navigation must keep one document',
  );
  assert.ok(
    mediaRequests.length > 0,
    'shared next/image adapter keeps the native media URL',
  );
  assert.deepEqual(await page.evaluate(() => window.projectNativeWrites), []);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);

  const reads = await page.evaluate(() => window.projectModuleReads);
  for (const [, path] of cases)
    assert.ok(
      reads.some((read) => read.url === rootUrl + path && read.allowed),
      path,
    );
  // Exercise a denied bridge result, not only the absence of a navigation tab.
  await navigate(privateUrl + '/payments');
  await page
    .getByRole('heading', { name: 'Project access unavailable' })
    .waitFor();
  assert.equal(deniedDocuments, 1);
  assert.equal(await page.locator('.pv2-view').count(), 0);
  assert.doesNotMatch(
    await page.locator('body').innerText(),
    /RECEIPT-042|MUST-NOT-DISPLAY-RECEIPT/,
  );

  // Independently exercise the real shared view's defense against a poisoned
  // false-permission payload. This is a renderer test, not a native grant test.
  const guarded = await context.newPage();
  guarded.setDefaultTimeout(5000);
  let guardedDocuments = 0;
  guarded.on('pageerror', (error) => errors.push(error.message));
  await guarded.route('**/*', (route) => {
    if (route.request().url() === privateUrl + '/payments') {
      guardedDocuments++;
      return route.fulfill({
        contentType: 'text/html',
        body: html(options(privateProjectDetail, privateUrl + '/payments')),
      });
    }
    return assets(route);
  });
  await guarded.addInitScript(() => {
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (request.remember) return;
        queueMicrotask(() =>
          this.onmessage?.({
            data: JSON.stringify({ url: request.url, options: null }),
          }),
        );
      },
    };
  });
  await guarded.goto(privateUrl + '/payments');
  await guarded
    .getByRole('heading', { name: 'Finance permission required' })
    .waitFor();
  assert.doesNotMatch(
    await guarded.locator('body').innerText(),
    /MUST-NOT-DISPLAY-RECEIPT|Client Payment Transactions/,
  );
  assert.equal(
    await guarded
      .getByRole('navigation', { name: 'Project sections' })
      .getByRole('link', { name: 'Payments & Expenses', exact: true })
      .count(),
    0,
  );
  const deniedHistory = await guarded.evaluate(() => history.length);
  await guarded.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('business-workspace-resume', {
        detail: { version: '5'.repeat(64) },
      }),
    ),
  );
  await guarded
    .getByRole('button', { name: 'Refresh access', exact: true })
    .waitFor();
  assert.equal(await guarded.locator('.pv2-page').count(), 0);
  assert.equal(await guarded.evaluate(() => history.length), deniedHistory);
  assert.equal(
    guardedDocuments,
    1,
    'denied resume must lock without a new document',
  );
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  console.log(
    offline ? 'offline' : 'online',
    'shared project sections, aliases and Back with one document; unchanged/changed/denied resume; denied payment route and renderer guard',
  );
  // Use fresh renderers and only the saved row snapshot between openings.
  const openDraftPage = async (rows) => {
    const editor = await context.newPage();
    editor.setDefaultTimeout(8000);
    editor.on('pageerror', (error) => errors.push(error.message));
    const detail = structuredClone(projectDetail);
    detail.data.flow.curing = {
      canRecord: true,
      canPlan: true,
      supervisor: true,
      missedTotal: 0,
      plans: [],
      rounds: [],
    };
    await editor.route('**/*', (route) =>
      route.request().url() === rootUrl && route.request().method() === 'GET'
        ? route.fulfill({
            contentType: 'text/html',
            body: html(options(detail, rootUrl)),
          })
        : assets(route),
    );
    await editor.addInitScript((saved) => {
      window.siteRows = saved;
      let version = 0;
      window.BusinessEditorStore = {
        onmessage: null,
        postMessage(raw) {
          const request = JSON.parse(raw);
          const valid =
            request.owner === 'fixture' &&
            (!request.rows ||
              (request.version === version &&
                request.generation === 'site-generation'));
          if (valid && request.rows) {
            window.siteRows = request.rows;
            version++;
          }
          queueMicrotask(() =>
            this.onmessage?.({
              data: JSON.stringify({
                id: request.id,
                ok: valid,
                rows: window.siteRows,
                version,
                generation: 'site-generation',
                syncConnected: false,
              }),
            }),
          );
        },
      };
    }, rows);
    await editor.goto(rootUrl);
    await editor
      .getByText('Set up daily curing rounds', { exact: true })
      .click();
    await editor.locator('.pmt-curing input[name=title]:enabled').waitFor();
    return editor;
  };
  const first = await openDraftPage([]);
  await first.locator('.pmt-curing input[name=title]').fill('  Slab wet  ');
  await first
    .locator('.pmt-curing')
    .getByText('Draft saved on phone.', { exact: true })
    .waitFor();
  const saved = await first.evaluate(() => window.siteRows);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].state, 'draft');
  assert.equal(saved[0].input.values.title, '  Slab wet  ');
  await first.close();
  const second = await openDraftPage(saved);
  assert.equal(
    await second.locator('.pmt-curing input[name=title]').inputValue(),
    '  Slab wet  ',
  );
  await second
    .locator('.pmt-curing input[name=spec_reference]')
    .fill('BOQ clause 7');
  await second
    .getByRole('button', { name: 'Start daily curing routine', exact: true })
    .click();
  await second
    .getByText('Saved on phone. Pending sync and server confirmation.', {
      exact: true,
    })
    .waitFor();
  const queued = await second.evaluate(() => window.siteRows);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].key, saved[0].key);
  assert.equal(queued[0].state, 'pending');
  assert.equal(queued[0].input.values.spec_reference, 'BOQ clause 7');
  assert.equal(queued[0].input.localPreparation, undefined);
  await second.close();
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  await guarded.close();
  await page.close();
}
