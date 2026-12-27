// Actual new-lead route, full native form, shared coordinator and encrypted
// IndexedDB. Issuer/receipt HTTP and platform/provider ports are synthetic.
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
      export const Pressable=({children,onPress,disabled,accessibilityLabel,accessibilityRole,accessibilityState})=>React.createElement('button',{'aria-label':accessibilityLabel,role:accessibilityRole,'aria-checked':accessibilityState?.checked,onClick:onPress,disabled},children);
      export const Switch=({value,onValueChange})=>React.createElement('input',{type:'checkbox',checked:value,onChange:e=>onValueChange(e.target.checked)});
      export const ActivityIndicator=()=>React.createElement('span',null,'Loading');
      export const FlatList=({data,renderItem,keyExtractor})=>React.createElement('div',null,data.map((item,index)=>React.createElement(React.Fragment,{key:keyExtractor(item)},renderItem({item,index}))));
      export const StyleSheet={create:x=>x,flatten:x=>Object.assign({},...x)};export const Platform={OS:'web'};export const useWindowDimensions=()=>({width:1100,height:800});
    `,
    'react-native-safe-area-context': `import React from 'react';export const SafeAreaView=({children})=>React.createElement('div',null,children);`,
    'expo-router': `
      import React from 'react';export const usePathname=()=>window.fixture.route==='create'?'/lead-create':'/modules/leads';export const Link=({children,href})=>React.cloneElement(children,{onPress:()=>window.fixture.navigate(href)});
      export const useLocalSearchParams=()=>window.fixture.route;
      export const useGlobalSearchParams=()=>({});
      export const router={push:path=>window.fixture.navigate(path),back:()=>window.fixture.navigate('/modules/leads')};
    `,
    'expo-crypto': `export const randomUUID=()=>window.fixture.requestId();`,
    'fixture-workspace': `
      import {useContext} from 'react';
      export const useWorkspace=()=>useContext(window.fixture.Context);
    `,
    'fixture-client': `
      export const createLeadCreateAdmissionTransport=parent=>window.fixture.createAdmissions(parent);
      export const createLeadCreateTransport=authorize=>window.fixture.createTransport(authorize);
      export const createProjectGateAdmissionTransport=()=>{throw Error('Gate admission is outside this lead fixture');};
      export const createProjectGateV2Transport=()=>{throw Error('Gate delivery is outside this lead fixture');};
      export const createProjectSiteReportAdmissionTransport=()=>{throw Error('Report admission is outside this fixture');};
      export const createProjectSiteReportV2Transport=()=>{throw Error('Report delivery is outside this fixture');};
    `,
    'fixture-updates': `export const useUpdates=()=>window.fixture.updates;`,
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
        import LeadCreate from './app/lead-create';
        import {WorkspaceFrame} from './ui/WorkspaceFrame';
        import {openWorkspaceStore} from './data/workspace-store.web';
        import {openLeadCreateWorkspace} from './data/lead-create-workspace';
        import {LeadReadV2Transport} from './auth/lead-read-v2-transport';
        import {LeadCreateAdmissionTransport} from './auth/lead-create-admission-transport';
        import {LeadCreateTransport} from './auth/lead-create-transport';
        import {SessionEpoch} from './auth/session-epoch';
        import {bootstrapFixture,configuration} from './auth/lead-read-v2-fixture.test-support';
        import {leadCreateAdmissionFixture,leadCreateIds as ids} from '../../../packages/core/src/universal-lead-create.test-support';
        import {universalLeadCreateRequestSchema} from '@business-os/core/universal-lead-create';

        const f=window.fixture={Context:createContext(null),route:'create',calls:[],grants:[],commits:[],generation:0,holds:0,online:true,clock:1000,sequence:0,commitMode:'confirmed',questionCount:0,refreshes:0};
        const base=Date.parse('2026-12-25T12:00:00.000Z'),epoch=new SessionEpoch();
        const scope={userId:ids.user,organizationId:ids.org};
        const parents=new WeakMap(),receipts=new Map(),pending={};
        const lifecycle={isForeground:()=>true,subscribe:()=>()=>{}};
        const tokens={scope:epoch,getAccessToken:async()=> 'fixture.access.token'};
        f.requestId=()=> 'eeeeeeee-eeee-4eee-8eee-'+String(++f.sequence).padStart(12,'0');
        const instant=()=>base+f.clock-1000;
        function readAuthority(){
          const read=leadCreateAdmissionFixture().authority.readAuthority;
          read.scope={...scope};Object.assign(read.context,scope);
          read.observedAt=new Date(instant()).toISOString();read.expiresAt=new Date(instant()+900000).toISOString();
          return read;
        }
        function bootstrap(){const value=bootstrapFixture();value.scope={...scope};value.authority=readAuthority();value.snapshot.records=[];value.snapshot.recordCount=0;return value;}
        function admission(location){
          const purpose=location.searchParams.get('purpose'),value=leadCreateAdmissionFixture(purpose);
          value.requestId=location.searchParams.get('requestId');value.scope={...scope};
          value.authority.scope={...scope};value.authority.readAuthority=readAuthority();
          value.authority.observedAt=new Date(instant()).toISOString();value.authority.expiresAt=new Date(instant()+300000).toISOString();
          if(!purpose.endsWith('directory')){
            const draftId=location.searchParams.get('draftId');value.authority.target.draftId=draftId;value.authority.capabilities[0].scope.id=draftId;
            if(purpose==='command')f.lastDraftId=draftId;
          }
          if(value.catalog)for(let i=0;i<f.questionCount;i++)value.catalog.requirementFields.push({id:'cccccccc-cccc-4ccc-8ccc-'+String(i+1).padStart(12,'0'),version:1,name:'Extra question '+(i+1),key:'extra_'+i,sortOrder:i,active:true,required:false,industryId:null,fieldType:i===0?'number':'text',options:[],service:null});
          return value;
        }
        f.hold=action=>{let release;const promise=new Promise(done=>release=done);pending[action]={promise,release};};
        f.release=action=>{pending[action]?.release();delete pending[action];};
        const request=async(url,init)=>{
          const location=new URL(url),action=location.pathname.split('/').at(-1);
          const call={action,purpose:location.searchParams.get('purpose'),url,body:init?.body??null,aborted:false};f.calls.push(call);
          init?.signal?.addEventListener('abort',()=>{call.aborted=true;},{once:true});
          let response;
          if(action==='snapshot'){const value=bootstrap();value.requestId=location.searchParams.get('requestId');response=Response.json(value);}
          else if(action==='admission')response=Response.json(admission(location));
          else if(action==='commit'||action==='receipt'){
            const value=universalLeadCreateRequestSchema.parse(JSON.parse(String(init.body))),{original,origin}=value;
            let retained=receipts.get(original.id);
            if(retained&&(JSON.stringify(retained.original)!==JSON.stringify(original)||JSON.stringify(retained.origin)!==JSON.stringify(origin)))throw Error('Fixture original changed');
            if(!retained&&action==='commit'&&f.commitMode!=='unknown'){
              retained={original,origin,receipt:{operation:'lead_create',submissionId:original.id,draftId:origin.draftId,leadId:ids.lead,leadNumber:'LD-9001',committedVersion:1}};
              receipts.set(original.id,retained);
            }
            response=retained&&!(action==='commit'&&f.commitMode==='lost-after-commit')?Response.json({version:1,outcome:'confirmed',...retained}):Response.json({version:1,outcome:'unknown',original,origin,receipt:null});
          }else throw Error('Unexpected fixture route');
          if(pending[action])await pending[action].promise;
          return response;
        };
        const dependencies={request,requestId:f.requestId,lifecycle,monotonic:()=>f.clock};
        f.createAdmissions=parent=>{
          const transport=new LeadCreateAdmissionTransport(configuration,tokens,parent,dependencies);
          return {async load(...args){const value=await transport.load(...args);f.grants.push(value);return value;},async directory(...args){const value=await transport.directory(...args);f.grants.push(value);return value;}};
        };
        f.createTransport=authorize=>new LeadCreateTransport(configuration,tokens,lifecycle,authorize,request);
        f.updates={hold(){f.holds++;let released=false;return()=>{if(!released){released=true;f.holds--;}};}};
        const isCurrentScope=store=>store!==null&&store===f.currentStore&&store.isActive();
        const getStagingReadAdmission=store=>{const parent=parents.get(store);if(!isCurrentScope(store)||!parent)throw Error('Wrong owner');parent.assertInstalled(store);return parent;};
        const context=()=>({kind:'staging',store:f.currentStore,generation:f.generation,switching:f.switching??false,online:f.online,isCurrentScope,getStagingReadAdmission,noteEditingAdmitted:()=>{},refreshStagingLeads:async()=>{f.refreshes++;}});
        const notify=()=>{f.generation++;f.render?.();};
        async function open(){
          epoch.set(scope.userId,scope.organizationId);
          const parent=await new LeadReadV2Transport(configuration,tokens,dependencies).load();
          const store=await openWorkspaceStore(parent.options);await parent.install(store);
          parents.set(store,parent);store.subscribe(notify);parent.subscribeRetirement(notify);
          f.store=store;f.parent=parent;f.currentStore=store;return store;
        }
        f.advance=ms=>{f.clock+=ms;for(const grant of f.grants){try{grant.assertCurrent();}catch{}}notify();};
        f.setOnline=value=>{f.online=value;flushSync(notify);};
        f.closeReceiptChild=()=>flushSync(()=>{const grant=[...f.grants].reverse().find(value=>{try{return value.proof().purpose==='receipt-recovery';}catch{return false;}});if(!grant)throw Error('Missing receipt child');grant.close();notify();});
        f.draft=()=>f.store.getDraft('lead-create-drafts',f.lastDraftId);
        f.reopen=async()=>{
          const old=f.store;f.currentStore=null;f.switching=true;flushSync(notify);
          await old.close();f.parent.close();f.clock++;await open();f.switching=false;flushSync(notify);
        };
        f.replaceOwner=async()=>{
          const old=f.store;f.currentStore=null;f.switching=true;flushSync(notify);f.immediateReplacementText=document.body.textContent;
          epoch.clear();scope.userId=ids.enrollment;scope.organizationId=ids.request;f.clock++;
          await open();f.switching=false;flushSync(notify);await old.close().catch(()=>{});
        };
        f.rawRows=async()=>{
          const rows=[];for(const info of await indexedDB.databases()){
            if(!info.name?.startsWith('business-os-v3-verified-'))continue;
            const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(info.name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
            const values=await new Promise((resolve,reject)=>{const r=db.transaction('rows').objectStore('rows').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});rows.push(...values);db.close();
          }return rows;
        };
        function Host(){const[,render]=useState(0);f.render=()=>render(value=>value+1);f.navigate=path=>flushSync(()=>{f.route=path==='/lead-create'?'create':'register';notify();});
          useLayoutEffect(()=>{f.commits.push({owner:f.currentStore?.scope.organizationId??null,text:document.body.textContent});});
          return <f.Context.Provider value={context()}><WorkspaceFrame>{f.route==='create'?<LeadCreate/>:<button onClick={()=>f.navigate('/lead-create')}>Return to new lead</button>}</WorkspaceFrame></f.Context.Provider>;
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
      document.body.textContent.includes('Lead enquiries'),
  );
  assert.equal(await page.evaluate(() => window.fixture.bootError), undefined);
  t.after(() => assert.deepEqual(errors, []));
  return page;
}
async function start(page) {
  await page
    .getByRole('button', { name: 'Start new lead', exact: true })
    .click();
  await page.getByLabel('Name *', { exact: true }).waitFor();
}
async function valid(page, name = '  New enquiry 保留  ') {
  await page.getByLabel('Name *', { exact: true }).fill(name);
  await page.getByLabel('Phone *', { exact: true }).fill(' +91 90000 00001 ');
  await page.getByRole('radio', { name: 'residential', exact: true }).click();
  await page
    .getByLabel('Plot area (sq yards) *', { exact: true })
    .fill('0100.50');
  await page.getByRole('radio', { name: 'g1', exact: true }).click();
  await page.waitForFunction(
    async () =>
      (await window.fixture.draft())?.data.construction.floors === 'g1',
  );
}
async function submit(page) {
  await page
    .getByRole('button', { name: 'Submit new lead', exact: true })
    .click();
}

test('new-lead route requests no create access on mount; full form retains both service sections and all configured questions', async (t) => {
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
  await page.evaluate(() => {
    window.fixture.questionCount = 27;
  });
  await start(page);
  await page
    .getByLabel('Extra question 27', { exact: true })
    .fill('  Last configured answer  ');
  await page
    .getByLabel('Plot area (sq yards) *', { exact: true })
    .fill(' 00100.50 ');
  await page.getByRole('button', { name: 'Interiors', exact: true }).click();
  await page
    .getByLabel('Design style', { exact: true })
    .fill('  Warm gold 🧱  ');
  await page.getByRole('button', { name: 'Construction', exact: true }).click();
  assert.equal(
    await page.getByLabel('Plot area (sq yards) *').inputValue(),
    ' 00100.50 ',
  );
  await page.waitForFunction(
    async () =>
      (await window.fixture.draft())?.data.interior.style ===
      '  Warm gold 🧱  ',
  );
  const evidence = await page.evaluate(async () => ({
    raw: (await window.fixture.draft()).data,
    rows: JSON.stringify(await window.fixture.rawRows()),
    calls: window.fixture.calls.filter((call) =>
      ['commit', 'receipt'].includes(call.action),
    ),
  }));
  assert.equal(
    evidence.raw.customAnswers.extra_26,
    '  Last configured answer  ',
  );
  assert.equal(evidence.raw.construction.plotArea, ' 00100.50 ');
  assert.equal(evidence.rows.includes('Last configured answer'), false);
  assert.equal(evidence.rows.includes('Warm gold'), false);
  assert.equal(evidence.calls.length, 0);
});

test('incomplete raw input survives validation; corrected explicit submission confirms without fabricating a lead projection', async (t) => {
  const page = await fixture(t);
  await start(page);
  await page
    .getByLabel('Notes', { exact: true })
    .fill('  Incomplete but saved\n保留 ');
  await submit(page);
  await page
    .getByText(/Review the required contact and service details/)
    .waitFor();
  assert.equal(
    await page.getByLabel('Notes', { exact: true }).inputValue(),
    '  Incomplete but saved\n保留 ',
  );
  await page.evaluate(() => window.fixture.store.flush());
  await valid(page);
  await submit(page);
  await page
    .getByText('Lead created and confirmed by the server', { exact: true })
    .waitFor();
  await page.getByText('Lead number: LD-9001', { exact: true }).waitFor();
  assert.equal(await page.locator('input,textarea').count(), 0);
  const evidence = await page.evaluate(async () => ({
    calls: window.fixture.calls.filter((call) => call.action === 'commit'),
    records: await window.fixture.store.list('leads', { limit: 10 }),
    raw: (await window.fixture.draft()).data,
    holds: window.fixture.holds,
  }));
  assert.equal(evidence.calls.length, 1);
  const command = JSON.parse(evidence.calls[0].body);
  assert.equal(JSON.parse(command.original.body).name, 'New enquiry 保留');
  assert.equal(evidence.raw.name, '  New enquiry 保留  ');
  assert.deepEqual(evidence.records, []);
  assert.equal(evidence.holds, 0);
  await page
    .getByRole('button', { name: 'Refresh lead register', exact: true })
    .click();
  await page.waitForFunction(() => window.fixture.refreshes === 1);
});

test('offline queue survives database reopen; reconnect and draft discovery never send it automatically', async (t) => {
  const page = await fixture(t);
  await start(page);
  await valid(page);
  await page.evaluate(() => window.fixture.setOnline(false));
  await submit(page);
  await page.getByText('Queued on this device', { exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: 'Send saved lead submission', exact: true })
      .isDisabled(),
    true,
  );
  await page.evaluate(() => window.fixture.setOnline(true));
  await page.evaluate(() => window.fixture.reopen());
  await page
    .getByRole('button', { name: 'Open saved lead drafts', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Open saved lead draft 1', exact: true })
    .click();
  await page.getByText('Queued on this device', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
  await page
    .getByRole('button', { name: 'Send saved lead submission', exact: true })
    .click();
  await page
    .getByText('Lead created and confirmed by the server', { exact: true })
    .waitFor();
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    1,
  );
});

test('lost-response recovery discovers IDs after reopen, obtains exact capture access and checks receipt without resending', async (t) => {
  const page = await fixture(t);
  await page.evaluate(() => {
    window.fixture.commitMode = 'lost-after-commit';
  });
  await start(page);
  await valid(page);
  await submit(page);
  await page.getByText('Result not yet confirmed', { exact: true }).waitFor();
  const original = await page.evaluate(
    () => window.fixture.calls.find((call) => call.action === 'commit').body,
  );
  await page.evaluate(() => window.fixture.reopen());
  await page
    .getByRole('button', {
      name: 'Check previous lead submissions',
      exact: true,
    })
    .click();
  await page
    .getByRole('button', { name: 'Check lead server receipt', exact: true })
    .click();
  await page.getByText('Lead number: LD-9001', { exact: true }).waitFor();
  const evidence = await page.evaluate(() => ({
    commits: window.fixture.calls.filter((call) => call.action === 'commit'),
    receipts: window.fixture.calls.filter((call) => call.action === 'receipt'),
    admissions: window.fixture.calls
      .filter((call) => call.action === 'admission')
      .map((call) => call.purpose),
  }));
  assert.equal(evidence.commits.length, 1);
  assert.equal(evidence.receipts.length, 1);
  assert.deepEqual(
    JSON.parse(evidence.receipts[0].body).original,
    JSON.parse(original).original,
  );
  assert.deepEqual(evidence.admissions, [
    'command',
    'receipt-directory',
    'receipt-recovery',
  ]);
  // The ID directory remains live after this exact recovery child retires.
  // Generated lead data must disappear in the first resulting render.
  await page.evaluate(() => window.fixture.closeReceiptChild());
  assert.equal((await page.textContent('body')).includes('LD-9001'), false);
  assert.equal(
    await page
      .getByRole('button', { name: 'Check lead server receipt', exact: true })
      .count(),
    1,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'receipt').length,
    ),
    1,
  );
});

test('retirement hides raw input immediately; a new account never sees the former capture', async (t) => {
  const page = await fixture(t);
  await start(page);
  await valid(page, '  Private old account  ');
  await page.evaluate(() => window.fixture.advance(300001));
  await page.getByText('Lead draft access ended', { exact: true }).waitFor();
  assert.equal(await page.locator('input,textarea').count(), 0);
  assert.equal(
    (await page.textContent('body')).includes('Private old account'),
    false,
  );
  await page.evaluate(() => window.fixture.replaceOwner());
  assert.equal(
    await page.evaluate(() =>
      window.fixture.immediateReplacementText.includes('Private old account'),
    ),
    false,
  );
  await page
    .getByRole('button', { name: 'Open saved lead drafts', exact: true })
    .click();
  await page
    .getByText('No saved drafts are available under current access.', {
      exact: true,
    })
    .waitFor();
});

test('navigation remount preserves the same capture without a new grant or implicit submit', async (t) => {
  const page = await fixture(t);
  await start(page);
  await page
    .getByLabel('Name *', { exact: true })
    .fill('  Resume this capture  ');
  await page.waitForFunction(
    async () =>
      (await window.fixture.draft())?.data.name === '  Resume this capture  ',
  );
  await page
    .getByRole('button', { name: 'Back to leads', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Return to new lead', exact: true })
    .click();
  await page.getByLabel('Name *', { exact: true }).waitFor();
  assert.equal(
    await page.getByLabel('Name *', { exact: true }).inputValue(),
    '  Resume this capture  ',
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
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.action === 'commit').length,
    ),
    0,
  );
});
