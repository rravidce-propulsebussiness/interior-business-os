// Real React routes, transports, coordinator and encrypted IndexedDB. The HTTP
// issuer/receipt service and platform/provider ports are explicitly synthetic.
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
  const components = `
    import React from 'react';
    export const ui={row:{},body:{},muted:{},link:{}};
    export const Button=({title,onPress,disabled,busy})=>React.createElement('button',{onClick:onPress,disabled:disabled||busy},title);
    export const Card=({title,children})=>React.createElement('section',null,title&&React.createElement('h2',null,title),children);
    export const Screen=({title,subtitle,actions,children})=>React.createElement('main',null,React.createElement('h1',null,title),React.createElement('p',null,subtitle),actions,children);
    export const Notice=({children})=>React.createElement('p',null,children);
    export const Badge=Notice;
    export const Empty=({title,detail})=>React.createElement('section',null,React.createElement('h2',null,title),React.createElement('p',null,detail));
    export const Field=({label,value,onChange,multiline})=>React.createElement('label',null,label,React.createElement(multiline?'textarea':'input',{'aria-label':label,value,onChange:e=>onChange(e.target.value)}));
  `;
  const stubs = {
    'react-native': `
      import React from 'react';
      const wrap=tag=>({children})=>React.createElement(tag,null,children);
      export const View=wrap('div'),Text=wrap('span'),ScrollView=wrap('div');
      export const Pressable=({children,onPress,disabled,accessibilityLabel})=>React.createElement('button',{'aria-label':accessibilityLabel,onClick:onPress,disabled},children);
      export const Switch=({value,onValueChange})=>React.createElement('input',{type:'checkbox',checked:value,onChange:e=>onValueChange(e.target.checked)});
      export const ActivityIndicator=()=>React.createElement('span',null,'Loading');
      export const FlatList=({data,renderItem,keyExtractor})=>React.createElement('div',null,data.map((item,index)=>React.createElement(React.Fragment,{key:keyExtractor(item)},renderItem({item,index}))));
      export const StyleSheet={create:x=>x};
    `,
    'expo-router': `
      export const useLocalSearchParams=()=>window.fixture.route;
      export const router={push:path=>window.fixture.navigate(path),back:()=>window.fixture.navigate('/modules/leads')};
    `,
    'expo-crypto': `export const randomUUID=()=>window.fixture.requestId();`,
    'fixture-workspace': `
      import {useContext} from 'react';
      export const useWorkspace=()=>useContext(window.fixture.Context);
    `,
    'fixture-client': `
      export const authController={get scope(){throw Error('WhatsApp access is outside this lead fixture');}};
      export const createLeadEditAdmissionTransport=parent=>window.fixture.createAdmissions(parent);
      export const createLeadEditTransport=authorize=>window.fixture.createTransport(authorize);
      export const createProjectGateAdmissionTransport=()=>{throw Error('Gate admission is outside this lead fixture');};
      export const createProjectGateV2Transport=()=>{throw Error('Gate delivery is outside this lead fixture');};
      export const createProjectSiteReportAdmissionTransport=()=>{throw Error('Report admission is outside this fixture');};
      export const createProjectSiteReportV2Transport=()=>{throw Error('Report delivery is outside this fixture');};
    `,
    'fixture-updates': `export const useUpdates=()=>window.fixture.updates;`,
    'fixture-phone-dialer': `export const openPhoneDialer=async phone=>{(window.fixture.dialed??=[]).push(phone);};`,
    'fixture-components': components,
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
        import Register from './app/modules/[module]/index';
        import {openWorkspaceStore} from './data/workspace-store.web';
        import {LeadReadV2Transport} from './auth/lead-read-v2-transport';
        import {LeadEditAdmissionTransport} from './auth/lead-edit-admission-transport';
        import {LeadEditTransport} from './auth/lead-edit-transport';
        import {SessionEpoch} from './auth/session-epoch';
        import {bootstrapFixture,configuration,ids} from './auth/lead-read-v2-fixture.test-support';
        import {universalLeadEditRequestSchema} from '@business-os/core/universal-lead-edit';

        const f=window.fixture={Context:createContext(null),route:{module:'leads',id:ids.record},calls:[],grants:[],commits:[],generation:0,holds:0,online:true,clock:1000,sequence:0,serverVersion:7,commitMode:'unknown'};
        const base=Date.parse('2026-12-25T12:00:00.000Z');
        const epoch=new SessionEpoch();
        const scope={userId:ids.user,organizationId:ids.organization};
        const parents=new WeakMap();
        const lifecycle={isForeground:()=>true,subscribe:()=>()=>{}};
        const tokens={scope:epoch,getAccessToken:async()=> 'fixture.access.token'};
        const baseline={name:'  Confirmed lead A  ',phone:'+919999999999',location:'  Pune  ',notes:'Confirmed notes A'};
        const receipts=new Map();
        f.baseline=baseline;
        f.requestId=()=> '99999999-9999-4999-8999-'+String(++f.sequence).padStart(12,'0');
        const instant=()=>base+f.clock-1000;
        function bootstrap(){
          const value=bootstrapFixture();
          value.scope={...scope};
          value.authority.scope={...scope};
          Object.assign(value.authority.context,scope);
          value.authority.context.grants.push({permission:'lead.manage',scope:{kind:'organization'}});
          value.authority.observedAt=new Date(instant()).toISOString();
          value.authority.expiresAt=new Date(instant()+900000).toISOString();
          Object.assign(value.snapshot.records[0],baseline,{organization_id:scope.organizationId,version:f.serverVersion});
          return value;
        }
        function admission(location){
          const purpose=location.searchParams.get('purpose');
          const read=bootstrap().authority;
          return {
            version:1,requestId:location.searchParams.get('requestId'),scope:{...scope},purpose,
            authority:{issuer:'business-os/universal-lead-edit-admission-v1',scope:{...scope},fingerprint:(purpose==='command'?'d':'e').repeat(63)+(f.serverVersion%16).toString(16),observedAt:read.observedAt,expiresAt:new Date(instant()+300000).toISOString(),readAuthority:read,
              editEnrollment:{generation:ids.other,reviewedUntil:new Date(base+3600000).toISOString()},
              target:{leadId:ids.record,branchId:null,currentVersion:f.serverVersion,lifecycle:'open'},
              capabilities:[{domain:'lead',operation:'lead_edit',scope:{kind:'record',id:ids.record,branchId:null},...(purpose==='command'?{actions:['draft:read','draft:write','command:create'],baseVersion:f.serverVersion,fields:['name','phone','location','notes']}:{actions:['receipt:read']})}]},
            baseline:purpose==='command'?{leadId:ids.record,baseVersion:f.serverVersion,fields:{...baseline}}:null,
          };
        }
        const pending={};
        f.hold=action=>{let release;const promise=new Promise(done=>release=done);pending[action]={promise,release};};
        f.release=action=>{pending[action]?.release();delete pending[action];};
        const request=async(url,init)=>{
          const location=new URL(url);
          const action=location.pathname.split('/').at(-1);
          const call={action,url,body:init?.body??null,aborted:false};
          f.calls.push(call);
          init?.signal?.addEventListener('abort',()=>{call.aborted=true;},{once:true});
          let response;
          if(action==='snapshot'){
            const value=bootstrap();value.requestId=location.searchParams.get('requestId');response=Response.json(value);
          }else if(action==='admission') response=Response.json(admission(location));
          else if(action==='commit'||action==='receipt'){
            const {original}=universalLeadEditRequestSchema.parse(JSON.parse(String(init.body)));
            let retained=receipts.get(original.id);
            if(retained&&JSON.stringify(retained.original)!==JSON.stringify(original))throw Error('Fixture original changed');
            if(!retained&&action==='commit'&&f.commitMode!=='unknown'){
              const body=JSON.parse(original.body);
              if(body.leadId!==ids.record||body.baseVersion!==f.serverVersion)throw Error('Fixture version conflict');
              retained={original,receipt:{operation:'lead_edit',submissionId:original.id,leadId:body.leadId,baseVersion:body.baseVersion,committedVersion:body.baseVersion+1}};
              receipts.set(original.id,retained);
              Object.assign(baseline,body.fields);
              if(typeof f.canonicalNotes==='string')baseline.notes=f.canonicalNotes;
              f.serverVersion++;
            }
            response=retained&&!(action==='commit'&&f.commitMode==='lost-after-commit')
              ?Response.json({version:1,outcome:'confirmed',...retained})
              :Response.json({version:1,outcome:'unknown',original,receipt:null});
          }else throw Error('Unexpected fixture route');
          if(pending[action]) await pending[action].promise;
          return response;
        };
        const dependencies={request,requestId:f.requestId,lifecycle,monotonic:()=>f.clock};
        f.createAdmissions=parent=>{
          const transport=new LeadEditAdmissionTransport(configuration,tokens,parent,dependencies);
          return {async load(...args){const grant=await transport.load(...args);f.grants.push(grant);return grant;}};
        };
        f.createTransport=authorize=>new LeadEditTransport(configuration,tokens,lifecycle,request,authorize);
        f.updates={hold(){f.holds++;let released=false;return()=>{if(!released){released=true;f.holds--;}};}};
        const isCurrentScope=store=>store!==null&&store===f.currentStore&&store.isActive();
        const getStagingReadAdmission=store=>{const parent=parents.get(store);if(!isCurrentScope(store)||!parent)throw Error('Wrong owner');parent.assertInstalled(store);return parent;};
        const context=()=>({kind:'staging',store:f.currentStore,generation:f.generation,switching:f.switching??false,online:f.online,isCurrentScope,getStagingReadAdmission,noteEditingAdmitted:()=>{f.noted=true;},refreshStagingLeads:async()=>{},readSync:null});
        const notify=()=>{f.generation++;f.render?.();};
        async function open(){
          epoch.set(scope.userId,scope.organizationId);
          const parent=await new LeadReadV2Transport(configuration,tokens,dependencies).load();
          const store=await openWorkspaceStore(parent.options);
          await parent.install(store);
          parents.set(store,parent);
          store.subscribe(notify);
          parent.subscribeRetirement(notify);
          f.store=store;f.parent=parent;f.currentStore=store;
          return store;
        }
        f.advance=ms=>{
          f.clock+=ms;
          for(const grant of f.grants){try{grant.assertCurrent();}catch{}}
          notify();
        };
        f.setOnline=value=>{f.online=value;flushSync(notify);};
        f.replaceOwner=async()=>{
          const old=f.store;
          f.currentStore=null;f.switching=true;flushSync(notify);
          f.immediateReplacementText=document.body.textContent;
          epoch.clear();
          Object.assign(scope,{userId:ids.other,organizationId:ids.membership});
          Object.assign(baseline,{name:'Confirmed lead B',phone:'+918888888888',location:'Mumbai',notes:'Confirmed notes B'});
          f.clock++;
          await open();
          f.switching=false;flushSync(notify);
          await old.close().catch(()=>{});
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
          const[,render]=useState(0);
          f.render=()=>render(value=>value+1);
          f.navigate=path=>flushSync(()=>{const parts=path.split('/');f.route={module:parts[2],...(parts[3]?{id:parts[3]}:{})};notify();});
          useLayoutEffect(()=>{f.commits.push({owner:f.currentStore?.scope.organizationId??null,text:document.body.textContent});});
          return <f.Context.Provider value={context()}>{f.route.id?<Record/>:<Register/>}</f.Context.Provider>;
        }
        (async()=>{await open();createRoot(document.getElementById('root')).render(<Host/>);f.started=true;})().catch(error=>{f.bootError=String(error);});
      `,
    },
    plugins: [
      {
        name: 'synthetic-platform-and-provider',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) => {
            const key = /WorkspaceProvider$/.test(path)
              ? 'fixture-workspace'
              : /auth\/client$/.test(path)
                ? 'fixture-client'
                : /UpdateProvider$/.test(path)
                  ? 'fixture-updates'
                  : /(?:^|\/)phone-dialer$/.test(path)
                    ? 'fixture-phone-dialer'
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
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(
    () =>
      window.fixture?.bootError ||
      document.body.textContent.includes('Confirmed lead A'),
  );
  assert.equal(await page.evaluate(() => window.fixture.bootError), undefined);
  t.after(() => assert.deepEqual(errors, []));
  return page;
}
async function edit(page) {
  await page.getByRole('button', { name: 'Edit lead', exact: true }).click();
  await page.getByLabel('Name *', { exact: true }).waitFor();
}
async function saved(page, notes) {
  await page.getByLabel('Notes', { exact: true }).fill(notes);
  await page.waitForFunction(async (expected) => {
    const f = window.fixture;
    return (
      (await f.store.getDraft('leads', f.route.id))?.data.notes === expected
    );
  }, notes);
  await page
    .getByRole('button', { name: 'Submit lead update', exact: true })
    .waitFor({ state: 'visible' });
}
async function submit(page) {
  await page
    .getByRole('button', { name: 'Submit lead update', exact: true })
    .click();
}

test('verified contacts can open the normal dialer without general device services or internet', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => window.fixture.setOnline(false));
  const button = page.getByRole('button', {
    name: 'Normal phone call',
    exact: true,
  });
  await button.click();
  await page.waitForFunction(() => window.fixture.dialed?.length === 1);
  assert.deepEqual(await page.evaluate(() => window.fixture.dialed), [
    '+919999999999',
  ]);
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter(
          (call) => call.action === 'admission' || call.action === 'commit',
        ).length,
    ),
    0,
  );
});

test('verified routes require explicit editing and expose only four raw fields with no generic create action', async (t) => {
  const page = await fixture(t);
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'admission')
          .length,
    ),
    0,
  );
  await page.evaluate(() => window.fixture.navigate('/modules/leads'));
  await page.getByRole('button', { name: /Open.*Confirmed lead A/ }).waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: 'New local draft', exact: true })
      .count(),
    0,
  );
  await page.getByRole('button', { name: /Open.*Confirmed lead A/ }).click();
  await edit(page);
  assert.deepEqual(
    await page.locator('input,textarea').evaluateAll((nodes) =>
      nodes.map((node) => ({
        label: node.getAttribute('aria-label'),
        value: node.value,
      })),
    ),
    [
      { label: 'Name *', value: '  Confirmed lead A  ' },
      { label: 'Phone *', value: '+919999999999' },
      { label: 'Location', value: '  Pune  ' },
      { label: 'Notes', value: 'Confirmed notes A' },
    ],
  );
  await page.evaluate(() => window.fixture.navigate('/modules/leads'));
  assert.equal(
    await page
      .getByRole('button', { name: 'New local draft', exact: true })
      .count(),
    0,
  );
});

test('edit expiry removes private raw input while the separate confirmed read remains live', async (t) => {
  const page = await fixture(t);
  await edit(page);
  await saved(page, '  Unsubmitted private note 🧱\n  ');
  await page.evaluate(() => window.fixture.advance(300001));
  await page.getByText('Editing access ended', { exact: true }).waitFor();
  const state = await page.evaluate(() => ({
    text: document.body.textContent,
    values: [...document.querySelectorAll('input,textarea')].map(
      (node) => node.value,
    ),
    active: window.fixture.store.isActive(),
  }));
  assert.equal(state.active, true);
  assert.ok(!state.text.includes('Unsubmitted private note'));
  assert.deepEqual(state.values, []);
  // A retired edit grant invalidates the generation. The separate confirmed
  // read must return under the still-live read grant, not a stale snapshot.
  await page.waitForFunction(() =>
    document.body.textContent.includes('Confirmed lead A'),
  );
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.ok(
    !(await page.locator('body').textContent()).includes(
      'Unsubmitted private note',
    ),
  );
  assert.equal(
    await page
      .getByRole('button', { name: 'Submit lead update', exact: true })
      .count(),
    0,
  );
});

test('connection changes preserve the admitted lead form, fields and submit action', async (t) => {
  const page = await fixture(t);
  await edit(page);
  await saved(page, 'Preserve the same form through reconnect');
  const action = page.getByRole('button', {
    name: 'Submit lead update',
    exact: true,
  });
  const notes = page.getByLabel('Notes', { exact: true });
  await notes.evaluate((node) => {
    window.fixture.originalNotesNode = node;
  });
  const fields = () =>
    page.locator('input,textarea').evaluateAll((nodes) =>
      nodes.map((node) => ({
        label: node.getAttribute('aria-label'),
        value: node.value,
      })),
    );
  const initial = await fields();
  for (const connected of [false, true, false, true]) {
    await page.evaluate((value) => window.fixture.setOnline(value), connected);
    await action.waitFor();
    assert.deepEqual(await fields(), initial);
    assert.equal(await action.isEnabled(), true);
    assert.equal(
      await notes.evaluate((node) => node === window.fixture.originalNotesNode),
      true,
    );
  }
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
});

test('an offline immutable original is hidden on edit expiry without dispatch or plaintext storage', async (t) => {
  const page = await fixture(t);
  await edit(page);
  await saved(page, 'Private immutable offline original');
  await page.evaluate(() => window.fixture.setOnline(false));
  await submit(page);
  await page.getByText('Queued on this device', { exact: true }).waitFor();
  const persisted = await page.evaluate(async () =>
    (await window.fixture.rawRows())
      .filter((row) => row.module === 'workspace-commands')
      .map((row) => ({
        json: row.json,
        encrypted: row.ciphertext instanceof ArrayBuffer,
        id: row.id,
      })),
  );
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].json, undefined);
  assert.equal(persisted[0].encrypted, true);
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
  await page.evaluate(() => window.fixture.advance(300001));
  await page.getByText('Editing access ended', { exact: true }).waitFor();
  const text = await page.locator('body').textContent();
  assert.ok(!text.includes('Private immutable offline original'));
  assert.ok(!text.includes(persisted[0].id));
  assert.equal(
    await page
      .getByRole('button', { name: 'Send saved submission', exact: true })
      .count(),
    0,
  );
});

test('repeated UI taps retain one original and unknown receipt checks never resend it', async (t) => {
  const page = await fixture(t);
  await edit(page);
  const raw = '  Exact private note 🧱\n  ';
  await saved(page, raw);
  await page.evaluate(() => window.fixture.hold('commit'));
  await page
    .getByRole('button', { name: 'Submit lead update', exact: true })
    .evaluate((button) => {
      button.click();
      button.click();
      button.click();
    });
  await page.waitForFunction(() =>
    window.fixture.calls.some((call) => call.action === 'commit'),
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    1,
  );
  await page.evaluate(() => window.fixture.release('commit'));
  await page.getByText('Result not yet confirmed', { exact: true }).waitFor();
  await page
    .getByRole('button', {
      name: "Check this submission's result",
      exact: true,
    })
    .click();
  await page
    .getByRole('button', { name: 'Check server receipt', exact: true })
    .waitFor();
  await page
    .getByRole('button', { name: 'Check server receipt', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.fixture.calls.filter((call) => call.action === 'receipt')
        .length === 1 && window.fixture.holds === 0,
  );
  await page
    .getByRole('button', { name: 'Check server receipt', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.fixture.calls.filter((call) => call.action === 'receipt')
        .length === 2 && window.fixture.holds === 0,
  );
  const state = await page.evaluate(async () => ({
    calls: window.fixture.calls
      .filter((call) => ['commit', 'receipt'].includes(call.action))
      .map((call) => ({
        action: call.action,
        original: JSON.parse(call.body).original,
      })),
    commands: (await window.fixture.rawRows())
      .filter((row) => row.module === 'workspace-commands')
      .map((row) => row.id),
  }));
  assert.deepEqual(
    state.calls.map((call) => call.action),
    ['commit', 'receipt', 'receipt'],
  );
  assert.equal(state.commands.length, 1);
  assert.equal(state.calls[0].original.id, state.commands[0]);
  assert.equal(JSON.parse(state.calls[0].original.body).fields.notes, raw);
  for (const call of state.calls)
    assert.deepEqual(call.original, state.calls[0].original);
});

test('a confirmed submission can start a second explicit edit from the fresh server baseline', async (t) => {
  const page = await fixture(t);
  const canonical = '  Canonical baseline returned by the fresh admission  ';
  await page.evaluate((notes) => {
    window.fixture.commitMode = 'confirmed';
    window.fixture.canonicalNotes = notes;
  }, canonical);
  await edit(page);
  const first = '  First confirmed raw note 🧱\n  ';
  await saved(page, first);
  await submit(page);
  await page.getByText('Confirmed by the server', { exact: true }).waitFor();
  const completed = await page.evaluate(async () => {
    const f = window.fixture;
    return f.store.getDraftState('leads', f.route.id);
  });
  assert.equal(completed.draft, null);
  assert.ok(completed.revision >= 3);
  await page
    .getByRole('button', { name: 'Refresh editing access', exact: true })
    .click();
  await page.getByLabel('Notes', { exact: true }).waitFor();
  await page.waitForFunction(
    (expected) =>
      document.querySelector('textarea[aria-label="Notes"]')?.value ===
      expected,
    canonical,
  );
  const fresh = await page.evaluate(async () => {
    const f = window.fixture;
    return f.store.getDraftState('leads', f.route.id);
  });
  assert.equal(fresh.revision, completed.revision + 1);
  assert.equal(fresh.draft.data.notes, canonical);
  const second = '  Second confirmed raw note\n  ';
  await page.evaluate(() => {
    window.fixture.canonicalNotes = null;
  });
  await saved(page, second);
  await submit(page);
  await page.getByText('Confirmed by the server', { exact: true }).waitFor();
  const result = await page.evaluate(async () => ({
    commits: window.fixture.calls
      .filter((call) => call.action === 'commit')
      .map((call) => JSON.parse(call.body).original),
    version: window.fixture.serverVersion,
    draft: await window.fixture.store.getDraftState(
      'leads',
      window.fixture.route.id,
    ),
    encryptedCommands: (await window.fixture.rawRows())
      .filter((row) => row.module === 'workspace-commands')
      .map((row) => ({
        id: row.id,
        plain: row.json,
        encrypted: row.ciphertext instanceof ArrayBuffer,
      })),
  }));
  assert.equal(result.commits.length, 2);
  assert.notEqual(result.commits[0].id, result.commits[1].id);
  assert.deepEqual(
    result.commits.map((command) => ({
      baseVersion: JSON.parse(command.body).baseVersion,
      notes: JSON.parse(command.body).fields.notes,
    })),
    [
      { baseVersion: 7, notes: first },
      { baseVersion: 8, notes: second },
    ],
  );
  assert.equal(result.version, 9);
  assert.equal(result.draft.draft, null);
  assert.ok(result.draft.revision > fresh.revision);
  assert.equal(result.encryptedCommands.length, 2);
  for (const command of result.encryptedCommands) {
    assert.equal(command.plain, undefined);
    assert.equal(command.encrypted, true);
  }
});

test('receipt confirmation unlocks a fresh edit without replaying the uncertain original', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.fixture.commitMode = 'lost-after-commit';
  });
  await edit(page);
  const first = 'Raw note with a lost submission response';
  await saved(page, first);
  await submit(page);
  await page.getByText('Result not yet confirmed', { exact: true }).waitFor();
  await page
    .getByRole('button', {
      name: "Check this submission's result",
      exact: true,
    })
    .click();
  await page
    .getByRole('button', { name: 'Check server receipt', exact: true })
    .click();
  await page.waitForFunction(
    () =>
      window.fixture.holds === 0 &&
      !document.body.textContent.includes('Result not yet confirmed'),
  );
  await page
    .getByRole('button', { name: 'Refresh editing access', exact: true })
    .click();
  await page.getByLabel('Notes', { exact: true }).waitFor();
  await page.waitForFunction(
    (expected) =>
      document.querySelector('textarea[aria-label="Notes"]')?.value ===
      expected,
    first,
  );
  const result = await page.evaluate(() => ({
    requests: window.fixture.calls
      .filter((call) => ['commit', 'receipt'].includes(call.action))
      .map((call) => ({
        action: call.action,
        original: JSON.parse(call.body).original,
      })),
    version: window.fixture.serverVersion,
  }));
  assert.deepEqual(
    result.requests.map((request) => request.action),
    ['commit', 'receipt'],
  );
  assert.deepEqual(result.requests[0].original, result.requests[1].original);
  assert.equal(result.version, 8);
  assert.equal(
    await page
      .getByRole('button', { name: 'Submit lead update', exact: true })
      .count(),
    1,
  );
});

test('a rendered owner replacement hides old raw input and rejects a late held submission result', async (t) => {
  const page = await fixture(t);
  await edit(page);
  await saved(page, 'Private old owner submitted input');
  await page.evaluate(() => window.fixture.hold('commit'));
  await submit(page);
  await page.waitForFunction(() =>
    window.fixture.calls.some((call) => call.action === 'commit'),
  );
  await page.evaluate(() => window.fixture.replaceOwner());
  await page.waitForFunction(() =>
    document.body.textContent.includes('Confirmed lead B'),
  );
  await page.evaluate(() => window.fixture.release('commit'));
  await page.waitForFunction(() => window.fixture.holds === 0);
  const state = await page.evaluate(() => ({
    immediate: window.fixture.immediateReplacementText,
    text: document.body.textContent,
    values: [...document.querySelectorAll('input,textarea')].map(
      (node) => node.value,
    ),
    commits: window.fixture.commits.filter(
      (commit) => commit.owner === '66666666-6666-4666-8666-666666666666',
    ),
    calls: window.fixture.calls.filter((call) => call.action === 'commit'),
  }));
  for (const text of [
    state.immediate,
    state.text,
    ...state.commits.map((commit) => commit.text),
  ]) {
    assert.ok(!text.includes('Private old owner submitted input'));
    assert.ok(!text.includes('Confirmed lead A'));
  }
  assert.deepEqual(state.values, []);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].aborted, true);
});

test('a delayed editing admission cannot mount an old form after the actual React owner changes', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => window.fixture.hold('admission'));
  await page.getByRole('button', { name: 'Edit lead', exact: true }).click();
  await page.waitForFunction(() =>
    window.fixture.calls.some((call) => call.action === 'admission'),
  );
  await page.evaluate(() => window.fixture.replaceOwner());
  await page.evaluate(() => window.fixture.release('admission'));
  await page.waitForFunction(
    () =>
      window.fixture.holds === 0 &&
      document.body.textContent.includes('Confirmed lead B'),
  );
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.ok(
    !(await page.locator('body').textContent()).includes('Confirmed lead A'),
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'admission')
          .length,
    ),
    1,
  );
  assert.equal(
    await page.evaluate(() => window.fixture.store.hasEverAdmittedEdit),
    false,
  );
});
