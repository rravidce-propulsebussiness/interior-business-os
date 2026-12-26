// Real React + IndexedDB regressions for record navigation, failed switches and late device actions.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

let browser;
let server;
let origin;
before(async () => {
  const directory = fileURLToPath(new URL('../', import.meta.url));
  const stubs = {
    'react-native': `import React from 'react'; export const View=({children})=>React.createElement('div',null,children); export const AppState={addEventListener:()=>({remove(){}})};`,
    'expo-network': `export const useNetworkState=()=>({isConnected:true,isInternetReachable:true});`,
    '../auth/client': `
      export const createLeadReadV2Transport=()=>({async load(){throw Error('Staging admission is unavailable in this fixture-only lifecycle suite');}});
      export const createProjectGateAdmissionTransport=()=>{throw Error('Project gate admission is outside this fixture-only lifecycle suite');};
    `,
    './demo-workspace': `export const demoScopes=[{userId:'fixture-user-a',organizationId:'fixture-org-a'},{userId:'fixture-user-b',organizationId:'fixture-org-b'}]; export async function seedDemoWorkspace(store){if(await store.getCursor())return;await store.applyChangeBatch({scope:store.scope,expectedCursor:null,nextCursor:'c1',changes:['first','second'].map(id=>({kind:'upsert',module:'leads',id,revision:1,data:{name:id==='first'?'First private name':'Second private name',privateField:id}}))});}`,
    './components': `import React from 'react'; export const ui={row:{}};export const Button=({title,onPress,disabled,busy})=>React.createElement('button',{onClick:onPress,disabled:disabled||busy},title);export const Notice=({children})=>React.createElement('p',null,children);`,
    '../domain/calculators': `export const serializableData=value=>JSON.parse(JSON.stringify(value));`,
  };
  const result = await build({
    absWorkingDir: directory,
    write: false,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
    resolveExtensions: [
      '.web.tsx',
      '.tsx',
      '.web.ts',
      '.ts',
      '.mjs',
      '.js',
      '.json',
    ],
    stdin: {
      loader: 'tsx',
      resolveDir: directory,
      contents: `
      import React,{useLayoutEffect,useState} from 'react';
      import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
      import {WorkspaceProvider,useWorkspace} from './data/WorkspaceProvider';
      import {useWorkspaceSearch} from './data/use-workspace-search';
      import {useDraft} from './data/use-draft';import {DocumentActions} from './ui/DocumentActions';
      import {DraftRecovery} from './ui/DraftRecovery';import {openWorkspaceStore} from './data/workspace-store.web';
      window.fixture={renders:[],popupWrites:[],popupClosed:0};
      window.fixture.openOther=()=>openWorkspaceStore({scope:{userId:'fixture-user-a',organizationId:'fixture-org-a'},access:{kind:'fixture'}});
      window.open=()=>({opener:null,document:{open(){},close(){},write(value){window.fixture.popupWrites.push(value);}},focus(){},print(){},close(){window.fixture.popupClosed++;}});
      function Probe(){const context=useWorkspace();const[id,setId]=useState('first');const draft=useDraft('leads',id,{name:'',privateField:''});
        window.fixture.context=context;window.fixture.draft=draft;
        window.fixture.query=useWorkspaceSearch(id);
        window.fixture.changeId=(value)=>flushSync(()=>setId(value));
        window.fixture.update=(patch)=>flushSync(()=>draft.update(patch));
        useLayoutEffect(()=>{window.fixture.renders.push({id,ready:draft.ready,status:draft.status,data:JSON.parse(JSON.stringify(draft.data))});});
        return <><output id="state">{JSON.stringify({id,account:context.account,ready:draft.ready,status:draft.status,data:draft.data,switching:context.switching,error:context.error})}</output><DraftRecovery draft={draft}/><DocumentActions disabled={!draft.ready} document={{title:String(draft.data.name),sections:[]}}/></>;}
      createRoot(document.getElementById('root')).render(<WorkspaceProvider><Probe/></WorkspaceProvider>);
    `,
    },
    plugins: [
      {
        name: 'fixture-platform-io',
        setup(builder) {
          builder.onResolve(
            {
              filter:
                /^(react-native|expo-network|\.\.\/auth\/client|\.\/demo-workspace|\.\/components|\.\.\/domain\/calculators)$/,
            },
            ({ path }) => ({ path, namespace: 'fixture' }),
          );
          builder.onLoad(
            { filter: /.*/, namespace: 'fixture' },
            ({ path }) => ({
              contents: stubs[path],
              loader: 'js',
              resolveDir: directory,
            }),
          );
        },
      },
    ],
  });
  const script = result.outputFiles[0].text;
  server = createServer((request, response) => {
    response.writeHead(200, {
      'Content-Type':
        request.url === '/fixture.js' ? 'text/javascript' : 'text/html',
    });
    response.end(
      request.url === '/fixture.js'
        ? script
        : '<!doctype html><div id="root"></div><script src="/fixture.js"></script>',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.BUSINESS_OS_BROWSER_EXECUTABLE,
    headless: true,
    args: ['--no-sandbox'],
  });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});
async function fixture(t) {
  const context = await browser.newContext();
  t.after(() => context.close());
  await context.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(origin + '/')
      ? route.continue()
      : route.abort(),
  );
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => window.fixture?.draft?.ready);
  return page;
}

test('record navigation never exposes the old document or accepts its late save status', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const { fixture } = window;
    const store = fixture.context.store;
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    const read = store.getDraftState.bind(store);
    crypto.subtle.encrypt = (...args) => {
      if (new TextDecoder().decode(args[2]).includes('First edited name')) {
        return new Promise((resolve) => {
          fixture.releaseSave = () => {
            crypto.subtle.encrypt = encrypt;
            resolve(encrypt(...args));
          };
        });
      }
      return encrypt(...args);
    };
    store.getDraftState = (...args) =>
      args[1] === 'second'
        ? new Promise((resolve) => {
            fixture.releaseRead = () => resolve(read(...args));
          })
        : read(...args);
    fixture.update({ name: 'First edited name' });
    fixture.changeId('second');
  });
  await page.waitForFunction(
    () => !!window.fixture.releaseRead && !!window.fixture.releaseSave,
  );
  await page.evaluate(() => window.fixture.releaseSave());
  await page.waitForTimeout(50);
  const interim = await page.evaluate(() => ({
    current: JSON.parse(document.getElementById('state').textContent),
    renders: window.fixture.renders.filter((render) => render.id === 'second'),
  }));
  assert.equal(interim.current.status, 'loading');
  assert.ok(
    interim.renders.every(
      (render) => render.data.privateField !== 'first' && !render.ready,
    ),
  );
  await page.evaluate(() => window.fixture.releaseRead());
  await page.waitForFunction(() => window.fixture.draft.ready);
  assert.equal(
    await page.evaluate(() => window.fixture.draft.data.name),
    'Second private name',
  );
});

test('a settled failed write blocks switching and preserves the mounted unsaved form until retry', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    window.fixture.restorePut = () => {
      IDBObjectStore.prototype.put = original;
    };
    IDBObjectStore.prototype.put = function (value, key) {
      const request = original.call(this, value, key);
      if (this.name === 'rows' && value.kind === 'draft')
        queueMicrotask(() => {
          try {
            this.transaction.abort();
          } catch {}
        });
      return request;
    };
    window.fixture.update({ name: 'Important unsaved field' });
  });
  await page.waitForFunction(() => window.fixture.draft.status === 'error');
  await page.evaluate(async () => {
    try {
      await window.fixture.context.switchAccount();
    } catch {}
  });
  await page.waitForFunction(() => !window.fixture.context.switching);
  const retained = await page.evaluate(() => ({
    account: window.fixture.context.account,
    data: window.fixture.draft.data,
    status: window.fixture.draft.status,
    ready: window.fixture.draft.ready,
    storeOpen: !!window.fixture.context.store,
  }));
  assert.deepEqual(retained, {
    account: 0,
    data: { name: 'Important unsaved field', privateField: 'first' },
    status: 'error',
    ready: true,
    storeOpen: true,
  });
  await page.evaluate(() => {
    window.fixture.restorePut();
    window.fixture.update({ name: 'Retry saved field' });
  });
  await page.waitForFunction(() => window.fixture.draft.status === 'saved');
  await page.evaluate(() => window.fixture.context.switchAccount());
  await page.waitForFunction(
    () => window.fixture.context.account === 1 && window.fixture.draft.ready,
  );
  assert.equal(
    await page.evaluate(() => window.fixture.draft.data.name),
    'First private name',
  );
});

test('print content is not exported after an account switch starts during its persistence wait', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const { fixture } = window;
    const original = fixture.context.store.flush.bind(fixture.context.store);
    const barrier = new Promise((resolve) => {
      fixture.releaseFlush = resolve;
    });
    fixture.context.store.flush = async () => {
      await barrier;
      await original();
    };
  });
  await page.getByRole('button', { name: 'Print draft / save PDF' }).click();
  await page.evaluate(() => {
    window.fixture.switching = window.fixture.context.switchAccount();
  });
  await page.waitForFunction(() => window.fixture.context.switching);
  await page.evaluate(() => window.fixture.releaseFlush());
  await page.evaluate(() => window.fixture.switching);
  await page.waitForFunction(
    () => window.fixture.context.account === 1 && window.fixture.draft.ready,
  );
  assert.deepEqual(
    await page.evaluate(() => ({
      writes: window.fixture.popupWrites,
      closed: window.fixture.popupClosed,
    })),
    { writes: [], closed: 1 },
  );
});

test('a conflicting editor keeps raw input until explicit reload and can edit the new saved revision', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    const other = await window.fixture.openOther();
    await other.saveDraft(
      'leads',
      'first',
      { name: 'Other editor saved', privateField: 'first' },
      null,
    );
    await other.close();
    window.fixture.update({
      name: 'My unsaved raw input',
      amount: '0.',
      quantity: '-',
    });
  });
  await page.waitForFunction(
    () =>
      window.fixture.draft.status === 'error' && window.fixture.draft.conflict,
  );
  assert.equal(
    await page
      .getByRole('button', { name: 'Retry saving my input' })
      .isDisabled(),
    true,
  );
  assert.equal(
    await page.evaluate(() => window.fixture.draft.data.name),
    'My unsaved raw input',
  );
  assert.equal(
    await page.evaluate(async () => {
      try {
        await window.fixture.context.store.flush();
        return false;
      } catch {
        return true;
      }
    }),
    true,
  );
  await page
    .getByRole('button', {
      name: 'Discard my unsaved edits and reload saved draft',
    })
    .click();
  assert.equal(await page.evaluate(() => window.fixture.draft.status), 'error');
  await page.getByRole('button', { name: 'Confirm discard' }).click();
  await page.waitForFunction(() => window.fixture.draft.status === 'saved');
  assert.equal(
    await page.evaluate(() => window.fixture.draft.data.name),
    'Other editor saved',
  );
  await page.evaluate(() =>
    window.fixture.update({ amount: '.', quantity: '-' }),
  );
  await page.waitForFunction(() => window.fixture.draft.status === 'saved');
  const draft = await page.evaluate(async () => {
    await window.fixture.context.store.flush();
    return window.fixture.context.store.getDraft('leads', 'first');
  });
  assert.equal(draft.revision, 2);
  assert.equal(draft.data.amount, '.');
  assert.equal(draft.data.quantity, '-');
});

test('failed raw input survives leaving and reopening the same form within its scope', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    window.fixture.restorePut = () => {
      IDBObjectStore.prototype.put = original;
    };
    IDBObjectStore.prototype.put = function (value, key) {
      const request = original.call(this, value, key);
      if (this.name === 'rows' && value.kind === 'draft')
        queueMicrotask(() => {
          try {
            this.transaction.abort();
          } catch {}
        });
      return request;
    };
    window.fixture.update({
      name: 'Recover after route change',
      amount: '-',
      quantity: '',
    });
  });
  await page.waitForFunction(() => window.fixture.draft.status === 'error');
  await page.evaluate(() => window.fixture.changeId('second'));
  await page.waitForFunction(
    () =>
      window.fixture.draft.ready &&
      window.fixture.draft.data.privateField === 'second',
  );
  await page.evaluate(() => window.fixture.changeId('first'));
  await page.waitForFunction(
    () => window.fixture.draft.ready && window.fixture.draft.status === 'error',
  );
  assert.deepEqual(await page.evaluate(() => window.fixture.draft.data), {
    name: 'Recover after route change',
    privateField: 'first',
    amount: '-',
    quantity: '',
  });
  await page.evaluate(() => window.fixture.restorePut());
  await page.getByRole('button', { name: 'Retry saving my input' }).click();
  await page.waitForFunction(() => window.fixture.draft.status === 'saved');
  const stored = await page.evaluate(() =>
    window.fixture.context.store.getDraft('leads', 'first'),
  );
  assert.equal(stored.revision, 1);
  assert.equal(stored.data.name, 'Recover after route change');
});

test('reload cancelled by a failed account switch leaves the raw input editable for recovery', async (t) => {
  const page = await fixture(t);
  await page.evaluate(async () => {
    const other = await window.fixture.openOther();
    await other.saveDraft(
      'leads',
      'first',
      { name: 'Newer saved draft', privateField: 'first' },
      null,
    );
    await other.close();
    window.fixture.update({ name: 'My conflicting input', amount: '-' });
  });
  await page.waitForFunction(() => window.fixture.draft.conflict);
  await page.evaluate(() => {
    const store = window.fixture.context.store;
    const read = store.getDraftState.bind(store);
    const flush = store.flush.bind(store);
    store.getDraftState = (...args) =>
      new Promise((resolve) => {
        window.fixture.releaseReload = () => {
          store.getDraftState = read;
          resolve(read(...args));
        };
      });
    store.flush = () =>
      new Promise((resolve, reject) => {
        window.fixture.releaseSwitch = () => {
          store.flush = flush;
          flush().then(resolve, reject);
        };
      });
    window.fixture.reloading = window.fixture.draft.reloadSaved();
  });
  await page.waitForFunction(() => !!window.fixture.releaseReload);
  await page.evaluate(() => {
    window.fixture.switchingResult = window.fixture.context
      .switchAccount()
      .catch(() => undefined);
  });
  await page.waitForFunction(
    () => !!window.fixture.releaseSwitch && window.fixture.context.switching,
  );
  await page.evaluate(async () => {
    window.fixture.releaseReload();
    await window.fixture.reloading;
  });
  await page.evaluate(async () => {
    window.fixture.releaseSwitch();
    await window.fixture.switchingResult;
  });
  await page.waitForFunction(
    () => window.fixture.draft.ready && window.fixture.draft.status === 'error',
  );
  assert.equal(await page.evaluate(() => window.fixture.context.account), 0);
  assert.equal(
    await page.evaluate(() => window.fixture.draft.data.name),
    'My conflicting input',
  );
  await page
    .getByRole('button', {
      name: 'Discard my unsaved edits and reload saved draft',
    })
    .click();
  assert.equal(await page.evaluate(() => window.fixture.draft.status), 'error');
  await page.getByRole('button', { name: 'Confirm discard' }).click();
  await page.waitForFunction(() => window.fixture.draft.status === 'saved');
  assert.equal(
    await page.evaluate(() => window.fixture.draft.data.name),
    'Newer saved draft',
  );
});

test('first draft read resumes after a failed switch to another account', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const { fixture } = window;
    const store = fixture.context.store;
    const read = store.getDraftState.bind(store);
    const flush = store.flush.bind(store);
    store.getDraftState = (...args) =>
      new Promise((resolve) => {
        store.getDraftState = read;
        fixture.finishRead = async () => resolve(await read(...args));
      });
    store.flush = () =>
      new Promise((_, reject) => {
        fixture.failSwitch = () => {
          store.flush = flush;
          reject(new Error('fixture drain failed'));
        };
      });
    fixture.changeId('interrupted');
  });
  await page.waitForFunction(() => !!window.fixture.finishRead);
  await page.evaluate(() => {
    window.fixture.result = window.fixture.context
      .switchAccount()
      .catch(() => undefined);
  });
  await page.waitForFunction(
    () => window.fixture.context.switching && !!window.fixture.failSwitch,
  );
  await page.evaluate(() => window.fixture.finishRead());
  await page.evaluate(async () => {
    window.fixture.failSwitch();
    await window.fixture.result;
  });
  await page.waitForFunction(() => window.fixture.draft.ready);
  assert.equal(await page.evaluate(() => window.fixture.context.account), 0);
  await page.evaluate(() => window.fixture.update({ name: 'Restored' }));
  await page.waitForFunction(() => window.fixture.draft.status === 'saved');
  assert.equal(
    await page.evaluate(() => window.fixture.draft.data.name),
    'Restored',
  );
});

test('search text and pagination stay in the same register and owner', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => window.fixture.query.setSearch('private search'));
  await page.waitForFunction(
    () => window.fixture.query.search === 'private search',
  );
  await page.evaluate(() => window.fixture.query.setOffset(25));
  await page.waitForFunction(() => window.fixture.query.offset === 25);
  const query = () =>
    page.evaluate(() => {
      const { search, offset } = window.fixture.query;
      return { search, offset };
    });
  await page.evaluate(() => window.fixture.changeId('second'));
  assert.deepEqual(await query(), { search: '', offset: 0 });
  await page.evaluate(() => window.fixture.query.setSearch('other search'));
  await page.waitForFunction(
    () => window.fixture.query.search === 'other search',
  );
  await page.evaluate(() => window.fixture.context.switchAccount());
  await page.waitForFunction(() => window.fixture.context.account === 1);
  assert.deepEqual(await query(), { search: '', offset: 0 });
});
