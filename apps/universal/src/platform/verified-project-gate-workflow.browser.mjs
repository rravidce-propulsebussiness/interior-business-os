// Actual React route, command coordinator, authenticated client adapters and
// encrypted IndexedDB. HTTP responses and platform/provider ports are synthetic.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

let browser, server, origin;
before(async () => {
  const directory = fileURLToPath(new URL('../', import.meta.url));
  const stubs = {
    'react-native': `
      import React from 'react';
      const wrap=tag=>({children})=>React.createElement(tag,null,children);
      export const View=wrap('div'),Text=wrap('span'),ScrollView=wrap('div');
      export const Pressable=({children,onPress,disabled,accessibilityLabel,accessibilityRole,accessibilityState})=>React.createElement('button',{'aria-label':accessibilityLabel,role:accessibilityRole,'aria-checked':accessibilityState?.checked,onClick:onPress,disabled},children);
      export const Switch=({value,onValueChange})=>React.createElement('input',{type:'checkbox',checked:value,onChange:e=>onValueChange(e.target.checked)});
      export const ActivityIndicator=()=>React.createElement('span',null,'Loading');
      export const FlatList=({data,renderItem,keyExtractor})=>React.createElement('div',null,data.map((item,index)=>React.createElement(React.Fragment,{key:keyExtractor(item)},renderItem({item,index}))));
      export const StyleSheet={create:x=>x};
    `,
    'expo-router': `export const useLocalSearchParams=()=>window.fixture.route;export const router={push:path=>window.fixture.navigate(path),back:()=>window.fixture.navigate('/modules/projects')};`,
    'expo-crypto': `export const randomUUID=()=>window.fixture.requestId();`,
    'fixture-workspace': `import {useContext} from 'react';export const useWorkspace=()=>useContext(window.fixture.Context);`,
    'fixture-client': `
      export const createProjectGateAdmissionTransport=()=>window.fixture.createAdmissions();
      export const createProjectGateV2Transport=authorize=>window.fixture.createTransport(authorize);
      export const createProjectSiteReportAdmissionTransport=()=>{throw Error('Report admission is outside this fixture');};
      export const createProjectSiteReportV2Transport=()=>{throw Error('Report delivery is outside this fixture');};
      export const createLeadEditAdmissionTransport=()=>{throw Error('Lead admission is outside this gate fixture');};
      export const createLeadEditTransport=()=>{throw Error('Lead delivery is outside this gate fixture');};
    `,
    'fixture-updates': `export const useUpdates=()=>window.fixture.updates;`,
    'fixture-components': `
      import React from 'react';
      export const ui={row:{},body:{},muted:{},link:{}};
      export const Button=({title,onPress,disabled,busy})=>React.createElement('button',{onClick:onPress,disabled:disabled||busy},title);
      export const Card=({title,children})=>React.createElement('section',null,title&&React.createElement('h2',null,title),children);
      export const Screen=({title,subtitle,actions,children})=>React.createElement('main',null,React.createElement('h1',null,title),React.createElement('p',null,subtitle),actions,children);
      export const Notice=({children})=>React.createElement('p',null,children);
      export const Badge=Notice;
      export const Empty=({title,detail})=>React.createElement('section',null,React.createElement('h2',null,title),React.createElement('p',null,detail));
      export const Field=({label,value,onChange,multiline})=>React.createElement('label',null,label,React.createElement(multiline?'textarea':'input',{'aria-label':label,value,onChange:e=>onChange(e.target.value)}));
    `,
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
      import React,{createContext,useLayoutEffect,useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import Record from './app/modules/[module]/[id]';
      import {openWorkspaceStore} from './data/workspace-store.web';
      import {ProjectGateAdmissionTransport} from './auth/project-gate-admission-transport';
      import {ProjectGateV2Transport} from './auth/project-gate-v2-transport';
      import {SessionEpoch} from './auth/session-epoch';
      import {configuration} from './auth/lead-read-v2-fixture.test-support';
      import {projectGateAdmissionFixture,projectGateIds as ids} from '../../../packages/core/src/universal-project-gate-admission.test-support';
      import {decodeUniversalProjectGateV2Request} from '@business-os/core/universal-project-gate-admission';
      import {PROJECT_GATE_KINDS} from '@business-os/core/project-gate';

      const f=window.fixture={Context:createContext(null),route:{module:'projects',id:ids.project},projectId:ids.project,title:'Assigned site A',calls:[],grants:[],commits:[],recordReads:[],generation:0,holds:0,online:true,clock:1000,sequence:0,commitMode:'unknown'};
      f.kinds=[...PROJECT_GATE_KINDS];
      const base=Date.parse('2026-12-25T10:00:00.000Z'), epoch=new SessionEpoch();
      const scope={userId:ids.user,organizationId:ids.organization};
      const parents=new WeakMap(), receipts=new Map(), pending={};
      const lifecycle={isForeground:()=>true,subscribe:()=>()=>{}};
      const tokens={scope:epoch,getAccessToken:async()=> 'fixture.access.token'};
      f.requestId=()=>{f.sequence++;return crypto.randomUUID();};
      const instant=()=>base+f.clock-1000;
      function wire(location){
        const purpose=location.searchParams.get('purpose');
        const value=projectGateAdmissionFixture(purpose);
        value.requestId=location.searchParams.get('requestId');
        value.scope={...scope};value.authority.scope={...scope};
        const read=value.authority.readAuthority;read.scope={...scope};Object.assign(read.context,scope);
        for(const grant of [value.authority,read]){
          grant.observedAt=new Date(instant()).toISOString();grant.expiresAt=new Date(instant()+300000).toISOString();
          grant.target.projectId=f.projectId;
          grant.capabilities[0].scope.projectId=f.projectId;
        }
        read.enrollment.reviewedUntil=new Date(base+3600000).toISOString();
        value.snapshot.scope.projectId=f.projectId;
        Object.assign(value.snapshot.records[0],{id:f.projectId,organization_id:scope.organizationId,name:f.title});
        return value;
      }
      f.hold=action=>{let release;const promise=new Promise(done=>release=done);pending[action]={promise,release};};
      f.release=action=>{pending[action]?.release();delete pending[action];};
      const receiptFor=original=>({ok:true,operation:'gate_add',projectId:JSON.parse(original.body).projectId,entryId:ids.entry,submissionId:original.id});
      f.resolveLastReceipt=()=>{const call=f.calls.filter(value=>value.action==='commit').at(-1);const request=JSON.parse(call.body);receipts.set(request.original.id,{original:request.original,receipt:receiptFor(request.original)});};
      const request=async(url,init)=>{
        const location=new URL(url),action=location.pathname.split('/').at(-1);
        const call={action,purpose:location.searchParams.get('purpose'),url,body:init?.body??null,aborted:false};f.calls.push(call);
        init?.signal?.addEventListener('abort',()=>{call.aborted=true;},{once:true});
        let response;
        if(action==='admission') response=Response.json(wire(location));
        else if(action==='commit'||action==='receipt'){
          const request=decodeUniversalProjectGateV2Request(JSON.parse(String(init.body)),action);
          let retained=receipts.get(request.original.id);
          if(retained&&JSON.stringify(retained.original)!==JSON.stringify(request.original))throw Error('Fixture original changed');
          if(!retained&&action==='commit'&&f.commitMode!=='unknown'){
            retained={original:request.original,receipt:receiptFor(request.original)};receipts.set(request.original.id,retained);
          }
          response=Response.json({version:2,original:request.original,origin:request.origin,expected:request.expected,
            outcome:retained&&!(action==='commit'&&f.commitMode==='lost-after-commit')?'confirmed':'unknown',
            receipt:retained&&!(action==='commit'&&f.commitMode==='lost-after-commit')?retained.receipt:null});
        }else throw Error('Unexpected synthetic request');
        if(pending[action])await pending[action].promise;
        return response;
      };
      const dependencies={request,requestId:f.requestId,lifecycle,monotonic:()=>f.clock};
      f.createAdmissions=()=>{
        const transport=new ProjectGateAdmissionTransport(configuration,tokens,dependencies);
        return {async admit(...args){const grant=await transport.admit(...args);f.grants.push(grant);return grant;}};
      };
      f.createTransport=authorize=>new ProjectGateV2Transport(configuration,tokens,lifecycle,authorize,request);
      f.updates={hold(){f.holds++;let released=false;return()=>{if(!released){released=true;f.holds--;}};}};
      const isCurrentScope=store=>store!==null&&store===f.currentStore&&store.isActive();
      const getProjectGateReadAdmission=store=>{const parent=parents.get(store);if(!isCurrentScope(store)||!parent)throw Error('Wrong owner');parent.assertInstalled(store);return parent;};
      const context=()=>({kind:'staging',store:f.currentStore,generation:f.generation,switching:f.switching??false,online:f.online,isCurrentScope,getProjectGateReadAdmission,noteEditingAdmitted:()=>{f.noted=true;}});
      const notify=()=>{f.generation++;f.render?.();};
      async function open(){
        epoch.set(scope.userId,scope.organizationId);
        const parent=await new ProjectGateAdmissionTransport(configuration,tokens,dependencies).load(f.projectId);
        const store=await openWorkspaceStore(parent.options);await parent.install(store);parents.set(store,parent);
        const get=store.get.bind(store);
        store.get=(module,id)=>{f.recordReads.push({module,id});return get(module,id);};
        store.subscribe(notify);parent.subscribeRetirement(notify);
        f.store=store;f.parent=parent;f.currentStore=store;
      }
      f.advance=ms=>{f.clock+=ms;for(const grant of f.grants){try{grant.assertCurrent();}catch{}}try{f.parent.assertCurrent();}catch{}flushSync(notify);};
      f.setOnline=value=>{f.online=value;flushSync(notify);};
      f.replaceOwner=async()=>{
        const old=f.store;f.currentStore=null;f.switching=true;flushSync(notify);
        f.immediateReplacementText=document.body.textContent;epoch.clear();
        Object.assign(scope,{userId:ids.other,organizationId:ids.membership});f.projectId=ids.other;f.title='Assigned site B';
        f.route={module:'projects',id:f.projectId};f.clock++;
        await open();f.switching=false;flushSync(notify);await old.close().catch(()=>{});
      };
      f.rawRows=async()=>{
        const rows=[];
        for(const info of await indexedDB.databases()){
          if(!info.name?.startsWith('business-os-v3-verified-'))continue;
          const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(info.name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
          const values=await new Promise((resolve,reject)=>{const r=db.transaction('rows').objectStore('rows').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
          rows.push(...values);db.close();
        }
        return rows;
      };
      function Host(){
        const[,render]=useState(0);f.render=()=>render(value=>value+1);
        f.navigate=path=>flushSync(()=>{const parts=path.split('/');f.route={module:parts[2],...(parts[3]?{id:parts[3]}:{})};notify();});
        useLayoutEffect(()=>{f.commits.push({owner:f.currentStore?.scope.organizationId??null,text:document.body.textContent});});
        return <f.Context.Provider value={context()}>{f.route.id?<Record/>:<main>Projects route fixture</main>}</f.Context.Provider>;
      }
      (async()=>{await open();createRoot(document.getElementById('root')).render(<Host/>);f.started=true;})().catch(error=>{f.bootError=String(error);});
    `,
    },
    plugins: [
      {
        name: 'synthetic-gate-platform-and-provider',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) => {
            const key = /WorkspaceProvider$/.test(path)
              ? 'fixture-workspace'
              : /auth\/client$/.test(path)
                ? 'fixture-client'
                : /UpdateProvider$/.test(path)
                  ? 'fixture-updates'
                  : /(?:^|\/)components$/.test(path)
                    ? 'fixture-components'
                    : path;
            return Object.hasOwn(stubs, key)
              ? { path: key, namespace: 'fixture' }
              : undefined;
          });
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
  origin = 'http://127.0.0.1:' + server.address().port;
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
  const page = await context.newPage(),
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  await opened(page);
  t.after(() => assert.deepEqual(errors, []));
  return page;
}
async function opened(page) {
  await page.waitForFunction(
    () =>
      window.fixture?.bootError ||
      document.body.textContent.includes('Assigned site A'),
  );
  assert.equal(await page.evaluate(() => window.fixture.bootError), undefined);
  await page
    .getByRole('button', { name: 'New gate entry', exact: true })
    .waitFor();
}
async function newEntry(page) {
  await page
    .getByRole('button', { name: 'New gate entry', exact: true })
    .click();
  await page.getByLabel('Description *', { exact: true }).waitFor();
}
async function fill(page, notes = '  Private raw gate note 🧱\n  ') {
  await page
    .getByRole('radio', { name: 'security round', exact: true })
    .click();
  await page
    .getByLabel('Description *', { exact: true })
    .fill('  Door check  ');
  await page.getByLabel('Notes', { exact: true }).fill(notes);
  await page.waitForFunction(async (expected) => {
    const f = window.fixture,
      rows = (await f.rawRows()).filter(
        (row) => row.module === 'project-gate-drafts' && !row.deleted,
      );
    for (const row of rows) {
      try {
        if (
          (await f.store.getDraft('project-gate-drafts', row.id))?.data
            .notes === expected
        )
          return true;
      } catch {
        /* An older grant stays hidden. */
      }
    }
    return false;
  }, notes);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (button) =>
        button.textContent === 'Submit gate entry' && !button.disabled,
    ),
  );
}

test('rendered gate requires explicit editing, exposes only three raw fields and never reads a gate record projection', async (t) => {
  const page = await fixture(t);
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.purpose === 'command')
          .length,
    ),
    0,
  );
  await newEntry(page);
  assert.deepEqual(
    await page
      .locator('input,textarea')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('aria-label')),
      ),
    ['Description *', 'Notes'],
  );
  assert.deepEqual(
    await page.getByRole('radio').allTextContents(),
    await page.evaluate(() =>
      window.fixture.kinds.map((value) => value.replaceAll('_', ' ')),
    ),
  );
  await fill(page);
  const reads = await page.evaluate(() => window.fixture.recordReads);
  assert.ok(reads.some((read) => read.module === 'projects'));
  assert.ok(reads.every((read) => read.module !== 'project-gate-drafts'));
  assert.equal(
    await page
      .getByRole('button', { name: 'New local draft', exact: true })
      .count(),
    0,
  );
});

test('rendered gate explicit failed-editor reload uses the saved draft without a forbidden confirmed-record read', async (t) => {
  const page = await fixture(t);
  await newEntry(page);
  await fill(page, 'Original editor input');
  await page.evaluate(async () => {
    const f = window.fixture,
      row = (await f.rawRows()).find(
        (value) => value.module === 'project-gate-drafts',
      );
    const current = await f.store.getDraftState(row.module, row.id);
    await f.store.saveDraft(
      row.module,
      row.id,
      { ...current.draft.data, notes: 'Other durable editor input' },
      current.revision,
    );
  });
  await page
    .getByLabel('Notes', { exact: true })
    .fill('My stale unsaved input');
  await page
    .getByRole('button', {
      name: 'Discard my unsaved edits and reload saved draft',
      exact: true,
    })
    .waitFor();
  assert.equal(
    await page.getByLabel('Notes', { exact: true }).inputValue(),
    'My stale unsaved input',
  );
  await page
    .getByRole('button', {
      name: 'Discard my unsaved edits and reload saved draft',
      exact: true,
    })
    .click();
  assert.equal(
    await page.getByLabel('Notes', { exact: true }).inputValue(),
    'My stale unsaved input',
  );
  await page.getByRole('button', { name: 'Confirm discard' }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="Notes"]')?.value ===
      'Other durable editor input',
  );
  await page.evaluate(() => window.fixture.store.flush());
  assert.equal(
    await page.evaluate(() =>
      window.fixture.recordReads.some(
        (read) => read.module === 'project-gate-drafts',
      ),
    ),
    false,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
});

test('rendered offline submission survives reload with the same capture/submission and the new metadata CAS revision', async (t) => {
  const page = await fixture(t),
    notes = '  Offline immutable gate input\n';
  await newEntry(page);
  await fill(page, notes);
  const before = await page.evaluate(
    async () =>
      (await window.fixture.rawRows()).find(
        (row) => row.module === 'project-gate-drafts',
      ).revision,
  );
  await page.evaluate(() => window.fixture.setOnline(false));
  assert.equal(
    await page.getByLabel('Notes', { exact: true }).inputValue(),
    notes,
  );
  await page
    .getByRole('button', { name: 'Submit gate entry', exact: true })
    .click();
  await page.getByText('Queued on this device', { exact: true }).waitFor();
  const queued = await page.evaluate(async () => {
    const f = window.fixture,
      rows = await f.rawRows();
    const draft = rows.find((row) => row.module === 'project-gate-drafts');
    return {
      draftId: draft.id,
      revision: draft.revision,
      pointer: draft.authorization.submission,
      commandId: rows.find((row) => row.module === 'workspace-commands').id,
      commits: f.calls.filter((call) => call.action === 'commit').length,
    };
  });
  assert.equal(queued.revision, before + 1);
  assert.deepEqual(queued.pointer, { id: queued.commandId, revision: before });
  assert.notEqual(queued.draftId, queued.commandId);
  assert.equal(queued.commits, 0);
  assert.equal(await page.locator('input,textarea').count(), 0);
  await page.reload();
  await opened(page);
  await page
    .getByRole('button', { name: 'Open saved gate drafts', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Open saved draft 1', exact: true })
    .waitFor();
  assert.ok(!(await page.textContent('body')).includes(notes.trim()));
  await page
    .getByRole('button', { name: 'Open saved draft 1', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Send saved gate submission', exact: true })
    .waitFor();
  assert.ok((await page.textContent('body')).includes(queued.commandId));
  assert.ok((await page.textContent('body')).includes(notes.trim()));
  assert.equal(await page.locator('input,textarea').count(), 0);
  await page
    .getByRole('button', { name: 'Send saved gate submission', exact: true })
    .evaluate((button) => {
      button.click();
      button.click();
    });
  await page.getByText('Result not yet confirmed', { exact: true }).waitFor();
  const sent = await page.evaluate(() =>
    window.fixture.calls
      .filter((call) => call.action === 'commit')
      .map((call) => JSON.parse(call.body)),
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].original.id, queued.commandId);
  assert.equal(JSON.parse(sent[0].original.body).values.notes, notes);
  assert.equal(
    await page.evaluate(() =>
      window.fixture.recordReads.some(
        (read) => read.module === 'project-gate-drafts',
      ),
    ),
    false,
  );
});

test('rendered saved-draft discovery restores unsubmitted raw input after process memory is lost', async (t) => {
  const page = await fixture(t),
    notes = 'Unsubmitted saved capture 🪵';
  await newEntry(page);
  await fill(page, notes);
  const saved = await page.evaluate(async () => {
    await window.fixture.store.flush();
    const rows = await window.fixture.rawRows();
    return {
      id: rows.find((row) => row.module === 'project-gate-drafts').id,
      commands: rows.filter((row) => row.module === 'workspace-commands')
        .length,
    };
  });
  assert.equal(saved.commands, 0);
  await page.reload();
  await opened(page);
  await page
    .getByRole('button', { name: 'Open saved gate drafts', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Open saved draft 1', exact: true })
    .waitFor();
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.ok(!(await page.textContent('body')).includes(notes));
  await page
    .getByRole('button', { name: 'Open saved draft 1', exact: true })
    .click();
  await page.getByLabel('Notes', { exact: true }).waitFor();
  assert.equal(
    await page.getByLabel('Notes', { exact: true }).inputValue(),
    notes,
  );
  const state = await page.evaluate(async () => ({
    ids: (await window.fixture.rawRows())
      .filter((row) => row.module === 'project-gate-drafts')
      .map((row) => row.id),
    commits: window.fixture.calls.filter((call) => call.action === 'commit')
      .length,
  }));
  assert.deepEqual(state.ids, [saved.id]);
  assert.equal(state.commits, 0);
});

test('rendered unknown gate receipt checks never replay the original, and a later exact receipt confirms it', async (t) => {
  const page = await fixture(t);
  await newEntry(page);
  await fill(page, 'Uncertain original');
  await page
    .getByRole('button', { name: 'Submit gate entry', exact: true })
    .click();
  await page.getByText('Result not yet confirmed', { exact: true }).waitFor();
  await page
    .getByRole('button', {
      name: "Check this gate entry's result",
      exact: true,
    })
    .click();
  await page
    .getByRole('button', { name: 'Check gate server receipt', exact: true })
    .waitFor();
  await page
    .getByRole('button', { name: 'Check gate server receipt', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.fixture.calls.filter((call) => call.action === 'receipt')
        .length === 1 && window.fixture.holds === 0,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    1,
  );
  await page.evaluate(() => window.fixture.resolveLastReceipt());
  await page
    .getByRole('button', { name: 'Check gate server receipt', exact: true })
    .click();
  await page
    .getByText('Gate entry confirmed by the server', { exact: true })
    .first()
    .waitFor();
  const calls = await page.evaluate(() =>
    window.fixture.calls
      .filter((call) => ['commit', 'receipt'].includes(call.action))
      .map((call) => ({ action: call.action, ...JSON.parse(call.body) })),
  );
  assert.deepEqual(
    calls.map((call) => call.action),
    ['commit', 'receipt', 'receipt'],
  );
  assert.ok(
    calls.every(
      (call) =>
        call.original.id === calls[0].original.id &&
        call.original.body === calls[0].original.body,
    ),
  );
  const rows = await page.evaluate(() => window.fixture.rawRows());
  assert.equal(
    rows.filter((row) => row.module === 'workspace-commands').length,
    1,
  );
});

test('rendered subsequent gate capture uses distinct draft/submission identities and leaves confirmed raw capture intact', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.fixture.commitMode = 'confirmed';
  });
  await newEntry(page);
  await fill(page, 'First confirmed capture');
  await page
    .getByRole('button', { name: 'Submit gate entry', exact: true })
    .click();
  await page
    .getByText('Gate entry confirmed by the server', { exact: true })
    .waitFor();
  await newEntry(page);
  assert.equal(
    await page.getByLabel('Notes', { exact: true }).inputValue(),
    '',
  );
  assert.equal(
    await page.getByLabel('Description *', { exact: true }).inputValue(),
    '',
  );
  await fill(page, 'Second separate capture');
  await page
    .getByRole('button', { name: 'Submit gate entry', exact: true })
    .click();
  await page
    .getByText('Gate entry confirmed by the server', { exact: true })
    .waitFor();
  const state = await page.evaluate(async () => ({
    rows: (await window.fixture.rawRows())
      .filter((row) => row.module !== 'projects')
      .map((row) => ({
        module: row.module,
        id: row.id,
        deleted: row.deleted,
        envelope: row.envelopeVersion,
        pointer: row.authorization?.submission ?? null,
      })),
    originals: window.fixture.calls
      .filter((call) => call.action === 'commit')
      .map((call) => JSON.parse(call.body).original),
  }));
  assert.equal(state.originals.length, 2);
  assert.notEqual(state.originals[0].id, state.originals[1].id);
  const drafts = state.rows.filter(
    (row) => row.module === 'project-gate-drafts',
  );
  assert.equal(drafts.length, 2);
  assert.ok(
    drafts.every(
      (row) =>
        row.deleted === 0 && row.envelope === 5 && row.pointer.id !== row.id,
    ),
  );
  assert.equal(new Set(drafts.map((row) => row.pointer.id)).size, 2);
  assert.equal(
    JSON.parse(state.originals[0].body).values.notes,
    'First confirmed capture',
  );
  assert.equal(
    JSON.parse(state.originals[1].body).values.notes,
    'Second separate capture',
  );
});

test('rendered expiry removes raw gate input and its project header in the first retirement commit', async (t) => {
  const page = await fixture(t),
    secret = 'Expire this private gate input';
  await newEntry(page);
  await fill(page, secret);
  await page.evaluate(() => window.fixture.advance(300001));
  const view = await page.evaluate(() => ({
    text: document.body.textContent,
    values: [...document.querySelectorAll('input,textarea')].map(
      (node) => node.value,
    ),
    active: window.fixture.store.isActive(),
  }));
  assert.equal(view.active, false);
  assert.ok(!view.text.includes(secret));
  assert.ok(!view.text.includes('Assigned site A'));
  assert.deepEqual(view.values, []);
  assert.match(view.text, /Current project access is required/);
  const rows = await page.evaluate(() => window.fixture.rawRows());
  assert.equal(
    rows.filter((row) => row.module === 'project-gate-drafts').length,
    1,
  );
});

test('rendered scope replacement hides an in-flight immutable original and rejects its late confirmation', async (t) => {
  const page = await fixture(t),
    secret = 'Old owner immutable gate original';
  await newEntry(page);
  await fill(page, secret);
  await page.evaluate(() => {
    window.fixture.commitMode = 'confirmed';
    window.fixture.hold('commit');
  });
  await page
    .getByRole('button', { name: 'Submit gate entry', exact: true })
    .click();
  await page.waitForFunction(() =>
    window.fixture.calls.some((call) => call.action === 'commit'),
  );
  assert.ok((await page.textContent('body')).includes(secret));
  await page.evaluate(() => window.fixture.replaceOwner());
  await page.waitForFunction(() =>
    document.body.textContent.includes('Assigned site B'),
  );
  const immediate = await page.evaluate(
    () => window.fixture.immediateReplacementText,
  );
  assert.ok(!immediate.includes(secret));
  assert.ok(!immediate.includes('Assigned site A'));
  await page.evaluate(() => window.fixture.release('commit'));
  await page.waitForFunction(() => window.fixture.holds === 0);
  const after = await page.textContent('body');
  assert.ok(!after.includes(secret));
  assert.ok(!after.includes('Gate entry confirmed by the server'));
  assert.equal(await page.locator('input,textarea').count(), 0);
  const rows = await page.evaluate(() => window.fixture.rawRows());
  assert.ok(
    rows
      .filter((row) => row.module === 'workspace-commands')
      .every((row) => row.status !== 'confirmed'),
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    1,
  );
});

test('rendered retired failed input keeps its exact discard action reachable after route remount', async (t) => {
  const page = await fixture(t),
    secret = 'Retained failed gate input must stay private';
  await newEntry(page);
  await fill(page, 'Original durable input');
  await page.evaluate(async () => {
    const f = window.fixture,
      row = (await f.rawRows()).find(
        (value) => value.module === 'project-gate-drafts',
      );
    const state = await f.store.getDraftState(row.module, row.id);
    await f.store.saveDraft(
      row.module,
      row.id,
      { ...state.draft.data, notes: 'Concurrent durable value' },
      state.revision,
    );
  });
  await page.getByLabel('Notes', { exact: true }).fill(secret);
  await page
    .getByRole('button', {
      name: 'Discard my unsaved edits and reload saved draft',
      exact: true,
    })
    .waitFor();
  await page.evaluate(() => {
    window.fixture.grants.at(-1).close();
    window.fixture.advance(0);
  });
  assert.equal(
    await page.evaluate(() => window.fixture.store.isActive()),
    true,
  );
  await page.evaluate(() => window.fixture.navigate('/modules/projects'));
  await page.getByText('Projects route fixture', { exact: true }).waitFor();
  await page.evaluate(() =>
    window.fixture.navigate('/modules/projects/' + window.fixture.projectId),
  );
  await page
    .getByRole('button', { name: 'Discard my unsaved input', exact: true })
    .waitFor();
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.ok(!(await page.textContent('body')).includes(secret));
  const blocked = await page.evaluate(async () => {
    try {
      await window.fixture.store.flush();
      return false;
    } catch {
      return true;
    }
  });
  assert.equal(blocked, true);
  await page
    .getByRole('button', { name: 'Discard my unsaved input', exact: true })
    .click();
  assert.ok(!(await page.textContent('body')).includes(secret));
  await page.getByRole('button', { name: 'Confirm discard' }).click();
  await page.waitForFunction(async () => {
    try {
      await window.fixture.store.flush();
      return true;
    } catch {
      return false;
    }
  });
  await page
    .getByRole('button', { name: 'New gate entry', exact: true })
    .click();
  await page.getByLabel('Notes', { exact: true }).waitFor();
  assert.equal(
    await page.getByLabel('Notes', { exact: true }).inputValue(),
    '',
  );
  const rows = await page.evaluate(() => window.fixture.rawRows());
  assert.equal(
    rows.filter((row) => row.module === 'project-gate-drafts').length,
    2,
  );
  assert.equal(
    rows.filter((row) => row.module === 'workspace-commands').length,
    0,
  );
});
