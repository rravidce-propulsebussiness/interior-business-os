import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

// Exercise the real shell and inbox without an authenticated tenant or live messages.
let script: string;
let css: string;
test.beforeAll(async () => {
  const app = resolve('apps/business-app');
  const bundle = await build({
    stdin: {
      resolveDir: app,
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import { OwnerShell } from './src/app/dashboard/owner-shell';
        import {RoleLines} from './src/app/dashboard/whatsapp/role-lines';
        import { WhatsAppHub } from './src/app/dashboard/whatsapp/hub';
        const navigation = [
          { href: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
          { href: '/dashboard/whatsapp', label: 'WhatsApp', icon: 'message' }
        ];
        const manager=location.search!=='?staff';
        const lines=[{id:'test', phone:'+123456789', name:'Example', status:'connected'},{id:'second', phone:'+198765432', name:'Other', status:'connected'}];
        createRoot(document.body).render(
          <OwnerShell companyName="Example" accountLabel="Owner" accountEmail=""
            navigation={navigation} currentHref="/dashboard/whatsapp" search="">
            <main id="main-content">
              <WhatsAppHub cacheScope="test" canManage
                canManageAccounts={manager}
                settingsPanel={manager?<><button>Connect account</button><RoleLines org="company" roles={[{id:'sales',name:'Sales',line:null}]} lines={lines}/></>:null}
                connections={manager?lines:lines.slice(0,1)} />
            </main>
          </OwnerShell>
        );
      `,
    },
    bundle: true,
    jsx: 'automatic',
    tsconfig: resolve(app, 'tsconfig.json'),
    write: false,
    outdir: 'out',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'isolated-workspace',
        setup(builder) {
          builder.onResolve(
            {
              filter:
                /^(@business-os\/auth\/actions|@\/lib\/realtime-refresh|next\/navigation|next\/link|\.\/lead-brochure-automation)$/,
            },
            ({ path }) => ({ path, namespace: 'mock' }),
          );
          builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
            contents:
              "export const useRouter=()=>({refresh(){}}), LeadBrochureAutomationPanel=()=>null, signOut=()=>{}, useRealtimeRefresh=()=>{}; export default 'a';",
          }));
        },
      },
    ],
  });
  script = bundle.outputFiles.find((file) => file.path.endsWith('.js'))!.text;
  css = bundle.outputFiles.find((file) => file.path.endsWith('.css'))!.text;
});

test.beforeEach(async ({ page }, info) => {
  const rows = Array.from({ length: 24 }, (_, i) => ({
    id: String(i),
    name: 'Customer ' + i,
    wa_id: String(10000 + i),
    last_message: 'Example message',
    last_message_at: '2026-01-01T12:00:00Z',
    last_status: 'sent',
    last_direction: 'outbound',
  }));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().isNavigationRequest()) {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body></body>',
      });
    }
    if (url.searchParams.get('section') === 'thread') {
      const contact = rows.find(
        (row) => row.wa_id === url.searchParams.get('waId'),
      );
      return route.fulfill({
        json: {
          contact,
          rows: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              type: 'text',
              body: 'A sample question',
              direction: 'inbound',
              status: 'read',
              occurred_at: '2026-01-01T12:00:00Z',
            },
          ],
        },
      });
    }
    const search = url.searchParams.get('search') || '';
    return route.fulfill({
      json: {
        configured: true,
        rows: rows.filter((row) => row.name.includes(search)),
        total: rows.length,
      },
    });
  });
  await page.goto(
    '/dashboard/whatsapp' + (info.title.startsWith('staff') ? '?staff' : ''),
  );
  await page.addStyleTag({
    content:
      '*,*::before,*::after{box-sizing:border-box}body,h3,p{margin:0;font-family:Arial,sans-serif}.sr-only,.hidden{display:none}.flex{display:flex}.relative{position:relative}' +
      css,
  });
  await page.addScriptTag({ content: script });
  await expect(page.locator('.wa-chat-row').first()).toBeVisible();
});

test('desktop chat switching keeps the workspace menu, recipient and drafts separate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await expect(page.locator('.wa-thread-placeholder')).toBeVisible();
  await page
    .locator('.owner-sidebar')
    .getByRole('link', { name: 'Dashboard', exact: true })
    .click({ trial: true });
  const chats = page.locator('.wa-chat-row');
  await chats.first().click();
  const reply = page.locator('#whatsapp-reply');
  await reply.fill('Draft for first customer');
  await page.getByLabel('Search conversations').fill('Customer 2');
  await expect(chats.first()).toContainText('Customer 2');
  await expect(reply).toHaveValue('Draft for first customer');
  await chats.first().click();
  await expect(page.locator('.wa-thread-who')).toContainText('Customer 2');
  await expect(reply).toHaveValue('');
  await page.getByLabel('Search conversations').clear();
  await expect(chats.first()).toContainText('Customer 0');
  await chats.first().click();
  await expect(reply).toHaveValue('Draft for first customer');
  for (const width of [760, 1024, 1200, 1280, 1920]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(page.getByLabel('More WhatsApp tools')).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByLabel('Start a new chat')).toBeInViewport({
      ratio: 1,
    });
    const list = (await page.locator('.wa-conversation-panel').boundingBox())!;
    const thread = (await page.locator('.wa-thread-column').boundingBox())!;
    expect(list.x + list.width).toBeLessThanOrEqual(thread.x + 1);
    expect(thread.x + thread.width).toBeCloseTo(width, 0);
    await expect(reply).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel('Back to chats')).toBeHidden();
    await page.locator('.wa-thread-who').click();
    await page.getByLabel('Close contact info').click();
  }
});

test('phone shows one pane and can return to the company menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(page.locator('.wa-thread-column')).toBeHidden();
  await page.locator('.wa-chat-row').first().click();
  await expect(page.locator('.wa-conversation-panel')).toBeHidden();
  await expect(page.locator('#whatsapp-reply')).toBeInViewport();
  await page.locator('.wa-thread-who').click();
  await page.getByLabel('Close contact info').click();
  await page.getByLabel('Back to chats').click();
  await expect(page.locator('.wa-conversation-panel')).toBeVisible();
  await page.getByLabel('Open navigation').click();
  await page
    .locator('.owner-sidebar')
    .getByRole('link', { name: 'Dashboard', exact: true })
    .click({ trial: true });
});

test('filters recover, menus dismiss and quotes stay with the selected customer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 680 });
  await page.getByLabel('More WhatsApp tools').click();
  await expect(page.getByRole('menuitem', { name: 'Contacts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.wa-tools-menu')).toBeHidden();
  await page.getByRole('button', { name: 'Unread', exact: true }).click();
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  const chats = page.locator('.wa-chat-row');
  await chats.first().click();
  await page.getByLabel('Labels for this chat').click();
  await expect(page.locator('.wa-label-menu')).toBeVisible();
  await page.locator('#whatsapp-reply').click();
  await expect(page.locator('.wa-label-menu')).toBeHidden();
  await page.getByLabel('Reply to this message').focus();
  await page.keyboard.press('Enter');
  const quote = page.locator('.wa-composer .wa-quote');
  await expect(quote).toContainText('A sample question');
  await chats.nth(1).click();
  await expect(quote).toBeHidden();
  await chats.first().click();
  await expect(quote).toContainText('A sample question');
});

test('owner can switch lines and save one number for a role', async ({
  page,
}) => {
  await page
    .getByRole('button', { name: 'Switch account', exact: true })
    .click();
  const picker = page.getByRole('dialog', { name: 'Switch account' });
  await expect(picker).toBeVisible();
  await picker.getByText('Other').click();
  await expect(page.locator('.wa-business-name')).toContainText('Other');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByText('Team access', { exact: false }).first().click();
  await page.getByLabel('Sales').selectOption('second');
  await page.route('**/api/whatsapp/access', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      org: 'company',
      role: 'sales',
      line: 'second',
    });
    await route.fulfill({ json: { saved: true } });
  });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect(
    await page
      .locator('.wa-preferences')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});
test('staff have no account switch, signup, team access or SIP controls', async ({
  page,
}) => {
  await expect(page.locator('.wa-shared-line')).toHaveText('+123456789');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByText('Shared inbox')).toBeVisible();
  await expect(
    page.getByText(
      /Switch account|Connect account|Team access|SIP password|Other/,
    ),
  ).toHaveCount(0);
});
