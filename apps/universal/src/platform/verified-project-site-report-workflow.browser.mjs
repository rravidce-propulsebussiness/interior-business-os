// Actual report route, shared project runtime, authenticated client adapters and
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
    'expo-router': `export const useLocalSearchParams=()=>window.fixture.route;export const router={push:path=>window.fixture.navigate(path),replace:path=>window.fixture.navigate(path),back:()=>window.fixture.navigate('/modules/projects')};`,
    'expo-crypto': `export const randomUUID=()=>window.fixture.requestId();`,
    'fixture-workspace': `import {useContext} from 'react';export const useWorkspace=()=>useContext(window.fixture.Context);`,
    'fixture-client': `
      export const createProjectGateAdmissionTransport=()=>window.fixture.createAdmissions();
      export const createProjectGateV2Transport=authorize=>window.fixture.createTransport(authorize);
      export const createProjectSiteReportAdmissionTransport=parent=>window.fixture.createReportAdmissions(parent);
      export const createProjectSiteReportV2Transport=authorize=>window.fixture.createReportTransport(authorize);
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
      import {ProjectSiteReportAdmissionTransport} from './auth/project-site-report-admission-transport';
      import {ProjectSiteReportV2Transport} from './auth/project-site-report-v2-transport';
      import {projectSiteReportAdmissionFixture} from '../../../packages/core/src/universal-project-site-report-admission.test-support';
      import {decodeUniversalProjectSiteReportV2Request} from '@business-os/core/universal-project-site-report-admission';
      import {SessionEpoch} from './auth/session-epoch';
      import {configuration} from './auth/lead-read-v2-fixture.test-support';
      import {projectGateAdmissionFixture,projectGateIds as ids} from '../../../packages/core/src/universal-project-gate-admission.test-support';
      import {decodeUniversalProjectGateV2Request} from '@business-os/core/universal-project-gate-admission';
      import {PROJECT_GATE_KINDS} from '@business-os/core/project-gate';

      const f=window.fixture={Context:createContext(null),route:{module:'projects',id:ids.project,section:'reports'},projectId:ids.project,title:'Assigned site A',calls:[],grants:[],commits:[],recordReads:[],generation:0,holds:0,online:true,clock:1000,sequence:0,commitMode:'unknown'};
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
        value.authority.access.submit=false;
        value.snapshot.scope.projectId=f.projectId;
        Object.assign(value.snapshot.records[0],{id:f.projectId,organization_id:scope.organizationId,name:f.title});
        return value;
      }
      function reportWire(location){
        const parentLocation=new URL(location);parentLocation.searchParams.set('purpose','receipt-recovery');
        const parent=wire(parentLocation),value=projectSiteReportAdmissionFixture(location.searchParams.get('purpose'));
        value.requestId=location.searchParams.get('requestId');value.scope={...scope};value.authority.scope={...scope};
        value.authority.readAuthority=parent.authority.readAuthority;value.authority.target=parent.authority.target;
        value.authority.capabilities[0].scope.projectId=f.projectId;
        value.authority.observedAt=parent.authority.observedAt;value.authority.expiresAt=parent.authority.expiresAt;
        return value;
      }
      f.hold=action=>{let release;const promise=new Promise(done=>release=done);pending[action]={promise,release};};
      f.release=action=>{pending[action]?.release();delete pending[action];};
      const receiptFor=original=>{const body=JSON.parse(original.body);return {ok:true,operation:'site_report',projectId:body.projectId,reportId:ids.entry,submissionId:original.id,target:body.target,values:body.values};};
      f.resolveLastReceipt=()=>{const call=f.calls.filter(value=>value.action==='commit').at(-1);const request=JSON.parse(call.body);receipts.set(request.original.id,{original:request.original,receipt:receiptFor(request.original)});};
      const request=async(url,init)=>{
        const location=new URL(url),action=location.pathname.split('/').at(-1);
        const call={action,family:location.pathname.includes('/project-site-report/')?'report':'gate',purpose:location.searchParams.get('purpose'),url,body:init?.body??null,aborted:false};f.calls.push(call);
        init?.signal?.addEventListener('abort',()=>{call.aborted=true;},{once:true});
        let response;
        if(action==='admission') response=Response.json(location.pathname.includes('/project-site-report/')?reportWire(location):wire(location));
        else if(action==='commit'||action==='receipt'){
          const request=decodeUniversalProjectSiteReportV2Request(JSON.parse(String(init.body)),action);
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
      f.createReportAdmissions=parent=>{const transport=new ProjectSiteReportAdmissionTransport(configuration,tokens,parent,dependencies);return {async admit(...args){const grant=await transport.admit(...args);f.grants.push(grant);return grant;}};};
      f.createReportTransport=authorize=>new ProjectSiteReportV2Transport(configuration,tokens,lifecycle,authorize,request);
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
        f.route={module:'projects',id:f.projectId,section:'reports'};f.clock++;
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
        f.navigate=path=>flushSync(()=>{if(typeof path==='object')f.route={...path.params};else{const parts=path.split('/');f.route={module:parts[2],...(parts[3]?{id:parts[3]}:{})};}notify();});
        useLayoutEffect(()=>{f.commits.push({owner:f.currentStore?.scope.organizationId??null,text:document.body.textContent});});
        return <f.Context.Provider value={context()}>{f.route.id?<Record/>:<main>Projects route fixture</main>}</f.Context.Provider>;
      }
      (async()=>{await open();createRoot(document.getElementById('root')).render(<Host/>);f.started=true;})().catch(error=>{f.bootError=String(error);});
    `,
    },
    plugins: [
      {
        name: 'synthetic-report-platform-and-provider',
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
    .getByRole('button', { name: 'New daily report', exact: true })
    .waitFor();
}
async function newReport(page) {
  await page
    .getByRole('button', { name: 'New daily report', exact: true })
    .click();
  await page.getByLabel('Work completed today *', { exact: true }).waitFor();
}
async function fill(page, text = '  Private completed brickwork 🧱\n') {
  await page.getByLabel('Work date *', { exact: true }).fill('2026-12-25');
  await page.getByLabel('Workers on site *', { exact: true }).fill('  +0008 ');
  await page.getByLabel('Work completed today *', { exact: true }).fill(text);
  await page
    .getByLabel('Work planned for tomorrow *', { exact: true })
    .fill('  Prepare slab shuttering  ');
  await page.getByLabel('Workers needed tomorrow', { exact: true }).fill('');
  await page.getByLabel('Blockers', { exact: true }).fill('  Rain ');
  await page
    .getByLabel('Checks completed', { exact: true })
    .fill('Steel checked');
  await page
    .getByLabel('Checks required', { exact: true })
    .fill('Curing check');
  await page.waitForFunction(async (expected) => {
    const f = window.fixture;
    for (const row of await f.rawRows()) {
      if (row.module !== 'project-site-report-drafts' || row.deleted) continue;
      try {
        const data = (await f.store.getDraft(row.module, row.id))?.data;
        if (
          data?.completed_work === expected &&
          data.checks_required === 'Curing check'
        )
          return true;
      } catch {
        /* Retired raw drafts remain private. */
      }
    }
    return false;
  }, text);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (button) =>
        button.textContent === 'Submit daily report' && !button.disabled,
    ),
  );
}

// This is local Chromium UI/persistence evidence, using synthetic HTTP services
// and DOM platform ports. It does not exercise the native renderer or live RPCs.
test('report route requests no command on mount and exposes the eight raw fields without gate-submit permission', async (t) => {
  const page = await fixture(t);
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.equal(
    await page.evaluate(() => window.fixture.parent.canSubmit),
    false,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.purpose === 'command')
          .length,
    ),
    0,
  );
  await newReport(page);
  assert.deepEqual(
    await page
      .locator('input,textarea')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('aria-label')),
      ),
    [
      'Work date *',
      'Workers on site *',
      'Work completed today *',
      'Work planned for tomorrow *',
      'Workers needed tomorrow',
      'Blockers',
      'Checks completed',
      'Checks required',
    ],
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter(
          (call) => call.family === 'gate' && call.purpose === 'command',
        ).length,
    ),
    0,
  );
});

test('the same report form saves incomplete input offline and queues one immutable raw submission', async (t) => {
  const page = await fixture(t);
  await newReport(page);
  await page.getByLabel('Work completed today *', { exact: true }).fill('  ');
  await page
    .getByRole('button', { name: 'Submit daily report', exact: true })
    .click();
  assert.equal(
    await page
      .getByLabel('Work completed today *', { exact: true })
      .inputValue(),
    '  ',
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
  await page.evaluate(() => window.fixture.setOnline(false));
  await fill(page);
  await page
    .getByRole('button', { name: 'Submit daily report', exact: true })
    .click();
  await page.getByText('Queued on this device', { exact: true }).waitFor();
  assert.equal(await page.locator('input,textarea').count(), 0);
  const persisted = await page.evaluate(async () => {
    const rows = await window.fixture.rawRows();
    const report = rows.find(
      (row) => row.module === 'project-site-report-drafts',
    );
    return {
      version: report.envelopeVersion,
      count: rows.filter((row) => row.module === 'workspace-commands').length,
      encrypted: rows
        .filter((row) => row.kind === 'draft')
        .every(
          (row) =>
            row.json === undefined &&
            !new TextDecoder()
              .decode(row.ciphertext)
              .includes('Private completed brickwork'),
        ),
    };
  });
  assert.deepEqual(persisted, { version: 7, count: 1, encrypted: true });
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
});

test('browser reload recovers the same queued report and sends its exact worker spelling once', async (t) => {
  const page = await fixture(t);
  await newReport(page);
  await fill(page);
  await page.evaluate(() => window.fixture.setOnline(false));
  await page
    .getByRole('button', { name: 'Submit daily report', exact: true })
    .click();
  await page.getByText('Queued on this device', { exact: true }).waitFor();
  const originalId = await page.evaluate(
    async () =>
      (await window.fixture.rawRows()).find(
        (row) => row.module === 'workspace-commands',
      ).id,
  );
  await page.reload();
  await opened(page);
  await page
    .getByRole('button', { name: 'Open saved report drafts', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Open saved draft 1', exact: true })
    .click();
  await page.getByText('Queued on this device', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
  await page.evaluate(() => {
    window.fixture.commitMode = 'confirmed';
  });
  await page
    .getByRole('button', { name: 'Send saved report submission', exact: true })
    .click();
  await page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: 'Daily report', exact: true }),
    })
    .getByText('Daily report confirmed by the server', { exact: true })
    .waitFor();
  const sent = await page.evaluate(() =>
    window.fixture.calls
      .filter((call) => call.action === 'commit')
      .map((call) => JSON.parse(call.body)),
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].original.id, originalId);
  assert.equal(
    JSON.parse(sent[0].original.body).values.worker_count,
    '  +0008 ',
  );
});

test('lost report responses use receipt checks and never silently append a replacement', async (t) => {
  const page = await fixture(t);
  await newReport(page);
  await fill(page);
  await page.evaluate(() => {
    window.fixture.commitMode = 'lost-after-commit';
  });
  await page
    .getByRole('button', { name: 'Submit daily report', exact: true })
    .click();
  await page.getByText('Result not yet confirmed', { exact: true }).waitFor();
  await page
    .getByRole('button', {
      name: "Check this daily report's result",
      exact: true,
    })
    .click();
  await page
    .getByRole('button', { name: 'Check report server receipt', exact: true })
    .click();
  await page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: 'Daily report', exact: true }),
    })
    .getByText('Daily report confirmed by the server', { exact: true })
    .waitFor();
  assert.deepEqual(
    await page.evaluate(() =>
      window.fixture.calls
        .filter((call) => ['commit', 'receipt'].includes(call.action))
        .map((call) => call.action),
    ),
    ['commit', 'receipt'],
  );
});

test('gate/report navigation remount retains the same local form and does not request another grant', async (t) => {
  const page = await fixture(t);
  await newReport(page);
  await fill(page);
  const count = await page.evaluate(() => window.fixture.calls.length);
  await page
    .getByRole('button', { name: 'Gate register', exact: true })
    .click();
  await page
    .getByRole('heading', { name: 'Site gate register', exact: true })
    .waitFor();
  await page
    .getByRole('button', { name: 'Daily reports', exact: true })
    .click();
  await page.getByLabel('Work completed today *', { exact: true }).waitFor();
  assert.equal(
    await page.getByLabel('Workers on site *', { exact: true }).inputValue(),
    '  +0008 ',
  );
  assert.equal(await page.evaluate(() => window.fixture.calls.length), count);
});

test('report expiry and account replacement remove the old raw fields immediately', async (t) => {
  const page = await fixture(t);
  await newReport(page);
  await fill(page);
  await page.evaluate(() => window.fixture.advance(300001));
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.equal(
    (await page.locator('body').innerText()).includes(
      'Private completed brickwork',
    ),
    false,
  );
  await page.evaluate(() => window.fixture.replaceOwner());
  assert.equal(
    (await page.locator('body').innerText()).includes(
      'Private completed brickwork',
    ),
    false,
  );
  assert.equal(
    await page.evaluate(() =>
      window.fixture.immediateReplacementText.includes(
        'Private completed brickwork',
      ),
    ),
    false,
  );
});

test('the report v7 encrypted row authenticates report generation, authority and submission metadata', async (t) => {
  const page = await fixture(t);
  await newReport(page);
  await fill(page);
  const results = await page.evaluate(async () => {
    const f = window.fixture;
    const info = (await indexedDB.databases()).find((value) =>
      value.name?.startsWith('business-os-v3-verified-'),
    );
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(info.name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const original = (await f.rawRows()).find(
      (row) => row.module === 'project-site-report-drafts',
    );
    const change = async (row) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('rows', 'readwrite');
        tx.objectStore('rows').put(row);
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    const mutations = [
      (row) => {
        row.authorization.edit.reportContext =
          '66666666-6666-4666-8666-666666666666';
      },
      (row) => {
        row.authorization.edit.authorizationEpoch = 'f'.repeat(64);
      },
      (row) => {
        row.authorization.edit.enrollmentGeneration =
          '66666666-6666-4666-8666-666666666666';
      },
      (row) => {
        row.authorization.submission = {
          id: '66666666-6666-4666-8666-666666666666',
          revision: original.revision,
        };
      },
      (row) => {
        row.envelopeVersion = 5;
      },
    ];
    const denied = [];
    for (const mutate of mutations) {
      const row = structuredClone(original);
      mutate(row);
      await change(row);
      try {
        await f.store.getDraft(original.module, original.id);
        denied.push(false);
      } catch {
        denied.push(true);
      }
      await change(original);
    }
    const restored = await f.store.getDraft(original.module, original.id);
    db.close();
    return { denied, restored: restored.data.worker_count };
  });
  assert.deepEqual(results, {
    denied: [true, true, true, true, true],
    restored: '  +0008 ',
  });
});
