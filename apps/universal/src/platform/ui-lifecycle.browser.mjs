// Real React UI regressions with delayed local/native/network adapters.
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
    'test-runtime': `
      export const fixture = window.fixture = { calls: [], writes: [], replacements: [], commits: [], reloads: 0, path: '/', listeners: new Set() };
      export function deferred() { let resolve; let reject; const promise = new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; }
      fixture.stores = Object.fromEntries(['A','B'].map(key => [key, {
        key,
        mode: 'fixture',
        can() { return true; },
        isActive() { return fixture.currentStore === this; },
        lists: [],
        get references() { return this.lists.filter(call=>Object.hasOwn(call.options??{},'search')); },
        navigation: deferred(),
        list(module,options) { const pending = deferred(); this.lists.push({module,options,...pending});return pending.promise; },
        async listDrafts() { return []; },
        getDraft() { return this.navigation.promise; },
        getDraftState() { return this.navigation.promise.then(draft=>({draft,revision:draft?.revision??null})); },
        async saveDraft(module,id,data) { fixture.writes.push({owner:key,module,id,data}); },
        createDraftEditor(module,id) { return {save:data=>this.saveDraft(module,id,data),async discard(){},close(){}}; },
        async flush() {},
      }]));
      fixture.currentStore = fixture.stores.A;
      fixture.callReads=[];
      if(new URL(location.href).searchParams.get('mode')==='calling')window.fetch=(url,init)=>{const request=new URL(url);if(request.origin!=='https://staging.example.test'||request.pathname!=='/api/universal/calling/read'||init.method!=='GET')throw Error('Unexpected calling request');const pending=deferred();fixture.callReads.push({query:Object.fromEntries(request.searchParams),scope:fixture.auth.scope.capture(),signal:init.signal,...pending});return pending.promise;};
      fixture.respondCalling=(index,value)=>{const item=fixture.callReads[index];item.resolve(Response.json({version:1,requestId:item.query.requestId,scope:{userId:item.scope.userId,organizationId:item.scope.organizationId},action:item.query.action,...value}));};
    `,
    'react-native': `
      import React from 'react';
      const wrap = tag => ({children}) => React.createElement(tag,null,children);
      export const View=wrap('div'), Text=wrap('span'), ScrollView=wrap('div');
      export const Pressable=({children,onPress})=>React.createElement('button',{onClick:onPress},children);
      export const Switch=({value,onValueChange})=>React.createElement('input',{type:'checkbox',checked:value,onChange:e=>onValueChange(e.target.checked)});
      export const StyleSheet={create:x=>x,flatten:x=>Object.assign({},...x.filter(Boolean))};
      export const Platform={OS:'android'};
      export const useWindowDimensions=()=>({width:1200,height:900});
    `,
    'react-native-safe-area-context': `export {View as SafeAreaView} from 'react-native';`,
    'expo-crypto': `export const randomUUID=()=>crypto.randomUUID();`,
    'expo-router': `
      import React,{useSyncExternalStore} from 'react';import {flushSync} from 'react-dom';import {fixture} from 'test-runtime';
      const subscribe=listener=>{fixture.listeners.add(listener);return()=>fixture.listeners.delete(listener);};
      export const usePathname=()=>useSyncExternalStore(subscribe,()=>fixture.path).split('?')[0];
      export const useGlobalSearchParams=()=>Object.fromEntries(new URLSearchParams(useSyncExternalStore(subscribe,()=>fixture.path).split('?')[1]??''));
      fixture.setPath=value=>flushSync(()=>{fixture.path=value;for(const listener of fixture.listeners)listener();});
      export const router={replace:path=>fixture.replacements.push(path),push:path=>fixture.setPath(path)};
      export const Link=({children})=>React.createElement(React.Fragment,null,children);
    `,
    '../data/WorkspaceProvider': `
      import React,{createContext,useContext,useState} from 'react';import {flushSync} from 'react-dom';import {fixture} from 'test-runtime';
      const Context=createContext(null);const isCurrentScope=store=>fixture.currentStore===store;
      export function FixtureWorkspace({children}) { const [store,setStore]=useState(fixture.stores.A);const [error,setError]=useState(null);fixture.setError=setError;
        fixture.setStore=key=>flushSync(()=>{fixture.currentStore=fixture.stores[key];setStore(fixture.stores[key]);});
        return React.createElement(Context.Provider,{value:{store,account:store.key==='A'?0:1,generation:0,online:true,error,isCurrentScope}},children);
      }
      export const useWorkspace=()=>useContext(Context);
    `,
    '../auth/client': `
      import {AuthController} from './auth/auth-controller';import {parseAuthConfiguration} from './auth/config';import {fixture,deferred} from 'test-runtime';
      const users={a:'11111111-1111-4111-8111-111111111111',b:'22222222-2222-4222-8222-222222222222'};
      const configuration=parseAuthConfiguration({EXPO_PUBLIC_APP_ENV:'staging',EXPO_PUBLIC_API_ORIGIN:'https://staging.example.test',EXPO_PUBLIC_SUPABASE_URL:'https://testprojectref.supabase.co',EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_aaaaaaaaaaaaaaaaaaaaaaaaaaaa',EXPO_PUBLIC_STAGING_SUPABASE_PROJECT_REF:'testprojectref'});
      const values=new Map();
      export const authController=new AuthController({configuration,storage:{async getItem(key){return values.get(key)??null;},async setItem(key,value){values.set(key,value);},async removeItem(key){values.delete(key);}},
        google:{async signIn(){throw new Error('Unavailable');}},
        sdk:()=>({async signInWithPassword({email}){return {error:null,data:{session:{access_token:'test.access.token',refresh_token:'test-refresh',expires_at:4102444800,user:{id:users[email[0]],email}}}};},async signOut(){}}),
      });
      export const universalApi={session(query={}){const pending=deferred();fixture.calls.push({query,scope:authController.scope.capture(),...pending});return pending.promise;}};
      export const createProjectGateProjectsTransport=()=>{throw Error('Project gate selection is outside this lifecycle fixture');};
      fixture.authenticate=account=>authController.signInPassword(account+'@staging.example.test','fixture-password');
      fixture.auth=authController;
      fixture.respond=(index,organizations=[],nextCursor=null,activeContext=null)=>fixture.calls[index].resolve({version:1,user:{id:fixture.calls[index].scope.userId},organizations,pagination:{nextCursor,hasMore:nextCursor!==null},activeContext});
    `,
    '../auth/google-credentials': `export const googleAvailable=()=>false;`,
    '../platform/updates': `
      import {createUpdateCoordinator} from './platform/update-policy';import {fixture} from 'test-runtime';
      export const createExpoUpdateCoordinator=options=>createUpdateCoordinator({
        runtime:()=>({enabled:true,url:'https://updates.example.test',runtimeVersion:'fixture',channel:'staging',signingCertificateConfigured:true,signingKeyId:'fixture',antiBrickingEnabled:true,automaticNativeChecksDisabled:true}),
        async check(){return {available:true,rollback:false,runtimeVersion:'fixture',id:'fixture-update'};},
        async fetch(){return {available:true,rollback:false,runtimeVersion:'fixture',id:'fixture-update'};},
        async reload(){fixture.reloads++;},
      },options);
      export const startAutomaticUpdateChecks=()=>()=>{};
    `,
    '../ui/components': `
      import React from 'react';
      export const ui={row:{},body:{},muted:{},link:{}};
      export const Button=({title,onPress,disabled,busy})=>React.createElement('button',{onClick:onPress,disabled:disabled||busy},title);
      export const Card=({title,children})=>React.createElement('section',null,React.createElement('h2',null,title),children);
      export const Screen=({title,children})=>React.createElement('main',null,React.createElement('h1',null,title),children);
      export const Notice=({children})=>React.createElement('p',null,children);
      export const Badge=Notice;
      export const Field=({label,value,onChange,secure})=>React.createElement('label',null,label,React.createElement('input',{'aria-label':label,type:secure?'password':'text',value,onChange:e=>onChange(e.target.value)}));
    `,
  };
  stubs['./components'] = stubs['../ui/components'];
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
        import React,{useLayoutEffect,useState,useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
        import {fixture} from 'test-runtime';import {FixtureWorkspace,useWorkspace} from '../data/WorkspaceProvider';
        import '../auth/client';import SignIn from './app/login';import Dashboard from './app/index';
        import {WorkspaceFrame} from './ui/WorkspaceFrame';import {NativeFields} from './ui/NativeFields';
        import {UpdateProvider,useUpdates} from './ui/UpdateProvider';
        import {StagingCallingRead} from './ui/StagingCallingRead';
        const subscribeCalling=listener=>fixture.auth.scope.subscribe(listener);const callingEpoch=()=>fixture.auth.scope.capture().epoch;
        function CallingProbe(){const epoch=useSyncExternalStore(subscribeCalling,callingEpoch,callingEpoch);const [online,setOnline]=useState(true);fixture.setCallingOnline=setOnline;return <StagingCallingRead key={epoch} online={online} disabled={false}/>;}
        function UpdateProbe(){const updates=useUpdates();const {store}=useWorkspace();fixture.updates=updates;return <output id="status">{store.key+':'+updates.status.state}</output>;}
        function Contents(){const {store}=useWorkspace();const mode=new URL(location.href).searchParams.get('mode');
          useLayoutEffect(()=>{fixture.commits.push({store:store.key,text:document.getElementById('root').textContent});});
          if(mode==='login')return <SignIn/>;
          if(mode==='calling')return <CallingProbe/>;
          if(mode==='navigation')return <WorkspaceFrame><p>Business screen</p></WorkspaceFrame>;
          if(mode==='update')return <UpdateProvider><UpdateProbe/></UpdateProvider>;
          return <><Dashboard/><NativeFields fields={[{key:'projectId',label:'Project',reference:'projects'}]} values={{}} onChange={()=>{}}/></>;
        }
        async function start(){await fixture.authenticate('a');if(new URL(location.href).searchParams.get('mode')==='calling')fixture.auth.selectOrganization('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');createRoot(document.getElementById('root')).render(<FixtureWorkspace><Contents/></FixtureWorkspace>);fixture.started=true;}
        void start();
      `,
    },
    plugins: [
      {
        name: 'fixture-platform-io',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path }) =>
            Object.hasOwn(stubs, path)
              ? { path, namespace: 'fixture' }
              : undefined,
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
async function openFixture(t, mode) {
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
  await page.goto(`${origin}/?mode=${mode}`);
  await page.waitForFunction(
    () =>
      window.fixture?.started && document.getElementById('root').textContent,
  );
  return page;
}

async function resolveDashboardCounts(page, owner, count) {
  // Count scans may run sequentially. Resolve their public query shape, rather
  // than assuming they were dispatched alongside the independent reference UI.
  for (const moduleKey of ['leads', 'projects', 'customers']) {
    await page.waitForFunction(
      ({ owner, moduleKey }) =>
        window.fixture.stores[owner].lists.some(
          (call) =>
            call.module === moduleKey &&
            call.options?.limit === 200 &&
            !Object.hasOwn(call.options ?? {}, 'search'),
        ),
      { owner, moduleKey },
    );
    await page.evaluate(
      ({ owner, moduleKey, count }) => {
        const call = window.fixture.stores[owner].lists.find(
          (call) =>
            call.module === moduleKey &&
            call.options?.limit === 200 &&
            !Object.hasOwn(call.options ?? {}, 'search'),
        );
        call.resolve(
          Array.from({ length: count }, (_, index) => ({
            module: moduleKey,
            confirmation: 'server',
            id: String(index).padStart(4, '0'),
          })),
        );
      },
      { owner, moduleKey, count },
    );
  }
}

const orgA = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Private company A',
  slug: 'a',
  status: 'active',
  membershipId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
};
const orgB = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  name: 'Company B',
  slug: 'b',
  status: 'active',
  membershipId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc',
};

test('account replacement removes organizations and pagination before a late old response resolves', async (t) => {
  const page = await openFixture(t, 'login');
  await page.waitForFunction(() => window.fixture.calls.length === 1);
  await page.evaluate(
    (org) => window.fixture.respond(0, [org], 'next-page-a'),
    orgA,
  );
  await page.getByRole('button', { name: 'More organizations' }).click();
  await page.waitForFunction(() => window.fixture.calls.length === 2);
  await page.evaluate(() => window.fixture.authenticate('b'));
  await page.waitForFunction(() => window.fixture.calls.length === 3);
  assert.equal(await page.getByRole('button', { name: orgA.name }).count(), 0);
  assert.equal(
    await page.getByRole('button', { name: 'More organizations' }).count(),
    0,
  );
  await page.evaluate((org) => window.fixture.respond(2, [org]), orgB);
  await page.getByRole('button', { name: orgB.name }).waitFor();
  await page.evaluate(
    (org) =>
      window.fixture.respond(
        1,
        [{ ...org, name: 'Late private company A' }],
        'another-page-a',
      ),
    orgA,
  );
  await page.waitForTimeout(30);
  assert.equal(
    await page.getByRole('button', { name: 'Late private company A' }).count(),
    0,
  );
  assert.equal(
    await page.getByRole('button', { name: 'More organizations' }).count(),
    0,
  );
});

test('late organization access confirmation cannot appear in a new signed-in account', async (t) => {
  const page = await openFixture(t, 'login');
  await page.waitForFunction(() => window.fixture.calls.length === 1);
  await page.evaluate((org) => window.fixture.respond(0, [org]), orgA);
  await page.getByRole('button', { name: orgA.name }).click();
  await page.waitForFunction(() =>
    window.fixture.calls.some((call) => call.query.organizationId),
  );
  const selection = await page.evaluate(() =>
    window.fixture.calls.findIndex((call) => call.query.organizationId),
  );
  await page.evaluate(() => window.fixture.authenticate('b'));
  await page.waitForFunction(() =>
    window.fixture.auth.getSnapshot().user?.email.startsWith('b'),
  );
  await page.evaluate(
    (index) =>
      window.fixture.respond(index, [], null, { membershipStatus: 'active' }),
    selection,
  );
  await page.waitForTimeout(30);
  assert.equal(
    await page.getByText(/Access verified for Private company A/).count(),
    0,
  );
  assert.equal(await page.getByRole('button', { name: orgA.name }).count(), 0);
});

test('native startup preserves the saved destination until the router commits restoration', async (t) => {
  const page = await openFixture(t, 'navigation');
  assert.deepEqual(await page.evaluate(() => window.fixture.writes), []);
  await page.evaluate(() =>
    window.fixture.stores.A.navigation.resolve({ data: { path: '/rcc' } }),
  );
  await page.waitForFunction(() => window.fixture.replacements.length === 1);
  await page.waitForTimeout(30);
  assert.deepEqual(await page.evaluate(() => window.fixture.writes), []);
  await page.evaluate(() => window.fixture.setPath('/rcc'));
  await page.waitForFunction(() => window.fixture.writes.length === 1);
  assert.deepEqual(await page.evaluate(() => window.fixture.writes[0]), {
    owner: 'A',
    module: 'preferences',
    id: 'last-navigation',
    data: { path: '/rcc' },
  });
});

test('late native restoration cannot navigate a replacement scope or override a deep link', async (t) => {
  const page = await openFixture(t, 'navigation');
  await page.evaluate(() => {
    window.fixture.setStore('B');
    window.fixture.stores.A.navigation.resolve({ data: { path: '/rcc' } });
    window.fixture.setPath('/modules/projects');
    window.fixture.stores.B.navigation.resolve({
      data: { path: '/quotations' },
    });
  });
  await page.waitForFunction(() =>
    window.fixture.writes.some((write) => write.owner === 'B'),
  );
  assert.deepEqual(await page.evaluate(() => window.fixture.replacements), []);
  assert.deepEqual(await page.evaluate(() => window.fixture.writes), [
    {
      owner: 'B',
      module: 'preferences',
      id: 'last-navigation',
      data: { path: '/modules/projects' },
    },
  ]);
});

async function resolveInitialDirectory(page, owner, name, count) {
  // The reference response is independent of the sequential count scan.
  await page.waitForFunction(
    (owner) => window.fixture.stores[owner].references.length === 1,
    owner,
  );
  await page.evaluate(
    ({ owner, name, count }) => {
      window.fixture.stores[owner].references[0].resolve(
        Array.from({ length: count }, (_, index) => ({
          module: 'projects',
          confirmation: 'server',
          id: String(index).padStart(4, '0'),
          data: { name: name + index },
        })),
      );
    },
    { owner, name, count },
  );
  await resolveDashboardCounts(page, owner, count);
}

test('dashboard counts and reference choices disappear in the first replacement-scope commit', async (t) => {
  const page = await openFixture(t, 'directory');
  await resolveInitialDirectory(page, 'A', 'Private A project ', 7);
  await page.getByRole('button', { name: 'Private A project 0' }).waitFor();
  await page.waitForFunction(() => {
    const text = document.getElementById('root').textContent;
    return text.includes('device7') && text.includes('projects7');
  });
  await page.evaluate(() => window.fixture.setStore('B'));
  await page.waitForFunction(
    () => window.fixture.stores.B.references.length === 1,
  );
  const commits = await page.evaluate(() =>
    window.fixture.commits.filter((commit) => commit.store === 'B'),
  );
  assert.ok(commits.length > 0);
  assert.ok(
    commits.every((commit) => !commit.text.includes('Private A project')),
  );
  assert.ok(
    commits.every(
      (commit) =>
        !commit.text.includes('device7') && !commit.text.includes('projects7'),
    ),
  );
  assert.equal(
    await page.getByRole('button', { name: 'Private A project 0' }).count(),
    0,
  );
  await resolveInitialDirectory(page, 'B', 'Other project ', 2);
  await page
    .getByRole('button', { name: 'Other project 0', exact: true })
    .waitFor();
  await page.waitForFunction(() => {
    const text = document.getElementById('root').textContent;
    return text.includes('device2') && text.includes('projects2');
  });
  assert.ok(
    await page.evaluate(() =>
      window.fixture.commits
        .filter((commit) => commit.store === 'B')
        .every(
          (commit) =>
            !commit.text.includes('Private A project') &&
            !commit.text.includes('device7') &&
            !commit.text.includes('projects7'),
        ),
    ),
  );
});

test('reference choices use bounded local pages and discard results from an older search', async (t) => {
  const page = await openFixture(t, 'directory');
  await resolveInitialDirectory(page, 'A', 'Project ', 26);
  await page.getByRole('button', { name: 'Project 24', exact: true }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Project 25', exact: true }).count(),
    0,
  );
  await page.getByRole('button', { name: 'Next project choices' }).click();
  await page.waitForFunction(
    () => window.fixture.stores.A.references.length === 2,
  );
  assert.deepEqual(
    await page.evaluate(() => window.fixture.stores.A.references[1].options),
    { search: '', offset: 25, limit: 26 },
  );
  await page
    .getByRole('textbox', { name: 'Search project records' })
    .fill('Needle');
  await page.waitForFunction(
    () => window.fixture.stores.A.references.length === 3,
  );
  assert.deepEqual(
    await page.evaluate(() => window.fixture.stores.A.references[2].options),
    { search: 'Needle', offset: 0, limit: 26 },
  );
  await page.evaluate(() => {
    window.fixture.stores.A.references[2].resolve([
      {
        module: 'projects',
        confirmation: 'server',
        id: 'wrong',
        data: { id: 'other', name: 'Mismatched project' },
      },
      {
        module: 'projects',
        confirmation: 'server',
        id: 'match',
        data: { name: 'Needle project' },
      },
    ]);
    window.fixture.stores.A.references[1].resolve([
      {
        module: 'projects',
        confirmation: 'server',
        id: 'stale',
        data: { name: 'Older page result' },
      },
    ]);
  });
  await page
    .getByRole('button', { name: 'Needle project', exact: true })
    .waitFor();
  assert.equal(await page.getByText('Mismatched project').count(), 0);
  assert.equal(
    await page
      .getByRole('button', { name: 'Older page result', exact: true })
      .count(),
    0,
  );
  await page.evaluate(() => window.fixture.setStore('B'));
  await page.waitForFunction(
    () => window.fixture.stores.B.references.length === 1,
  );
  assert.equal(
    await page
      .getByRole('textbox', { name: 'Search project records' })
      .inputValue(),
    '',
  );
  assert.equal(
    await page
      .getByRole('button', { name: 'Needle project', exact: true })
      .count(),
    0,
  );
  await resolveInitialDirectory(page, 'B', 'Other project ', 2);
  await page
    .getByRole('button', { name: 'Other project 0', exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole('button', { name: 'Needle project', exact: true })
      .count(),
    0,
  );
});

test('an update waiting for local writes cannot reload after the workspace changes', async (t) => {
  const page = await openFixture(t, 'update');
  await page.evaluate(() => window.fixture.updates.check());
  await page.getByText('A:ready', { exact: true }).waitFor();
  await page.evaluate(() => {
    window.fixture.stores.A.flush = () =>
      new Promise((resolve) => {
        window.fixture.releaseFlush = resolve;
      });
    window.fixture.activation = window.fixture.updates.activate();
  });
  await page.waitForFunction(() => !!window.fixture.releaseFlush);
  await page.evaluate(() => window.fixture.setStore('B'));
  await page.evaluate(async () => {
    window.fixture.releaseFlush();
    await window.fixture.activation;
  });
  assert.equal(await page.evaluate(() => window.fixture.reloads), 0);
  assert.equal(await page.locator('#status').textContent(), 'B:unconfigured');
});

test('workspace error banner leaves the business form mounted for recovery', async (t) => {
  const page = await openFixture(t, 'navigation');
  await page.evaluate(() =>
    window.fixture.setError('Some changes could not be saved.'),
  );
  await page
    .getByText('Some changes could not be saved.', { exact: true })
    .waitFor();
  assert.equal(
    await page.getByText('Business screen', { exact: true }).isVisible(),
    true,
  );
});

test('native startup restores the saved named cutlist and tracks a new batch on the same route', async (t) => {
  const page = await openFixture(t, 'navigation');
  const first = '/cutlist?batch=batch-00000000-0000-4000-8000-000000000001';
  const second = '/cutlist?batch=batch-00000000-0000-4000-8000-000000000002';
  await page.evaluate((path) => {
    window.fixture.stores.A.navigation.resolve({ data: { path } });
  }, first);
  await page.waitForFunction(() => window.fixture.replacements.length === 1);
  assert.deepEqual(await page.evaluate(() => window.fixture.replacements), [
    first,
  ]);
  await page.evaluate((path) => window.fixture.setPath(path), first);
  await page.waitForFunction(() => window.fixture.writes.length === 1);
  await page.evaluate((path) => window.fixture.setPath(path), second);
  await page.waitForFunction(() => window.fixture.writes.length === 2);
  assert.deepEqual(
    await page.evaluate(() =>
      window.fixture.writes.map((write) => write.data.path),
    ),
    [first, second],
  );
});

const reviewedLine = '33333333-3333-4333-8333-333333333333';

async function callingFixture(t) {
  const page = await openFixture(t, 'calling');
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .waitFor();
  return page;
}

async function readCallingLines(page) {
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .click();
  await page.waitForFunction(() => window.fixture.callReads.length === 1);
  await page.evaluate(
    (line) => window.fixture.respondCalling(0, { lines: [line] }),
    reviewedLine,
  );
  return page.getByRole('button', { name: 'Check line 1 · 33333333' });
}

test('calling screen makes no automatic reads and checks only a selected reviewed line', async (t) => {
  const page = await callingFixture(t);
  assert.equal(await page.evaluate(() => window.fixture.callReads.length), 0);
  const line = await readCallingLines(page);
  await line.click();
  await page.waitForFunction(() => window.fixture.callReads.length === 2);
  assert.deepEqual(
    await page.evaluate(() => {
      const { action, connectionId, organizationId } =
        window.fixture.callReads[1].query;
      return { action, connectionId, organizationId };
    }),
    { action: 'incoming', connectionId: reviewedLine, organizationId: orgA.id },
  );
  await page.evaluate(
    (connectionId) =>
      window.fixture.respondCalling(1, {
        connectionId,
        call: { id: 'wacid.fixture', remainingMs: 2000 },
      }),
    reviewedLine,
  );
  await page.getByText(/An eligible incoming call was observed/).waitFor();
  await page.getByText(/The observed ring window expired/).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.callReads.length), 2);
});

test('calling screen retires a delayed directory on account replacement', async (t) => {
  const page = await callingFixture(t);
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .click();
  await page.waitForFunction(() => window.fixture.callReads.length === 1);
  await page.evaluate(async (organizationId) => {
    await window.fixture.authenticate('b');
    window.fixture.auth.selectOrganization(organizationId);
  }, orgB.id);
  await page.evaluate(
    (line) => window.fixture.respondCalling(0, { lines: [line] }),
    reviewedLine,
  );
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .waitFor();
  assert.equal(
    await page.getByRole('button', { name: /Check line/ }).count(),
    0,
  );
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .click();
  await page.waitForFunction(() => window.fixture.callReads.length === 2);
  assert.equal(
    await page.evaluate(() => window.fixture.callReads[1].query.organizationId),
    orgB.id,
  );
  await page.evaluate(() => window.fixture.respondCalling(1, { lines: [] }));
  await page.getByText('No reviewed connected lines available.').waitFor();
});

test('calling screen clears line choices on background and connection changes', async (t) => {
  const page = await callingFixture(t);
  const line = await readCallingLines(page);
  await line.waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await line.waitFor({ state: 'detached' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .click();
  await page.waitForFunction(() => window.fixture.callReads.length === 2);
  await page.evaluate(() => window.fixture.setCallingOnline(false));
  await page.waitForFunction(() => window.fixture.callReads[1].signal.aborted);
  await page.evaluate(
    (id) => window.fixture.respondCalling(1, { lines: [id] }),
    reviewedLine,
  );
  await page.evaluate(() => window.fixture.setCallingOnline(true));
  await page
    .getByRole('button', { name: 'Refresh reviewed calling lines' })
    .waitFor();
  assert.equal(await line.count(), 0);
});
