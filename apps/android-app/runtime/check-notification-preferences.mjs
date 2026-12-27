import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function checkNotificationPreferences({ context, dir, shell }) {
  const page = await context.newPage();
  const url = 'https://local.test/dashboard/settings?tab=preferences';
  const owner =
    '11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222';
  const options = {
    module: 'settings',
    version: 'a'.repeat(64),
    verified: Date.now(),
    persistViews: true,
    shell: { ...shell, currentHref: '/dashboard/settings' },
    props: {
      organizationId: owner.split(':')[1],
      sections: [
        {
          id: 'business',
          title: 'Business',
          cards: [
            {
              id: 'notifications',
              title: 'Notifications',
              href: '/dashboard/notifications/preferences',
            },
          ],
        },
      ],
      preferences: {
        currency: 'INR',
        timeZone: 'Asia/Kolkata',
        status: 'active',
        connected: true,
      },
      notificationSettings: {
        owner,
        configuration: { email: false },
        version: 2,
      },
    },
  };
  const store = {
    rows: [],
    generation: 'phone-preferences',
    version: 1,
    syncConnected: false,
  };
  const writes = [];
  await page.exposeFunction('preferencesStore', (request) => {
    assert.equal(request.owner, owner);
    if (request.rows) {
      assert.equal(request.generation, store.generation);
      assert.equal(request.version, store.version);
      store.rows = request.rows;
      store.version++;
    }
    return { id: request.id, ok: true, ...store };
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .preferencesStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = { onmessage: null, postMessage() {} };
  });
  await page.route('**/*', async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (req.method() === 'POST') {
      writes.push(u.pathname);
      if (u.pathname !== '/api/mobile/editor') return route.abort();
      const data = req.postDataJSON();
      return route.fulfill({
        json: {
          ok: true,
          owner,
          version: 3,
          configuration: data.input.configuration,
          submissionId: data.submissionId,
        },
      });
    }
    if (u.href === url)
      return route.fulfill({
        contentType: 'text/html',
        body:
          '<div id="workspace" data-editor-owner="' +
          owner +
          '"></div><script id="options" type="application/json">' +
          JSON.stringify(options) +
          '</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>',
      });
    if (/^\/workspace\.(js|css)$/.test(u.pathname))
      return route.fulfill({
        body: await readFile(new URL(u.pathname.slice(1), dir)),
        contentType: u.pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
      });
    return route.abort();
  });
  try {
    await page.goto(url);
    const email = page.getByRole('checkbox', { name: 'Email notifications' });
    await email.check();
    await page.getByText(/Phone copy saved/).waitFor();
    assert.equal(store.rows[0].input.configuration.email, true);
    await page.reload();
    await email.waitFor();
    assert.equal(await email.isChecked(), true);
    const submit = page.getByRole('button', { name: 'Save preferences' });
    await submit.click();
    await page.getByText(/Turn on Sync and connect, then save again/).waitFor();
    assert.deepEqual(writes, []);
    store.syncConnected = true;
    await submit.click();
    await page.getByText('Preferences saved.', { exact: true }).waitFor();
    assert.deepEqual(writes, ['/api/mobile/editor']);
    assert.equal(store.rows[0].input.confirmed, true);
  } finally {
    await page.close();
  }
}
