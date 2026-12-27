// Real React/Chromium shared-UI coverage. Store/auth/router I/O is synthetic;
// actual session orchestration, transport admission and SQLite have separate suites.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { before, after } from 'node:test';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

let browser;
let server;
let origin;
let dependencyHashes;
const hash = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');
before(async () => {
  const directory = fileURLToPath(new URL('../', import.meta.url));
  const stubs = {
    'test-runtime': `
      export function deferred() { let resolve;let reject;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});return {promise,resolve,reject}; }
      const parameters=new URL(location.href).searchParams;
      export const fixture=window.fixture={
        path:parameters.get('route')??'/modules/leads',listeners:new Set(),calls:[],apiCalls:[],openRequests:[],readRequests:[],readPauses:[],
        pending:[],delays:[],mounts:[],commits:[],networkCalls:[],history:[],datasets:{},registerCommits:[],
      };
      window.fetch=async (...args)=>{fixture.networkCalls.push(args);throw Error('No network in this UI fixture');};
      const identities={A:'11111111-1111-4111-8111-111111111111',B:'22222222-2222-4222-8222-222222222222'};
      const row=(key)=>({scope:{userId:identities[key],organizationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'},module:'leads',id:'lead-'+key,
        data:{name:key==='A'?'Private staging lead A':'Staging lead B',phone:'+91 9000000000',email:key.toLowerCase()+'@fixture.test',notes:'Authorized fixture note'},
        status:'open',revision:null,updatedAt:1000,confirmation:'server'});
      const makeStore=(key,mode)=>({key,mode,active:true,scope:row(key==='fixture'?'A':key).scope,
        can(action,module){return this.active&&(mode==='fixture'||module==='leads'&&['record:read','projection:replace','projection:delta'].includes(action));},
        isActive(){return this.active;},
        async read(method,module,query){
          fixture.calls.push({owner:key,mode,method,module,query});
          if(mode==='verified'&&!this.can('record:read',module))throw Error('Unauthorized fixture read');
          const held=fixture.delays.findIndex(item=>item.owner===key&&item.method===method);
          if(held>=0){fixture.delays.splice(held,1);const pending=deferred();fixture.pending.push({owner:key,method,module,query,...pending});return pending.promise;}
          const values=fixture.datasets[key]??[row(key==='fixture'?'A':key)];
          if(method==='get')return values.find(value=>query===value.id)??null;
          return [...values].sort((a,b)=>a.id.localeCompare(b.id)).filter(value=>(!query.search||JSON.stringify(value).toLowerCase().includes(query.search.toLowerCase()))&&
            (query.after===undefined||value.id>query.after)).slice(query.offset??0,(query.offset??0)+(query.limit??50));
        },
        list(module,query={}){return this.read('list',module,query);},get(module,id){return this.read('get',module,id);},
        draft(method,module){fixture.calls.push({owner:key,mode,method,module});if(mode==='verified')throw Error('Read-only UI called '+method);},
        async listDrafts(module){this.draft('listDrafts',module);return [];},
        async getDraft(module){this.draft('getDraft',module);return null;},
        async getDraftState(module){this.draft('getDraftState',module);return {draft:null,revision:null};},
        async saveDraft(module){this.draft('saveDraft',module);},
        createDraftEditor(module){this.draft('createDraftEditor',module);return {save:async()=>{},discard:async()=>{},close(){}};},
        async flush(){},subscribe(){return()=>{};},async close(){this.active=false;},
      });
      fixture.stores={A:makeStore('A','verified'),B:makeStore('B','verified'),fixture:makeStore('fixture','fixture')};
      fixture.record=row;
      fixture.rows=(key,name,count)=>Array.from({length:count},(_,index)=>({...row(key==='fixture'?'A':key),id:key+'-'+String(index).padStart(4,'0'),data:{name:name+String(index).padStart(4,'0')}}));
      const failedFixture=parameters.get('workspace')==='failed-fixture';
      const fixtureMode=failedFixture||fixture.path==='/login'||parameters.get('workspace')==='fixture';
      fixture.snapshot={store:failedFixture?null:fixture.stores[fixtureMode?'fixture':'A'],kind:fixtureMode?'fixture':'staging',
        account:0,generation:0,switching:false,online:!failedFixture,error:failedFixture?'Storage stage: key-file-inspection.':null,devices:null,syncEnabled:false,admission:{recordCount:1},
        readSync:fixtureMode?null:{paused:false,refreshing:false,lastResult:null}};
    `,
    'react-native': `
      import React from 'react';
      export const View=({children,testID})=>React.createElement('div',{'data-testid':testID},children);
      export const Text=({children,accessibilityRole,accessibilityLabel})=>React.createElement(accessibilityRole==='header'?'h2':'span',
        {role:accessibilityRole==='alert'?'alert':undefined,'aria-label':accessibilityLabel},children);
      export const ScrollView=View;
      export const Pressable=({children,onPress,disabled,accessibilityRole,accessibilityLabel,href,testID})=>React.createElement(accessibilityRole==='link'?'a':'button',
        {href:accessibilityRole==='link'?(href??'#'):undefined,disabled,'aria-label':accessibilityLabel,'data-testid':testID,
          onClick:event=>{event.preventDefault();if(!disabled)onPress?.();}},children);
      export const TextInput=({value,onChangeText,accessibilityLabel,placeholder,secureTextEntry,multiline})=>React.createElement(multiline?'textarea':'input',
        {value,'aria-label':accessibilityLabel,placeholder,type:secureTextEntry?'password':'text',onChange:event=>onChangeText?.(event.target.value)});
      export const Switch=({value,onValueChange})=>React.createElement('input',{type:'checkbox',checked:value,onChange:event=>onValueChange(event.target.checked)});
      export const ActivityIndicator=()=>React.createElement('span',{role:'status'},'Loading');
      export const FlatList=({data,renderItem,keyExtractor})=>React.createElement('div',null,data.map(item=>React.createElement(React.Fragment,{key:keyExtractor(item)},renderItem({item}))));
      export const StyleSheet={create:value=>value,flatten:value=>Array.isArray(value)?Object.assign({},...value.flat(Infinity).filter(Boolean)):value};
      export const Platform={OS:'web'};
      export const useWindowDimensions=()=>({width:1200,height:900});
    `,
    'react-native-safe-area-context': `export {View as SafeAreaView} from 'react-native';`,
    'expo-crypto': `
      import {fixture} from 'test-runtime';
      export const randomUUID=()=>{
        if(fixture.whatsappRequestId&&fixture.path==='/modules/whatsapp')return fixture.whatsappRequestId;
        throw Error('Read-only UI requested an unexpected identity');
      };
    `,
    'expo-router': `
      import React,{useSyncExternalStore} from 'react';import {flushSync} from 'react-dom';import {fixture} from 'test-runtime';
      const subscribe=listener=>{fixture.listeners.add(listener);return()=>fixture.listeners.delete(listener);};
      export const usePathname=()=>useSyncExternalStore(subscribe,()=>fixture.path);
      export const useGlobalSearchParams=()=>({});
      fixture.navigate=path=>flushSync(()=>{fixture.history.push(fixture.path);fixture.path=path;for(const listener of fixture.listeners)listener();});
      export const router={push:fixture.navigate,replace:fixture.navigate,back:()=>fixture.navigate(fixture.history.pop()??'/modules/leads')};
      export function useLocalSearchParams(){const path=usePathname().split('/');return {module:path[2],id:path[3]};}
      export const Link=({children,href})=>React.cloneElement(React.Children.only(children),{href,onPress:()=>router.push(href)});
    `,
    workspace: `
      import React,{createContext,useContext,useLayoutEffect,useState} from 'react';import {flushSync} from 'react-dom';import {fixture,deferred} from 'test-runtime';
      const Context=createContext(null);
      const isCurrentScope=(store,devices,generation)=>!!store&&store===fixture.snapshot.store&&store.isActive()&&!fixture.snapshot.switching&&(generation===undefined||generation===fixture.snapshot.generation);
      const getStagingReadAdmission=()=>{throw Error('This read-only fixture has no runtime edit parent');};
      let publish=()=>{throw Error('Fixture provider not mounted');};
      const openStagingWorkspace=async()=>{const pending=deferred();fixture.openRequests.push(pending);publish({switching:true});await pending.promise;publish({store:fixture.stores.A,kind:'staging',switching:false,readSync:{paused:false,refreshing:false,lastResult:null}});};
      const returnToTestWorkspace=async()=>publish({store:fixture.stores.fixture,kind:'fixture',switching:false,error:null,readSync:null});
      const refreshStagingLeads=async()=>{const owner=fixture.snapshot.store;if(!isCurrentScope(owner))return 'revoked';const pending=deferred();fixture.readRequests.push(pending);
        publish({readSync:{...fixture.snapshot.readSync,refreshing:true}});const result=await pending.promise;
        if(isCurrentScope(owner))publish({readSync:{...fixture.snapshot.readSync,refreshing:false,lastResult:result}});return result;};
      const setStagingReadsPaused=paused=>{fixture.readPauses.push(paused);publish({readSync:{...fixture.snapshot.readSync,paused}});};
      export function FixtureWorkspace({children}){
        const [snapshot,setSnapshot]=useState(fixture.snapshot);
        useLayoutEffect(()=>{
          publish=patch=>flushSync(()=>{fixture.snapshot={...fixture.snapshot,...patch};setSnapshot(fixture.snapshot);});
          fixture.publish=publish;
          fixture.expire=()=>{fixture.snapshot.store.active=false;publish({store:null,kind:'staging',error:'Staging access ended'});return document.getElementById('root').textContent;};
          fixture.switchScope=()=>{fixture.snapshot.store.active=false;publish({store:fixture.stores.B,kind:'staging',generation:fixture.snapshot.generation+1});return document.getElementById('root').textContent;};
          fixture.beginSwitch=()=>{publish({switching:true});return document.getElementById('root').textContent;};
          fixture.refresh=()=>publish({generation:fixture.snapshot.generation+1});
        },[]);
        return React.createElement(Context.Provider,{value:{...snapshot,isCurrentScope,getStagingReadAdmission,openStagingWorkspace,returnToTestWorkspace,refreshStagingLeads,setStagingReadsPaused}},children);
      }
      export const useWorkspace=()=>useContext(Context);
    `,
    auth: `
      import {AuthController} from './auth/auth-controller';import {parseAuthConfiguration} from './auth/config';import {fixture,deferred} from 'test-runtime';
      const configuration=parseAuthConfiguration({EXPO_PUBLIC_APP_ENV:'staging',EXPO_PUBLIC_API_ORIGIN:'https://staging.example.test',EXPO_PUBLIC_SUPABASE_URL:'https://testprojectref.supabase.co',EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_aaaaaaaaaaaaaaaaaaaaaaaaaaaa',EXPO_PUBLIC_STAGING_SUPABASE_PROJECT_REF:'testprojectref'});
      const values=new Map();
      export const authController=new AuthController({configuration,storage:{async getItem(key){return values.get(key)??null;},async setItem(key,value){values.set(key,value);},async removeItem(key){values.delete(key);}},
        google:{async signIn(){throw Error('Unavailable');}},sdk:()=>({async signInWithPassword(){return {error:null,data:{session:{access_token:'fixture.access.token',refresh_token:'fixture-refresh',expires_at:4102444800,user:{id:'11111111-1111-4111-8111-111111111111',email:'reader@fixture.test'}}}};},async signOut(){}})});
      export const universalApi={session(query={}){const pending=deferred();fixture.apiCalls.push({query,...pending});return pending.promise;}};
      export const createLeadEditAdmissionTransport=()=>{throw Error('Read-only fixture requested edit admission');};
      export const createLeadEditTransport=()=>{throw Error('Read-only fixture requested command transport');};
      export const createProjectGateAdmissionTransport=()=>{throw Error('Read-only fixture requested project gate admission');};
      export const createProjectGateV2Transport=()=>{throw Error('Read-only fixture requested project gate delivery');};
      export const createProjectSiteReportAdmissionTransport=()=>{throw Error('Report admission is outside this fixture');};
      export const createProjectSiteReportV2Transport=()=>{throw Error('Report delivery is outside this fixture');};
      export const createProjectGateProjectsTransport=()=>{throw Error('Read-only fixture requested project gate selection');};
      fixture.auth=authController;
      fixture.respond=(index,organizations=[],activeContext=null)=>fixture.apiCalls[index].resolve({version:1,user:{id:authController.scope.capture().userId},organizations,pagination:{nextCursor:null,hasMore:false},activeContext});
      fixture.authenticate=()=>authController.signInPassword('reader@fixture.test','fixture-password');
    `,
    google: `export const googleAvailable=()=>false;`,
    updates: `export const useUpdates=()=>({hold(){throw Error('Read-only fixture requested a mutation hold');}});`,
    'register-hook': `
      import {useLayoutEffect} from 'react';import {flushSync} from 'react-dom';import {fixture} from 'test-runtime';
      import {useWorkspace} from 'workspace';import {useRegisterPage as actualUseRegisterPage} from 'actual-register-hook';
      // Observe the real hook's public result; no query or state behavior is replaced.
      export function useRegisterPage(module,search,offset){
        const result=actualUseRegisterPage(module,search,offset);const {store,generation}=useWorkspace();
        fixture.register=result;fixture.registerQuery={module,search,offset};
        fixture.retryRegister=()=>flushSync(()=>result.retry());
        useLayoutEffect(()=>{fixture.registerCommits.push({owner:store?.key??null,generation,module,search,offset,
          rows:result.rows.map(entry=>entry.row.data.name),loading:result.loading,error:result.error,text:document.getElementById('root').textContent});});
        return result;
      }
    `,
  };
  const result = await build({
    absWorkingDir: directory,
    write: false,
    bundle: true,
    metafile: true,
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
        import React,{useLayoutEffect} from 'react';import {createRoot} from 'react-dom/client';
        import {fixture} from 'test-runtime';import {FixtureWorkspace,useWorkspace} from 'workspace';
        import {usePathname} from 'expo-router';import 'auth';
        import {WorkspaceFrame} from './ui/WorkspaceFrame';import Register from './app/modules/[module]/index';
        import Record from './app/modules/[module]/[id]';import Modules from './app/modules/index';
        import Dashboard from './app/index';import SignIn from './app/login';
        function BusinessChild({path}){useLayoutEffect(()=>{fixture.mounts.push(path);},[path]);
          if(path==='/login')return <SignIn/>;
          if(path==='/')return <Dashboard/>;
          if(path==='/modules')return <Modules/>;
          if(/^\\/modules\\/[^/]+\\/[^/]+$/.test(path))return <Record/>;
          if(/^\\/modules\\/[^/]+$/.test(path))return <Register/>;
          return <p>Unauthorized business child mounted</p>;
        }
        function App(){const path=usePathname();const {store,switching}=useWorkspace();
          useLayoutEffect(()=>{fixture.commits.push({owner:store?.key??null,path,switching,text:document.getElementById('root').textContent});});
          return <WorkspaceFrame><BusinessChild path={path}/></WorkspaceFrame>;
        }
        async function start(){await fixture.authenticate();createRoot(document.getElementById('root')).render(<FixtureWorkspace><App/></FixtureWorkspace>);fixture.ready=true;}
        void start();
      `,
    },
    plugins: [
      {
        name: 'synthetic-boundary-adapters',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) => {
            if (path === 'actual-register-hook')
              return { path: resolve(directory, 'data/use-register-page.ts') };
            const alias = /(?:^|\/)WorkspaceProvider(?:\.tsx)?$/.test(path)
              ? 'workspace'
              : /(?:^|\/)auth\/client(?:\.ts)?$/.test(path)
                ? 'auth'
                : /(?:^|\/)auth\/google-credentials(?:\.ts)?$/.test(path)
                  ? 'google'
                  : /(?:^|\/)UpdateProvider(?:\.tsx)?$/.test(path)
                    ? 'updates'
                    : /(?:^|\/)use-register-page(?:\.ts)?$/.test(path)
                      ? 'register-hook'
                      : path;
            return Object.hasOwn(stubs, alias)
              ? { path: alias, namespace: 'fixture' }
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
  const repository = resolve(directory, '../../../');
  const inputs = Object.keys(result.metafile.inputs)
    .filter((path) => !path.startsWith('fixture:') && path !== '<stdin>')
    .map((path) => resolve(directory, path))
    .filter(
      (path) =>
        path.startsWith(repository + '/') && !path.includes('/node_modules/'),
    );
  inputs.push(fileURLToPath(import.meta.url));
  dependencyHashes = Object.fromEntries(
    [...new Set(inputs)].sort().map((path) => [path, hash(path)]),
  );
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
  if (process.env.BUSINESS_OS_REGISTER_EVIDENCE && dependencyHashes) {
    const after = Object.fromEntries(
      Object.keys(dependencyHashes).map((path) => [path, hash(path)]),
    );
    writeFileSync(
      process.env.BUSINESS_OS_REGISTER_EVIDENCE,
      JSON.stringify(
        {
          before: dependencyHashes,
          after,
          sourceFilesChanged: Object.keys(after).filter(
            (path) => after[path] !== dependencyHashes[path],
          ),
          scope:
            'Actual bundled register/UI/hook dependencies with synthetic local/auth/router adapters; no production tenant or native-device proof.',
        },
        null,
        2,
      ) + '\n',
    );
  }
});
async function openFixture(t, path = '/modules/leads', workspace = 'verified') {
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
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(
    `${origin}/?route=${encodeURIComponent(path)}&workspace=${workspace}`,
  );
  await page.waitForFunction(
    () => window.fixture?.ready && document.getElementById('root').textContent,
  );
  return page;
}
async function assertNoVerifiedDraftCalls(page) {
  assert.deepEqual(
    await page.evaluate(() =>
      window.fixture.calls.filter(
        (call) =>
          call.mode === 'verified' && !['get', 'list'].includes(call.method),
      ),
    ),
    [],
  );
  assert.deepEqual(await page.evaluate(() => window.fixture.networkCalls), []);
}

test('staging register and actual detail render confirmed leads without invoking draft methods', async (t) => {
  const page = await openFixture(t);
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: /New local draft|Prepare quotation/ })
      .count(),
    0,
  );
  for (const href of [
    '/quotations',
    '/settings',
    '/documents',
    '/operations',
    '/cutlist',
    '/boq',
    '/rcc',
    '/modules/projects',
    '/modules/customers',
  ])
    assert.equal(await page.locator(`a[href="${href}"]`).count(), 0, href);
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .click();
  await page.getByText('Current access is required', { exact: true }).waitFor();
  await page.waitForFunction(() =>
    document
      .getElementById('root')
      .textContent.includes('Private staging lead A'),
  );
  assert.equal(await page.getByRole('textbox').count(), 0);
  assert.equal(
    await page
      .getByText('Saved locally · not submitted', { exact: true })
      .count(),
    0,
  );
  assert.deepEqual(
    await page.evaluate(() =>
      window.fixture.calls
        .filter((call) => call.mode === 'verified')
        .map((call) => call.method),
    ),
    ['list', 'get'],
  );
  await assertNoVerifiedDraftCalls(page);
});

test('staging dashboard and module catalog expose only the admitted lead lane', async (t) => {
  const page = await openFixture(t, '/');
  await page.getByText('Lead register', { exact: true }).waitFor();
  for (const label of [
    'Prepare a quotation',
    'Plan production',
    'Record site work',
    'Directory drafts',
    'Local projects',
  ])
    assert.equal(
      await page.getByText(label, { exact: true }).count(),
      0,
      label,
    );
  await page.evaluate(() => window.fixture.navigate('/modules'));
  await page.getByText('Business modules', { exact: true }).waitFor();
  assert.equal(
    await page.getByText('Read-only register', { exact: true }).count(),
    1,
  );
  assert.equal(
    await page
      .getByText('Local register and draft editor', { exact: true })
      .count(),
    0,
  );
  assert.deepEqual(
    await page.evaluate(() =>
      window.fixture.calls
        .filter((call) => call.mode === 'verified')
        .map((call) => call.module),
    ),
    ['leads'],
  );
  await assertNoVerifiedDraftCalls(page);
});

test('unauthorized deep links never mount the frame business child or query its store', async (t) => {
  const page = await openFixture(t, '/quotations');
  for (const path of [
    '/quotations',
    '/settings',
    '/documents',
    '/operations',
    '/modules/projects',
    '/modules/projects/private-project',
  ]) {
    await page.evaluate((path) => window.fixture.navigate(path), path);
    await page
      .getByText(
        'This screen is not available with the current staging access.',
        { exact: true },
      )
      .waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.mounts), []);
    assert.deepEqual(await page.evaluate(() => window.fixture.calls), []);
    assert.equal(
      await page
        .getByText('Unauthorized business child mounted', { exact: true })
        .count(),
      0,
    );
  }
  await assertNoVerifiedDraftCalls(page);
});

test('WhatsApp clears a reviewed line on workspace switch', async (t) => {
  const page = await openFixture(t, '/modules/whatsapp');
  await page.getByRole('heading', { name: 'WhatsApp', exact: true }).waitFor();
  const refresh = page.getByRole('button', {
    name: 'Refresh WhatsApp lines',
  });
  assert.equal(await refresh.count(), 0);

  await page.evaluate(() => {
    const fixture = window.fixture;
    const scope = fixture.snapshot.store.scope;
    const line = '33333333-3333-4333-8333-333333333333';
    fixture.auth.selectOrganization(scope.organizationId);
    fixture.whatsappRequestId = '44444444-4444-4444-8444-444444444444';
    window.fetch = async (input, options) => {
      const url = new URL(input);
      const action = url.searchParams.get('action');
      fixture.networkCalls.push({
        path: url.pathname,
        action,
        line: url.searchParams.get('connectionId'),
        authorized:
          options.headers.Authorization === 'Bearer fixture.access.token',
        ...(action === 'thread'
          ? {
              contactId: url.searchParams.get('contactId'),
              waId: url.searchParams.get('waId'),
            }
          : {}),
      });
      const base = { version: 1, scope, requestId: fixture.whatsappRequestId };
      if (action === 'lines')
        return Response.json({ ...base, action, lines: [line] });
      if (action === 'incoming')
        return Response.json({
          ...base,
          action,
          connectionId: line,
          call: null,
        });
      if (fixture.holdWhatsApp)
        await new Promise((resolve) => {
          fixture.releaseWhatsApp = resolve;
        });
      const contact = {
        id: '55555555-5555-4555-8555-555555555555',
        wa_id: '12025550107',
        name: 'Synthetic conversation',
        opted_out: false,
        last_message_at: '2026-12-27T00:00:00Z',
      };
      const preview = {
        ...base,
        action,
        connectionId: line,
        complete: false,
        deletionsAuthoritative: false,
      };
      if (action === 'thread')
        return Response.json({
          ...preview,
          contact,
          rows: [
            {
              id: '66666666-6666-4666-8666-666666666666',
              direction: 'inbound',
              type: 'text',
              body: 'Synthetic conversation message',
              status: '',
              occurred_at: '2026-12-27T00:00:00Z',
            },
          ],
        });
      return Response.json({
        ...preview,
        page: 1,
        hasMore: false,
        rows: [
          {
            ...contact,
            unread: true,
            last_message: 'Synthetic conversation preview',
            last_direction: 'inbound',
            last_status: '',
            last_type: 'text',
          },
        ],
      });
    };
    fixture.refresh();
  });
  await refresh.waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.networkCalls), []);
  await page
    .getByRole('button', { name: 'Incoming calls', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .click();
  await page.getByRole('button', { name: 'Check line 1 · 33333333' }).click();
  await page
    .getByText('No eligible incoming call was observed at this check.')
    .waitFor();
  await page
    .getByRole('button', { name: 'Conversations', exact: true })
    .click();
  await refresh.click();
  await page.getByRole('button', { name: 'Open inbox 1 · 33333333' }).click();
  await page
    .getByText('Synthetic conversation preview', { exact: true })
    .waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.networkCalls), [
    {
      action: 'lines',
      path: '/api/universal/calling/read',
      line: null,
      authorized: true,
    },
    {
      action: 'incoming',
      path: '/api/universal/calling/read',
      line: '33333333-3333-4333-8333-333333333333',
      authorized: true,
    },
    {
      action: 'lines',
      path: '/api/universal/calling/read',
      line: null,
      authorized: true,
    },
    {
      action: 'inbox',
      path: '/api/universal/whatsapp/read',
      line: '33333333-3333-4333-8333-333333333333',
      authorized: true,
    },
  ]);
  assert.deepEqual(await page.evaluate(() => window.fixture.calls), []);

  const search = page.getByRole('textbox', {
    name: 'Search this conversation page',
  });
  await search.fill('Synthetic');
  await page.getByRole('button', { name: 'Unread only', exact: true }).click();
  await page
    .getByRole('button', { name: 'Synthetic conversation', exact: true })
    .click();
  await page
    .getByText('Synthetic conversation message', { exact: true })
    .waitFor();
  const threadRead = await page.evaluate(() =>
    window.fixture.networkCalls.at(-1),
  );
  assert.deepEqual(threadRead, {
    action: 'thread',
    path: '/api/universal/whatsapp/read',
    line: '33333333-3333-4333-8333-333333333333',
    authorized: true,
    contactId: '55555555-5555-4555-8555-555555555555',
    waId: '12025550107',
  });
  await page.getByRole('button', { name: 'Back to conversations' }).click();
  await search.waitFor();
  assert.equal(await search.inputValue(), 'Synthetic');
  const showAll = page.getByRole('button', { name: 'Show all conversations' });
  assert.equal(await showAll.count(), 1);

  await page.evaluate(() => {
    window.fixture.holdWhatsApp = true;
  });
  await page.getByRole('button', { name: 'Open inbox 1 · 33333333' }).click();
  await page.waitForFunction(() => window.fixture.releaseWhatsApp);
  const switched = await page.evaluate(() => {
    const result = window.fixture.switchScope();
    window.fixture.releaseWhatsApp();
    return result;
  });
  assert.doesNotMatch(switched, /Synthetic conversation|33333333/);
  assert.equal(await refresh.count(), 0);
  assert.equal(
    await page.getByText('Synthetic conversation preview').count(),
    0,
  );
});

for (const detail of [false, true]) {
  for (const reason of ['expiry', 'scope']) {
    test(`staging ${detail ? 'detail' : 'register'} removes old rows in the first ${reason} commit and ignores its late read`, async (t) => {
      const path = detail ? '/modules/leads/lead-A' : '/modules/leads';
      const page = await openFixture(t, path);
      await page.waitForFunction(() =>
        document
          .getElementById('root')
          .textContent.includes('Private staging lead A'),
      );
      await page.evaluate(
        (method) => {
          window.fixture.delays.push({ owner: 'A', method });
          window.fixture.refresh();
        },
        detail ? 'get' : 'list',
      );
      await page.waitForFunction(() => window.fixture.pending.length === 1);
      const firstCommit = await page.evaluate(
        (reason) =>
          reason === 'expiry'
            ? window.fixture.expire()
            : window.fixture.switchScope(),
        reason,
      );
      assert.equal(firstCommit.includes('Private staging lead A'), false);
      await page.evaluate((detail) => {
        const late = {
          ...window.fixture.record('A'),
          data: { name: 'Late private staging A' },
        };
        window.fixture.pending[0].resolve(detail ? late : [late]);
      }, detail);
      await page.waitForTimeout(20);
      assert.equal(await page.getByText(/Late private staging A/).count(), 0);
      assert.equal(
        (await page.locator('#root').textContent()).includes(
          'Private staging lead A',
        ),
        false,
      );
      if (reason === 'scope' && !detail)
        await page
          .getByRole('button', { name: 'Open Staging lead B' })
          .waitFor();
      await assertNoVerifiedDraftCalls(page);
    });
  }
}

test('starting a voluntary workspace switch hides a loaded detail before its async release', async (t) => {
  const page = await openFixture(t, '/modules/leads/lead-A');
  await page.waitForFunction(() =>
    document
      .getElementById('root')
      .textContent.includes('Private staging lead A'),
  );
  const duringSwitch = await page.evaluate(() => window.fixture.beginSwitch());
  assert.equal(duringSwitch.includes('Private staging lead A'), false);
  await assertNoVerifiedDraftCalls(page);
});

test('organization directory lookup and selection require explicit Open staging leads before opening records', async (t) => {
  const page = await openFixture(t, '/login');
  const organization = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Fixture staging organization',
    slug: 'fixture',
    status: 'active',
    membershipId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
  };
  await page.waitForFunction(() => window.fixture.apiCalls.length === 1);
  await page.evaluate(
    (organization) => window.fixture.respond(0, [organization]),
    organization,
  );
  assert.equal(
    await page.getByRole('button', { name: 'Open staging leads' }).isDisabled(),
    true,
  );
  await page.getByRole('button', { name: organization.name }).click();
  await page.waitForFunction(() =>
    window.fixture.apiCalls.some((call) => call.query.organizationId),
  );
  await page.evaluate(() => {
    const index = window.fixture.apiCalls.findIndex(
      (call) => call.query.organizationId,
    );
    window.fixture.respond(index, [], { membershipStatus: 'active' });
  });
  await page
    .getByText(/Access verified for Fixture staging organization/)
    .waitFor();
  assert.deepEqual(
    await page.evaluate(() => window.fixture.openRequests.length),
    0,
  );
  assert.equal(
    await page.evaluate(() => window.fixture.snapshot.kind),
    'fixture',
  );
  assert.deepEqual(
    await page.evaluate(() =>
      window.fixture.calls.filter((call) => call.mode === 'verified'),
    ),
    [],
  );
  await page.getByRole('button', { name: 'Open staging leads' }).click();
  await page.waitForFunction(() => window.fixture.openRequests.length === 1);
  assert.equal(
    await page.evaluate(() => window.fixture.snapshot.kind),
    'fixture',
  );
  await page.evaluate(() => window.fixture.openRequests[0].resolve());
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .waitFor();
  assert.equal(
    await page.evaluate(() => window.fixture.path),
    '/modules/leads',
  );
  await assertNoVerifiedDraftCalls(page);
});

test('staging read controls pause only automatic updates and allow one explicit paused refresh', async (t) => {
  const page = await openFixture(t);
  await page.getByRole('button', { name: 'Refresh leads' }).waitFor();
  await page.getByRole('button', { name: 'Pause automatic updates' }).click();
  await page
    .getByRole('button', { name: 'Resume automatic updates' })
    .waitFor();
  await page.getByText('Automatic updates paused.', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.readPauses), [
    true,
  ]);
  await page.getByRole('button', { name: 'Refresh leads' }).click();
  await page.waitForFunction(() => window.fixture.readRequests.length === 1);
  assert.equal(
    await page.getByRole('button', { name: 'Refresh leads' }).isDisabled(),
    true,
  );
  assert.equal(
    await page.evaluate(() => window.fixture.openRequests.length),
    0,
  );
  await page.evaluate(() => window.fixture.readRequests[0].resolve('updated'));
  await page
    .getByText('Last check completed · leads updated.', { exact: true })
    .waitFor();
  await page.getByText('Automatic updates paused.', { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => window.fixture.snapshot.readSync.paused),
    true,
  );
  await page.evaluate(() => window.fixture.publish({ online: false }));
  assert.equal(
    await page.getByRole('button', { name: 'Refresh leads' }).isDisabled(),
    true,
  );
  await page.getByRole('button', { name: 'Resume automatic updates' }).click();
  assert.deepEqual(await page.evaluate(() => window.fixture.readPauses), [
    true,
    false,
  ]);
  assert.equal(
    await page.evaluate(() => window.fixture.readRequests.length),
    1,
  );
  await assertNoVerifiedDraftCalls(page);
});

test('read controls disappear immediately on retirement and ignore a pending result from the old view', async (t) => {
  const page = await openFixture(t);
  await page.getByRole('button', { name: 'Refresh leads' }).click();
  await page.waitForFunction(() => window.fixture.readRequests.length === 1);
  const retired = await page.evaluate(() => window.fixture.expire());
  assert.equal(retired.includes('Private staging lead A'), false);
  assert.equal(
    await page.getByRole('button', { name: 'Refresh leads' }).count(),
    0,
  );
  await page.evaluate(() => window.fixture.readRequests[0].resolve('updated'));
  await page.waitForTimeout(20);
  assert.equal(
    await page.getByRole('button', { name: 'Refresh leads' }).count(),
    0,
  );
  assert.equal(
    await page.evaluate(() => window.fixture.openRequests.length),
    0,
  );
  await assertNoVerifiedDraftCalls(page);
});

test('register retry preserves the failed search and page and performs only another local read', async (t) => {
  const page = await openFixture(t);
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .waitFor();
  await page.evaluate(() => {
    window.fixture.datasets.A = window.fixture.rows('A', 'Needle ', 30);
  });
  await page.getByRole('textbox', { name: 'Search leads' }).fill('Needle');
  await page.getByRole('button', { name: 'Open Needle 0000' }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Next page' }).isDisabled(),
    false,
  );
  await page.evaluate(() =>
    window.fixture.delays.push({ owner: 'A', method: 'list' }),
  );
  await page.getByRole('button', { name: 'Next page' }).click();
  await page.waitForFunction(() => window.fixture.pending.length === 1);
  await page.evaluate(() =>
    window.fixture.pending[0].reject(Error('Synthetic local read failure')),
  );
  await page.getByText('Local records unavailable', { exact: true }).waitFor();
  assert.equal(
    await page.getByText('No local records', { exact: true }).count(),
    0,
  );
  const failed = await page.evaluate(() => ({
    query: window.fixture.registerQuery,
    sourceQuery: window.fixture.pending[0].query,
    listCalls: window.fixture.calls.filter((call) => call.method === 'list')
      .length,
  }));
  assert.deepEqual(failed.query, {
    module: 'leads',
    search: 'Needle',
    offset: 25,
  });
  assert.equal(
    await page.getByRole('textbox', { name: 'Search leads' }).inputValue(),
    'Needle',
  );
  await page.getByText('Page 2', { exact: true }).waitFor();
  await page.evaluate(() =>
    window.fixture.delays.push({ owner: 'A', method: 'list' }),
  );
  await page.getByRole('button', { name: 'Retry local records' }).click();
  await page.waitForFunction(() => window.fixture.pending.length === 2);
  const retry = await page.evaluate(() => ({
    query: window.fixture.registerQuery,
    sourceQuery: window.fixture.pending[1].query,
    listCalls: window.fixture.calls.filter((call) => call.method === 'list')
      .length,
    error: window.fixture.register.error,
    loading: window.fixture.register.loading,
    rows: window.fixture.register.rows.length,
  }));
  assert.deepEqual(retry.query, failed.query);
  assert.deepEqual(retry.sourceQuery, failed.sourceQuery);
  assert.deepEqual(retry.sourceQuery, {
    search: 'Needle',
    offset: 25,
    limit: 26,
  });
  assert.equal(retry.listCalls, failed.listCalls + 1);
  assert.equal(retry.error, null);
  assert.equal(retry.loading, true);
  assert.equal(retry.rows, 0);
  assert.equal(
    await page.getByText('Local records unavailable', { exact: true }).count(),
    0,
  );
  await page.evaluate(() => {
    const pending = window.fixture.pending[1];
    const { offset, limit } = pending.query;
    // The delayed adapter must return the same logical page as the real store.
    pending.resolve(window.fixture.datasets.A.slice(offset, offset + limit));
  });
  await page.getByRole('button', { name: 'Open Needle 0025' }).waitFor();
  await page.getByText('Page 2', { exact: true }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Open Needle 0000' }).count(),
    0,
  );
  assert.equal(
    await page.getByRole('button', { name: 'Retry local records' }).count(),
    0,
  );
  assert.deepEqual(
    await page.evaluate(() => ({
      directory: window.fixture.apiCalls.length,
      admission: window.fixture.openRequests.length,
      transport: window.fixture.readRequests.length,
      network: window.fixture.networkCalls.length,
    })),
    { directory: 0, admission: 0, transport: 0, network: 0 },
  );
  await assertNoVerifiedDraftCalls(page);
});

test('verified register hides the old generation and attempt in their first React commits', async (t) => {
  const page = await openFixture(t);
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .waitFor();
  const generation = await page.evaluate(() => {
    window.fixture.delays.push({ owner: 'A', method: 'list' });
    window.fixture.refresh();
    return window.fixture.registerCommits.at(-1);
  });
  assert.equal(generation.owner, 'A');
  assert.equal(generation.generation, 1);
  assert.deepEqual(generation.rows, []);
  assert.equal(generation.loading, true);
  assert.equal(generation.error, null);
  assert.equal(generation.text.includes('Private staging lead A'), false);
  await page.waitForFunction(() => window.fixture.pending.length === 1);
  await page.evaluate(() =>
    window.fixture.pending[0].resolve(
      window.fixture.rows('A', 'Fresh generation ', 1),
    ),
  );
  await page
    .getByRole('button', { name: 'Open Fresh generation 0000' })
    .waitFor();
  const attempt = await page.evaluate(() => {
    window.fixture.delays.push({ owner: 'A', method: 'list' });
    window.fixture.retryRegister();
    return window.fixture.registerCommits.at(-1);
  });
  assert.equal(attempt.generation, generation.generation);
  assert.deepEqual(attempt.rows, []);
  assert.equal(attempt.loading, true);
  assert.equal(attempt.error, null);
  assert.equal(attempt.text.includes('Fresh generation 0000'), false);
  await page.waitForFunction(() => window.fixture.pending.length === 2);
  await page.evaluate(() =>
    window.fixture.pending[1].resolve(
      window.fixture.rows('A', 'Fresh attempt ', 1),
    ),
  );
  await page.getByRole('button', { name: 'Open Fresh attempt 0000' }).waitFor();
  await assertNoVerifiedDraftCalls(page);
});

for (const staleOutcome of ['success', 'failure']) {
  test(`register ignores an earlier ${staleOutcome} after a newer retry has succeeded`, async (t) => {
    const page = await openFixture(t);
    await page
      .getByRole('button', { name: 'Open Private staging lead A' })
      .waitFor();
    await page.evaluate(() => {
      window.fixture.delays.push({ owner: 'A', method: 'list' });
      window.fixture.refresh();
    });
    await page.waitForFunction(() => window.fixture.pending.length === 1);
    await page.evaluate(() => {
      window.fixture.delays.push({ owner: 'A', method: 'list' });
      window.fixture.retryRegister();
    });
    await page.waitForFunction(() => window.fixture.pending.length === 2);
    await page.evaluate(() =>
      window.fixture.pending[1].resolve(
        window.fixture.rows('A', 'Latest retry ', 1),
      ),
    );
    await page
      .getByRole('button', { name: 'Open Latest retry 0000' })
      .waitFor();
    await page.evaluate(async (outcome) => {
      const old = window.fixture.pending[0];
      if (outcome === 'success')
        old.resolve(window.fixture.rows('A', 'Obsolete read ', 1));
      else old.reject(Error('Obsolete local failure'));
      await old.promise.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }, staleOutcome);
    assert.deepEqual(
      await page.evaluate(() => ({
        rows: window.fixture.register.rows.map((entry) => entry.row.data.name),
        loading: window.fixture.register.loading,
        error: window.fixture.register.error,
      })),
      { rows: ['Latest retry 0000'], loading: false, error: null },
    );
    assert.equal(
      await page
        .getByRole('button', { name: 'Open Latest retry 0000' })
        .count(),
      1,
    );
    assert.equal(
      await page.getByText(/Obsolete read|Local records unavailable/).count(),
      0,
    );
    await assertNoVerifiedDraftCalls(page);
  });
}

test('register ignores a rejected retry after the workspace owner has changed', async (t) => {
  const page = await openFixture(t);
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .waitFor();
  await page.evaluate(() => {
    window.fixture.delays.push({ owner: 'A', method: 'list' });
    window.fixture.retryRegister();
  });
  await page.waitForFunction(() => window.fixture.pending.length === 1);
  const replacement = await page.evaluate(() => {
    const text = window.fixture.switchScope();
    return { text, commit: window.fixture.registerCommits.at(-1) };
  });
  assert.equal(replacement.text.includes('Private staging lead A'), false);
  assert.equal(replacement.commit.owner, 'B');
  assert.deepEqual(replacement.commit.rows, []);
  await page.getByRole('button', { name: 'Open Staging lead B' }).waitFor();
  await page.evaluate(async () => {
    const old = window.fixture.pending[0];
    old.reject(Error('Old owner failed after replacement'));
    await old.promise.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.deepEqual(
    await page.evaluate(() => ({
      owner: window.fixture.snapshot.store.key,
      rows: window.fixture.register.rows.map((entry) => entry.row.data.name),
      error: window.fixture.register.error,
      loading: window.fixture.register.loading,
    })),
    { owner: 'B', rows: ['Staging lead B'], error: null, loading: false },
  );
  assert.equal(
    await page
      .getByText(/Private staging lead A|Local records unavailable/)
      .count(),
    0,
  );
  await assertNoVerifiedDraftCalls(page);
});

test('fixture register keeps a successful same-query page during refresh and retry loading', async (t) => {
  const page = await openFixture(t, '/modules/leads', 'fixture');
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .waitFor();
  await page.evaluate(() => {
    window.fixture.datasets.fixture = window.fixture.rows(
      'fixture',
      'Cached fixture ',
      30,
    );
    window.fixture.refresh();
  });
  await page
    .getByRole('button', { name: 'Open Cached fixture 0000' })
    .waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Next page' }).isDisabled(),
    false,
  );
  const writesBefore = await page.evaluate(
    () =>
      window.fixture.calls.filter((call) => call.method === 'saveDraft').length,
  );
  const refreshing = await page.evaluate(() => {
    window.fixture.delays.push({ owner: 'fixture', method: 'list' });
    window.fixture.refresh();
    return window.fixture.registerCommits.at(-1);
  });
  assert.equal(refreshing.rows.length, 25);
  assert.equal(refreshing.rows[0], 'Cached fixture 0000');
  assert.equal(refreshing.loading, true);
  assert.equal(refreshing.error, null);
  assert.equal(refreshing.text.includes('Cached fixture 0000'), true);
  assert.equal(
    await page.getByRole('button', { name: 'Next page' }).isDisabled(),
    true,
  );
  await page.waitForFunction(() => window.fixture.pending.length === 1);
  await page.evaluate(() =>
    window.fixture.pending[0].resolve(
      window.fixture.rows('fixture', 'Refreshed fixture ', 30),
    ),
  );
  await page
    .getByRole('button', { name: 'Open Refreshed fixture 0000' })
    .waitFor();
  const retrying = await page.evaluate(() => {
    window.fixture.delays.push({ owner: 'fixture', method: 'list' });
    window.fixture.retryRegister();
    return window.fixture.registerCommits.at(-1);
  });
  assert.equal(retrying.rows.length, 25);
  assert.equal(retrying.rows[0], 'Refreshed fixture 0000');
  assert.equal(retrying.loading, true);
  assert.equal(retrying.error, null);
  assert.equal(retrying.text.includes('Refreshed fixture 0000'), true);
  await page.waitForFunction(() => window.fixture.pending.length === 2);
  await page.evaluate(() =>
    window.fixture.pending[1].reject(Error('Current fixture read failed')),
  );
  await page.getByText('Local records unavailable', { exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: 'Open Refreshed fixture 0000' })
      .count(),
    0,
  );
  assert.equal(
    await page.getByText('No local records', { exact: true }).count(),
    0,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.fixture.calls.filter((call) => call.method === 'saveDraft')
          .length,
    ),
    writesBefore,
  );
  assert.deepEqual(
    await page.evaluate(() => ({
      directory: window.fixture.apiCalls.length,
      admission: window.fixture.openRequests.length,
      transport: window.fixture.readRequests.length,
      network: window.fixture.networkCalls.length,
    })),
    { directory: 0, admission: 0, transport: 0, network: 0 },
  );
});

test('offline startup failure exposes a local recovery action instead of indefinite loading', async (t) => {
  const page = await openFixture(t, '/modules/leads', 'failed-fixture');
  await page.getByText('Protected local storage is unavailable.').waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Retry local storage' }).count(),
    1,
  );
  await page.getByRole('button', { name: 'Retry local storage' }).click();
  await page
    .getByRole('button', { name: 'Open Private staging lead A' })
    .waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Retry local storage' }).count(),
    0,
  );
  assert.deepEqual(await page.evaluate(() => window.fixture.networkCalls), []);
});
