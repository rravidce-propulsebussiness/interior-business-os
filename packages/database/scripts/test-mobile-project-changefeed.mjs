import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or report fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'project_feed_' + randomUUID().replaceAll('-', '');
const target = new URL(base);
target.pathname = '/' + database;
const connection = assertLocalTestDatabase(target.toString());
const bin = process.env.PSQL_PATH ?? 'psql';
const args = (url) => [
  '-X',
  '-qAt',
  '-v',
  'ON_ERROR_STOP=1',
  '-v',
  'VERBOSITY=verbose',
  '-d',
  url,
];
const run = (sql, url = connection) => {
  const result = spawnSync(bin, args(url), {
    input: sql,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(result.stderr || String(result.error));
  if (result.stderr) process.stderr.write(result.stderr);
  return result.stdout.trim();
};
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const owner = '11111111-1111-4111-8111-111111111111';
const begin = (actor = owner) =>
  "begin isolation level read committed;set local statement_timeout='30s';set local request.jwt.claim.sub=" +
  literal(actor ?? owner) +
  (actor === null ? ';' : ';set local role authenticated;');
const auth = (sql, actor = owner) => begin(actor) + sql + ';commit;';
const fixture = readFileSync(file('tests/single-project-flow.sql'), 'utf8');
const boundary = (marker) => {
  const index = fixture.indexOf(marker);
  assert.ok(
    index >= 0 && fixture.indexOf(marker, index + marker.length) === -1,
    'unique canonical fixture boundary: ' + marker,
  );
  return index;
};
const setupEnd = boundary(
  '-- 5. Marking and excavation with engineer measurements.',
);
const helperStart = boundary('create function pg_temp.as_user(u uuid)');
const helperEnd = boundary(
  '-- 1. Confirm project and signed agreement; advance request issued once.',
);
assert.ok(helperStart < helperEnd && helperEnd < setupEnd);
const setup = fixture.slice(0, setupEnd);
assert.ok(!/\b(?:commit|rollback)\s*;/i.test(setup));
assert.ok(setup.includes("raise notice 'PASS 4:"));
const children = new Set();
async function until(check, label) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await delay(50);
  }
  throw new Error('Timed out: ' + label);
}
function session(sql, name, actor = owner, hold = false) {
  // PostgreSQL truncates application_name at 63 bytes. Give every session a
  // bounded independent identity so descriptive labels cannot be truncated
  // into a collision or disappear from the exact waiter/holder assertion.
  const applicationName = 'feed_' + randomUUID();
  const child = spawn(bin, args(connection), {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const state = { child, output: '', error: '', closed: false, done: null };
  children.add(state);
  child.stdout.on('data', (part) => (state.output += String(part)));
  child.stderr.on('data', (part) => (state.error += String(part)));
  child.stdin.on('error', (error) => (state.error += error.message));
  state.done = new Promise((resolve) => {
    child.on('error', (error) => (state.error += error.message));
    child.on('close', (code) => {
      state.closed = true;
      children.delete(state);
      resolve({ code, output: state.output.trim(), error: state.error });
    });
  });
  const marker = 'held_' + randomUUID().replaceAll('-', '');
  child.stdin.write(
    'set application_name=' +
      literal(applicationName) +
      ';' +
      begin(actor) +
      sql +
      ';',
  );
  if (hold) child.stdin.write('select ' + literal(marker) + ';\n');
  else child.stdin.end('commit;\n');
  return {
    name: applicationName,
    done: state.done,
    diagnostic: () => ({
      label: name,
      applicationName,
      clientPid: child.pid,
      closed: state.closed,
      output: state.output.slice(-3000),
      error: state.error.slice(-3000),
    }),
    async ready() {
      await until(() => {
        if (state.closed)
          throw new Error(state.error || name + ' closed before its hold');
        return state.output.split(/\r?\n/).includes(marker);
      }, 'canonical operation completes while its transaction remains open');
    },
    assertOpen() {
      assert.ok(!state.closed, state.error || 'Competing session closed');
    },
    finish(command) {
      assert.ok(['commit', 'rollback'].includes(command));
      child.stdin.end(command + ';\n');
    },
  };
}
async function waiting(waiter, holder) {
  try {
    await until(() => {
      waiter.assertOpen();
      holder.assertOpen();
      return (
        run(
          'select count(*) from pg_stat_activity w join pg_stat_activity h on h.pid=any(pg_blocking_pids(w.pid)) where w.datname=' +
            literal(database) +
            ' and h.datname=' +
            literal(database) +
            ' and w.application_name=' +
            literal(waiter.name) +
            ' and h.application_name=' +
            literal(holder.name) +
            " and w.wait_event_type='Lock'",
        ) === '1'
      );
    }, 'exact competing session waits on the exact feed or canonical row lock');
  } catch (error) {
    const activity = run(
      'select coalesce(jsonb_agg(jsonb_build_object(' +
        "'pid',pid,'application',application_name,'state',state,'waitType',wait_event_type,'wait',wait_event," +
        "'blockedBy',pg_blocking_pids(pid),'query',left(query,1200))),'[]'::jsonb) from pg_stat_activity where datname=" +
        literal(database) +
        ' and application_name in (' +
        [waiter.name, holder.name].map(literal).join(',') +
        ')',
    );
    throw new Error(
      String(error) +
        '\n' +
        JSON.stringify({
          waiter: waiter.diagnostic(),
          holder: holder.diagnostic(),
          activity: JSON.parse(activity),
        }),
    );
  }
}
const passed = (label) => console.log('PASS: ' + label);
run('create database "' + database + '"', base);
try {
  const initialized = spawnSync(
    process.execPath,
    [
      'packages/database/scripts/verify.mjs',
      ...(verifyCanonical ? [] : ['--initialize-only']),
    ],
    {
      encoding: 'utf8',
      timeout: verifyCanonical ? 300000 : 180000,
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  const types = spawnSync(
    process.execPath,
    [
      'packages/database/scripts/generate-types.mjs',
      ...(process.argv.includes('--generate-types') ? [] : ['--check']),
    ],
    {
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, TEST_DATABASE_URL: connection },
    },
  );
  assert.equal(types.error, undefined);
  assert.equal(types.status, 0, types.stderr);
  passed('feed and field RPC types exactly match the combined applied schema');
  if (verifyCanonical)
    passed(
      'all canonical database regressions pass with deferred workspace invalidations',
    );
  run(setup + '\nreset role;\ncommit;\n');
  const project = run(
    'select id from public.projects where organization_id=' +
      literal(org) +
      " and code='demo-3bhk'",
  );
  assert.match(project, /^[0-9a-f-]{36}$/);
  const key = [org, project].map(literal).join(',');
  const current = (actor = owner) =>
    JSON.parse(
      run(
        auth(
          'select public.mobile_project_workspace_feed_context(' + key + ')',
          actor,
        ),
      ),
    );
  // Reports have independent canonical rows and shared project FK leases.
  // Unlike site_events they do not serialize first on the existing realtime
  // notification row, so these sessions exercise the feed's own commit order.
  const event = (label, id = project) =>
    'insert into private.site_reports(organization_id,project_id,report_date,completed_work,tomorrow_plan,blockers,checks_done,checks_required,worker_count,created_by) values(' +
    [org, id].map(literal).join(',') +
    ',current_date,' +
    ['Synthetic feed report ' + label, 'Continue synthetic work', '', '', '']
      .map(literal)
      .join(',') +
    ',0,' +
    literal(owner) +
    ')';
  const revision = () => BigInt(current().revision);
  const success = (result) => assert.equal(result.code, 0, result.error);
  run(readFileSync(file('tests/mobile-project-changefeed.sql'), 'utf8'));

  // The audited dependency closure comes from the installed real RPCs, not a
  // second handwritten source list that can quietly drift from the loader.
  const catalog = JSON.parse(
    run(`select jsonb_build_object(
    'functions',(select jsonb_agg(jsonb_build_object('name',n.nspname||'.'||p.proname,'definition',pg_get_functiondef(p.oid)))
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f'),
    'tables',(select jsonb_agg(n.nspname||'.'||c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private','auth') and c.relkind in ('r','p')),
    'registry',(select jsonb_agg(relation::text) from private.mobile_project_feed_dependencies),
    'broken',(select count(*) from private.mobile_project_feed_dependencies d where
      not exists(select 1 from pg_trigger t where t.tgrelid=d.relation and t.tgname='mobile_project_feed_changed' and t.tgenabled='O') or
      not exists(select 1 from pg_trigger t where t.tgrelid=d.relation and t.tgname='mobile_project_feed_truncated' and t.tgenabled='O'))) `),
  );
  const functionMap = new Map();
  for (const entry of catalog.functions)
    functionMap.set(entry.name, [
      ...(functionMap.get(entry.name) ?? []),
      entry.definition,
    ]);
  const roots = [
    'project_site_read',
    'construction_project_read',
    'construction_stage_record_read',
    'project_stage_guidance_read',
    'project_stage_checklist_read',
    'construction_stage_qc_item_read',
    'construction_quality_read',
    'construction_stage_execution_read',
    'project_material_access_read',
    'project_agreement_read',
    'project_preflight_read',
    'project_advance_read',
    'project_stage_item_schedule_read',
    'project_curing_read',
    'project_boq_items_read',
    'project_design_flow_read',
    'lead_quotation_list',
    'quotation_final_choices',
    'project_client_request_list',
    'client_portal_access_list',
    'marketplace_catalog',
    'project_stage_item_schedule_context',
    'project_site_gate_context',
    'construction_stage_execution_context',
    'project_marketplace_request_context',
    'construction_stage_qc_context',
    'project_site_report_context',
    'project_stage_field_context',
    'project_material_transition_context',
    'organization_context',
  ].map((name) => 'public.' + name);
  const visited = new Set();
  const used = new Set();
  const queue = [...roots];
  const tables = new Set(catalog.tables);
  while (queue.length) {
    const name = queue.pop();
    if (visited.has(name)) continue;
    visited.add(name);
    assert.ok(
      functionMap.has(name),
      'Canonical source RPC remains present: ' + name,
    );
    for (const definition of functionMap.get(name))
      for (const match of definition.matchAll(
        /\b(?:public|private|auth)\.[a-z_][a-z_0-9]*/g,
      )) {
        const dependency = match[0];
        if (tables.has(dependency)) used.add(dependency);
        if (functionMap.has(dependency) && !visited.has(dependency))
          queue.push(dependency);
      }
  }
  const richLoader = readFileSync(
    'apps/business-app/src/app/dashboard/projects/project-v2-data.ts',
    'utf8',
  );
  const helpers = readFileSync(
    'apps/business-app/src/app/dashboard/projects/project-workspace-completeness.ts',
    'utf8',
  );
  for (const match of (richLoader + helpers).matchAll(/\.from\('([a-z_]+)'\)/g))
    used.add('public.' + match[1]);
  const tracked = new Set(
    catalog.registry.map((name) =>
      name.includes('.') ? name : 'public.' + name,
    ),
  );
  assert.equal(catalog.broken, 0);
  assert.deepEqual(
    [...used].filter((name) => !tracked.has(name)).sort(),
    [],
    'Every source and permission relation is invalidated',
  );
  passed(
    'every transitive source permission and direct-query dependency has active invalidation triggers',
  );
  // An earlier business write deliberately commits after a later transaction.
  // Neither write IDs nor sequence allocation order can authorize feed reuse.
  let before = revision();
  const early = session(
    event('early-uncommitted'),
    'earlier business write commits later',
    null,
    true,
  );
  await early.ready();
  assert.equal(revision(), before);
  success(
    await session(
      event('later-first-commit'),
      'later business write commits first',
      null,
    ).done,
  );
  assert.equal(revision(), before + 1n);
  early.finish('commit');
  success(await early.done);
  assert.equal(revision(), before + 2n);
  passed(
    'out-of-order business starts remain monotonic in actual committed cursor order',
  );

  before = revision();
  const rolled = session(
    event('rolled-back-early'),
    'earlier write rolls back after another commit',
    null,
    true,
  );
  await rolled.ready();
  success(
    await session(
      event('independent-commit'),
      'independent committed change',
      null,
    ).done,
  );
  rolled.finish('rollback');
  success(await rolled.done);
  assert.equal(revision(), before + 1n);
  passed(
    'rollback after another committed write leaves no sequence gap or phantom event',
  );

  for (const ending of ['commit', 'rollback']) {
    before = revision();
    const holder = session(
      event('head-holder-' + ending) + ';set constraints all immediate',
      'holds the feed head before final commit',
      null,
      true,
    );
    await holder.ready();
    const contender = session(
      event('head-contender-' + ending),
      'competing independent business row reaches commit',
      null,
    );
    await waiting(contender, holder);
    assert.equal(revision(), before);
    holder.finish(ending);
    success(await holder.done);
    success(await contender.done);
    assert.equal(revision(), before + (ending === 'commit' ? 2n : 1n));
  }
  passed(
    'competing commit-boundary head locks serialize without exposing an uncommitted cursor',
  );

  const original = current();
  const held = session(
    event('ordinary-reader'),
    'uncommitted data does not block metadata readers',
    null,
    true,
  );
  await held.ready();
  const started = Date.now();
  const observed = current();
  assert.deepEqual(observed, {
    ...original,
    observed_at: observed.observed_at,
  });
  assert.ok(Date.now() - started < 3000);
  held.finish('rollback');
  success(await held.done);
  passed(
    'authorized context reads never wait for or flush another transactions pending journal',
  );

  const globalBefore = current();
  run(
    "begin;update public.profiles set full_name=full_name||' feed' where id=" +
      literal(owner) +
      ';commit;',
  );
  assert.notEqual(current().global, globalBefore.global);
  const tenantBefore = current();
  run(
    "begin;update public.customers set display_name=display_name||' feed' where id=(select customer_id from public.projects where id=" +
      literal(project) +
      ');commit;',
  );
  assert.notEqual(current().tenant, tenantBefore.tenant);
  passed(
    'shared profile and cross-project customer changes force explicit epoch resets',
  );

  const fork = current();
  run(
    'begin;update private.mobile_project_feed_heads set revision=revision-1 where organization_id=' +
      literal(org) +
      ' and project_id=' +
      literal(project) +
      ';delete from private.mobile_project_feed_events where organization_id=' +
      literal(org) +
      ' and project_id=' +
      literal(project) +
      ' and revision=' +
      literal(fork.revision) +
      ';' +
      event('restored-counter-fork') +
      ';commit;',
  );
  const forked = current();
  assert.equal(forked.source, fork.source);
  assert.equal(forked.revision, fork.revision);
  assert.notEqual(forked.change, fork.change);
  passed(
    'a restored counter fork at the same revision has a different committed change identity',
  );

  before = revision();
  run(
    Array.from(
      { length: 514 },
      (_, i) => 'begin;' + event('bounded-history-' + i) + ';commit;',
    ).join('\n'),
  );
  assert.equal(revision(), before + 514n);
  const bounded = JSON.parse(
    run(
      "select jsonb_build_object('count',count(*),'min',min(revision)) from private.mobile_project_feed_events where organization_id=" +
        literal(org) +
        ' and project_id=' +
        literal(project),
    ),
  );
  assert.equal(bounded.count, 512);
  assert.equal(BigInt(bounded.min), BigInt(current().floor) + 1n);
  passed(
    'bounded committed history advances an explicit reset floor without losing the current head',
  );

  const fresh = randomUUID();
  const createProject = (id, code) =>
    'insert into public.projects(id,organization_id,customer_id,name,code,created_by) select ' +
    [id, org].map(literal).join(',') +
    ',customer_id,' +
    [code, code, owner].map(literal).join(',') +
    ' from public.projects where id=' +
    literal(project);
  run('begin;' + createProject(fresh, 'feed-generation') + ';commit;');
  const head = () =>
    JSON.parse(
      run(
        'select to_jsonb(h) from private.mobile_project_feed_heads h where project_id=' +
          literal(fresh),
      ),
    );
  const generation = head().source;
  run(
    'begin;delete from public.projects where id=' + literal(fresh) + ';commit;',
  );
  assert.equal(head().live, false);
  assert.equal(
    run(
      'select action from private.mobile_project_feed_events where project_id=' +
        literal(fresh) +
        ' order by revision desc limit 1',
    ),
    'delete',
  );
  run('begin;' + createProject(fresh, 'feed-generation') + ';commit;');
  assert.equal(head().live, true);
  assert.notEqual(head().source, generation);
  passed(
    'delete tombstones and same-UUID recreation never revive the original source generation',
  );

  const untouched = current();
  run('begin;' + event('independent-project', fresh) + ';commit;');
  const unchangedProject = current();
  assert.deepEqual(unchangedProject, {
    ...untouched,
    observed_at: unchangedProject.observed_at,
  });
  passed(
    'an independent project write preserves every untouched project cursor component',
  );

  const overflow = Array.from({ length: 515 }, () => randomUUID());
  run(
    'begin;' +
      overflow
        .map((id, i) => createProject(id, 'feed-retired-' + i) + ';')
        .join('') +
      'commit;',
  );
  const retiredTenant = current().tenant;
  run(
    'begin;delete from public.projects where id in (' +
      overflow.map(literal).join(',') +
      ');commit;',
  );
  assert.notEqual(current().tenant, retiredTenant);
  assert.equal(
    Number(
      run(
        'select count(*) from private.mobile_project_feed_heads where organization_id=' +
          literal(org) +
          ' and not live',
      ),
    ),
    512,
  );
  passed(
    'retired project tombstones stay bounded while the tenant epoch requires complete resync',
  );

  const watchman = '77777777-7777-4777-8777-777777777777';
  const watchBefore = current(watchman);
  const revoke = session(
    'update private.site_team set active=false where project_id=' +
      literal(project) +
      ' and user_id=' +
      literal(watchman),
    'project permission revocation remains uncommitted',
    null,
    true,
  );
  await revoke.ready();
  assert.equal(current(watchman).readable, true);
  revoke.finish('commit');
  success(await revoke.done);
  assert.equal(current(watchman).readable, false);
  assert.equal(current(watchman).source, null);
  assert.notEqual(current().revision, watchBefore.revision);
  passed(
    'committed permission revocation denies reuse and retirement never renews an offline grant',
  );
  run(
    "begin;update public.organizations set default_timezone='UTC' where id=" +
      literal(org) +
      ';commit;',
  );
  for (const boundary of ['start', 'grace']) {
    const plan = randomUUID();
    const offset =
      boundary === 'start'
        ? "interval '4 seconds'"
        : "interval '-10 minutes 4 seconds'";
    run(
      'begin;insert into private.project_curing_plans(id,organization_id,project_id,stage_id,title,spec_reference,starts_on,ends_on,round_times,grace_minutes,created_by) select ' +
        [plan, org, project].map(literal).join(',') +
        ",id,'Synthetic clock plan','Synthetic approved specification'," +
        '(clock_timestamp()+' +
        offset +
        ')::date,(clock_timestamp()+' +
        offset +
        ')::date,array[(clock_timestamp()+' +
        offset +
        ')::time],10,' +
        literal(owner) +
        ' from private.construction_project_stages where project_id=' +
        literal(project) +
        ' order by sequence limit 1;commit;',
    );
    const timed = current();
    const deadline = Date.parse(timed.expires_at);
    assert.ok(deadline > Date.parse(timed.observed_at));
    assert.ok(
      deadline - Date.parse(timed.observed_at) < 4500,
      'The immediate curing transition is the projection boundary',
    );
    const status = () =>
      JSON.parse(
        run(auth('select public.project_curing_read(' + key + ')')),
      ).rounds.find((item) => item.plan_id === plan).status;
    assert.equal(status(), boundary === 'start' ? 'upcoming' : 'due');
    await delay(Math.max(0, deadline - Date.now() + 120));
    const after = current();
    assert.equal(after.revision, timed.revision);
    assert.equal(after.tenant, timed.tenant);
    assert.ok(Date.parse(after.expires_at) > deadline);
    assert.equal(status(), boundary === 'start' ? 'due' : 'missed');
  }
  passed(
    'curing start and grace transitions expire unchanged projections without any database write',
  );

  run(
    'begin;insert into public.organization_entitlements(organization_id,module_id,enabled,source,valid_from,valid_until) select ' +
      literal(org) +
      ",id,false,'manual',clock_timestamp()+interval '3 seconds',null from public.modules where key='projects' " +
      'on conflict(organization_id,module_id,source) do update set enabled=false,valid_from=excluded.valid_from,valid_until=null;commit;',
  );
  const grant = current();
  assert.ok(grant.grant_expires_at);
  await delay(
    Math.max(0, Date.parse(grant.grant_expires_at) - Date.now() + 120),
  );
  const expired = spawnSync(bin, args(connection), {
    input: auth(
      'select public.mobile_project_workspace_feed_context(' + key + ')',
    ),
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.notEqual(expired.status, 0);
  assert.match(expired.stderr, /42501/);
  passed(
    'a time-effective entitlement disable refuses cursor reuse without requiring DML at expiry',
  );

  const globalBeforeTruncate = run(
    "select marker from private.mobile_project_feed_scopes where scope_key='global'",
  );
  run('begin;truncate public.projects cascade;commit;');
  assert.notEqual(
    run(
      "select marker from private.mobile_project_feed_scopes where scope_key='global'",
    ),
    globalBeforeTruncate,
  );
  assert.equal(
    run('select count(*) from private.mobile_project_feed_heads where live'),
    '0',
  );
  assert.equal(
    run('select count(*) from private.mobile_project_feed_pending'),
    '0',
  );
  assert.equal(
    run(
      'select count(*) from (select organization_id,count(*) from private.mobile_project_feed_heads where not live group by organization_id having count(*)>512) x',
    ),
    '0',
  );
  passed(
    'transactional project truncation retains bounded tombstones and forces a global reset',
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^project_feed_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
