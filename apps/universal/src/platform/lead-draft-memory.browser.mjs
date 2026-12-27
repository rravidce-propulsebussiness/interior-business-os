// Real React + encrypted IndexedDB with synthetic, explicitly scoped admissions.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

let browser;
let server;
let origin;
before(async () => {
  const directory = fileURLToPath(new URL('../', import.meta.url));
  const result = await build({
    absWorkingDir: directory,
    write: false,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"development"' },
    stdin: {
      loader: 'tsx',
      resolveDir: directory,
      contents: `
        import React,{useLayoutEffect,useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import {flushSync} from 'react-dom';
        import {useDraft} from './data/use-draft';
        import {openWorkspaceStore} from './data/workspace-store.web';
        import {admitLeadDraft} from './data/lead-draft-admission';
        import {fixtureId,syntheticEdit,syntheticReadParent} from './data/lead-draft-test-fixture.mjs';
        const f=window.fixture={};
        (async()=>{
          f.read=syntheticReadParent();
          f.store=await openWorkspaceStore(f.read.options);
          f.read.install(f.store);
          f.id=fixtureId(11);
          f.attach=()=>{
            const edit=syntheticEdit(f.read.parent);
            return {...edit,handle:admitLeadDraft(f.store,f.read.parent,edit.edit)};
          };
          f.first=f.attach();
          f.saved={name:'Saved private name',phone:'+91 123',location:'Saved location',notes:'Saved private notes'};
          await f.store.saveDraft('leads',f.id,f.saved,null);
          f.context={store:f.store,switching:false,isCurrentScope:store=>store===f.store&&store.isActive()};
          const create=f.store.createDraftEditor.bind(f.store);
          f.store.createDraftEditor=(...args)=>{const editor=create(...args);f.lastEditor=editor;return editor;};
          function Probe({admission,defaults}){
            const draft=useDraft('leads',f.id,defaults,admission);
            f.draft=draft;
            f.update=patch=>flushSync(()=>draft.update(patch));
            useLayoutEffect(()=>()=>{if(f.draft===draft)f.draft=null;},[draft]);
            return <output id="state">{JSON.stringify({data:draft.data,status:draft.status,ready:draft.ready,accessEnded:draft.accessEnded,hasUnsavedInput:draft.hasUnsavedInput,error:draft.error})}</output>;
          }
          function Host(){
            const[shown,setShown]=useState(true);
            const[admission,setAdmission]=useState(f.first.handle);
            const[defaults,setDefaults]=useState({name:'Private baseline fallback',phone:'+91 private',location:'Private location',notes:'Private baseline notes'});
            const[,render]=useState(0);
            useLayoutEffect(()=>f.store.subscribe(()=>render(n=>n+1)),[]);
            f.show=value=>flushSync(()=>setShown(value));
            f.useAdmission=handle=>flushSync(()=>setAdmission(handle));
            f.force=()=>flushSync(()=>render(n=>n+1));
            f.setDefaults=value=>flushSync(()=>setDefaults(value));
            return shown?<Probe admission={admission} defaults={defaults}/>:<span>Editor closed</span>;
          }
          createRoot(document.getElementById('root')).render(<Host/>);
        })().catch(error=>{f.bootError=String(error);});
      `,
    },
    plugins: [
      {
        name: 'workspace-context-port',
        setup(builder) {
          builder.onResolve({ filter: /WorkspaceProvider$/ }, () => ({
            path: 'context',
            namespace: 'fixture',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: 'export const useWorkspace=()=>window.fixture.context;',
            loader: 'js',
          }));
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
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BUSINESS_OS_BROWSER_EXECUTABLE,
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
  await page.waitForFunction(
    () => window.fixture?.draft?.ready || window.fixture?.bootError,
  );
  assert.equal(await page.evaluate(() => window.fixture.bootError), undefined);
  return page;
}
async function failInput(page) {
  await page.evaluate(() => {
    const f = window.fixture;
    const put = IDBObjectStore.prototype.put;
    f.restore = () => {
      IDBObjectStore.prototype.put = put;
    };
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (this.name === 'rows' && value.kind === 'draft')
        queueMicrotask(() => {
          try {
            this.transaction.abort();
          } catch {}
        });
      return request;
    };
    f.update({ notes: 'Unsaved private text from the old admission' });
  });
  await page.waitForFunction(() => window.fixture.draft.status === 'error');
  assert.equal(
    await page.evaluate(async () => {
      try {
        await window.fixture.store.flush();
        return false;
      } catch {
        return true;
      }
    }),
    true,
  );
  await page.evaluate(() => window.fixture.restore());
}

test('expired editing authority hides private defaults and saved values in the actual React view', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const f = window.fixture;
    // The read parent remains live until 10000; only the edit deadline ends.
    f.read.setTime(9000);
    try {
      f.first.handle.assertCurrent();
      f.expiryDenied = false;
    } catch {
      f.expiryDenied = true;
    }
    f.force();
  });
  await page.waitForFunction(() => window.fixture.draft.accessEnded);
  const state = await page.evaluate(() => ({
    data: window.fixture.draft.data,
    ready: window.fixture.draft.ready,
    text: document.body.textContent,
    expiryDenied: window.fixture.expiryDenied,
    readOwnerActive: window.fixture.store.isActive(),
  }));
  assert.deepEqual(state.data, {});
  assert.equal(state.ready, false);
  assert.equal(state.expiryDenied, true);
  assert.equal(state.readOwnerActive, true);
  assert.ok(!state.text.includes('Private baseline'));
  assert.ok(!state.text.includes('Saved private'));
});

test('an expired remount discards its exact retained editor barrier without deleting the saved encrypted draft', async (t) => {
  const page = await fixture(t);
  await failInput(page);
  await page.evaluate(() => {
    const f = window.fixture;
    f.first.retire();
    f.show(false);
    f.show(true);
  });
  await page.waitForFunction(
    () =>
      window.fixture.draft?.accessEnded && window.fixture.draft.hasUnsavedInput,
  );
  assert.deepEqual(await page.evaluate(() => window.fixture.draft.data), {});
  await page.evaluate(async () => {
    await window.fixture.draft.discardUnsaved();
    await window.fixture.store.flush();
  });
  const result = await page.evaluate(async () => {
    const f = window.fixture;
    f.attach();
    return {
      memory: f.draft.hasUnsavedInput,
      saved: (await f.store.getDraft('leads', f.id)).data,
    };
  });
  assert.equal(result.memory, false);
  assert.deepEqual(result.saved, {
    name: 'Saved private name',
    phone: '+91 123',
    location: 'Saved location',
    notes: 'Saved private notes',
  });
});

test('a failed explicit discard preserves recovery memory and the original failure barrier', async (t) => {
  const page = await fixture(t);
  await failInput(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const editor = f.lastEditor;
    const discard = editor.discard.bind(editor);
    f.restoreDiscard = () => {
      editor.discard = discard;
    };
    editor.discard = async () => {
      throw Error('Synthetic cleanup failure');
    };
    f.first.retire();
    f.show(false);
    f.show(true);
  });
  await page.waitForFunction(
    () =>
      window.fixture.draft?.accessEnded && window.fixture.draft.hasUnsavedInput,
  );
  await page.evaluate(() => window.fixture.draft.discardUnsaved());
  const retained = await page.evaluate(async () => {
    const f = window.fixture;
    let blocked = false;
    try {
      await f.store.flush();
    } catch {
      blocked = true;
    }
    return { memory: f.draft.hasUnsavedInput, blocked, data: f.draft.data };
  });
  assert.deepEqual(retained, { memory: true, blocked: true, data: {} });
  await page.evaluate(async () => {
    window.fixture.restoreDiscard();
    await window.fixture.draft.discardUnsaved();
    await window.fixture.store.flush();
  });
});

test('a fresh handle cannot reuse an earlier handle failed-input memory or erase its failure barrier', async (t) => {
  const page = await fixture(t);
  await failInput(page);
  await page.evaluate(() => {
    const f = window.fixture;
    f.second = f.attach();
    f.useAdmission(f.second.handle);
  });
  await page.waitForFunction(() => window.fixture.draft.ready);
  const state = await page.evaluate(async () => {
    const f = window.fixture;
    let blocked = false;
    try {
      await f.store.flush();
    } catch {
      blocked = true;
    }
    return { data: f.draft.data, memory: f.draft.hasUnsavedInput, blocked };
  });
  assert.equal(state.data.notes, 'Saved private notes');
  assert.equal(state.memory, false);
  assert.equal(state.blocked, true);
  await page.evaluate(() =>
    window.fixture.useAdmission(window.fixture.first.handle),
  );
  await page.waitForFunction(
    () =>
      window.fixture.draft.accessEnded && window.fixture.draft.hasUnsavedInput,
  );
  await page.evaluate(async () => {
    await window.fixture.draft.discardUnsaved();
    await window.fixture.store.flush();
  });
});

test('expiry during a delayed local read cannot publish data or private fallback fields', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    const f = window.fixture;
    const read = f.store.getDraftState.bind(f.store);
    f.store.getDraftState = (...args) =>
      read(...args).then(
        (state) =>
          new Promise((resolve) => {
            f.heldRead = state;
            f.releaseRead = () => resolve(state);
          }),
      );
    f.show(false);
    f.show(true);
  });
  await page.waitForFunction(() => !!window.fixture.releaseRead);
  assert.equal(
    await page.evaluate(() => window.fixture.heldRead.draft.data.notes),
    'Saved private notes',
  );
  await page.evaluate(() => {
    const f = window.fixture;
    f.first.retire();
    f.releaseRead();
    f.force();
  });
  await page.waitForFunction(() => window.fixture.draft.accessEnded);
  assert.deepEqual(await page.evaluate(() => window.fixture.draft.data), {});
  assert.equal(await page.evaluate(() => window.fixture.draft.ready), false);
});
