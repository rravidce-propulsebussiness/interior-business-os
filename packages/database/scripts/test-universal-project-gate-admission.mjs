import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

// Real PostgreSQL on a disposable loopback database. Never enroll a hosted
// project or accept ambient production credentials. All enrollment below is
// test-only data in the database created and dropped by this process.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'universal_gate_' + randomUUID().replaceAll('-', '');
const target = new URL(base);
target.pathname = '/' + database;
const connection = assertLocalTestDatabase(target.toString());
const bin = process.env.PSQL_PATH ?? 'psql';
const args = (url = connection) => [
  '-X',
  '-qAt',
  '-v',
  'ON_ERROR_STOP=1',
  '-v',
  'VERBOSITY=verbose',
  '-d',
  url,
];
const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const json = (value) => literal(JSON.stringify(value)) + '::jsonb';
function execute(sql, url = connection, extra = []) {
  return spawnSync(bin, [...args(url), ...extra], {
    input: sql,
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
  });
}
function run(sql, url = connection, extra = []) {
  const result = execute(sql, url, extra);
  if (result.error || result.status !== 0)
    throw new Error(String(result.error ?? '') + '\n' + result.stderr);
  return result.stdout.trim();
}
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const otherOrg = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const owner = '11111111-1111-4111-8111-111111111111';
const watchman = '22222222-2222-4222-8222-222222222222';
const engineer = '33333333-3333-4333-8333-333333333333';
const zero = '00000000-0000-0000-0000-000000000000';
const requestId = randomUUID();
const auth = (sql, actor = owner, options = {}) =>
  `begin isolation level read committed${options.readOnly ? ' read only' : ''};set local statement_timeout='20s';${options.before ?? ''}` +
  `set local request.jwt.claim.sub=${literal(actor)};set local role ${options.anon ? 'anon' : 'authenticated'};${sql};commit;`;
function expectError(sql, code, actor = owner, options = {}) {
  const result = execute(auth(sql, actor, options));
  assert.notEqual(result.status, 0, 'Expected SQL error ' + code);
  assert.match(result.stderr, new RegExp('ERROR:\\s+' + code + ':'));
}
const directory = mkdtempSync(
  join(tmpdir(), 'project-gate-admission-contract-'),
);
const contractPath = join(directory, 'contract.mjs');
await build({
  entryPoints: ['packages/core/src/universal-project-gate-admission.ts'],
  outfile: contractPath,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
});
const contract = await import(pathToFileURL(contractPath).href);
const children = new Set();
function child(sql, name, open = false) {
  assert.ok(Buffer.byteLength(name) <= 63);
  const process = spawn(bin, args(), {
    env: { ...globalThis.process.env, PGAPPNAME: name },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.add(process);
  process.once('exit', () => children.delete(process));
  let stdout = '',
    stderr = '';
  process.stdout.on('data', (part) => {
    stdout += part;
  });
  process.stderr.on('data', (part) => {
    stderr += part;
  });
  const done = new Promise((resolve, reject) => {
    process.once('error', reject);
    process.once('exit', (code) =>
      resolve({ code, stdout: stdout.trim(), stderr }),
    );
  });
  if (open) process.stdin.write(sql);
  else process.stdin.end(sql);
  return { process, done, output: () => stdout };
}
async function until(check, label) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    if (check()) return;
    await delay(25);
  }
  throw new Error('Timed out waiting for ' + label);
}
const blocked = (name) =>
  run(
    `select count(*) from pg_stat_activity where application_name=${literal(name)} and wait_event_type='Lock'`,
  ) === '1';
async function hold(sql, action) {
  const holder = child(
    `begin;set local statement_timeout='30s';${sql};select 'LOCKED';\n`,
    'gate_hold_' + randomUUID(),
    true,
  );
  await until(() => holder.output().includes('LOCKED'), 'lock holder');
  let released = false;
  const release = async (finish = 'commit') => {
    if (!released) {
      released = true;
      holder.process.stdin.end(finish + ';\n');
    }
    const result = await holder.done;
    assert.equal(result.code, 0, result.stderr);
  };
  try {
    await action(release, holder);
  } finally {
    await release();
  }
}
const passed = (label) => console.log('PASS: ' + label);

run('create database "' + database + '"', base);
try {
  const initialized = spawnSync(
    process.execPath,
    ['packages/database/scripts/verify.mjs', '--initialize-only'],
    {
      encoding: 'utf8',
      timeout: 300000,
      maxBuffer: 32 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
      },
    },
  );
  assert.equal(initialized.status, 0, initialized.stderr);
  run(undefined, connection, [
    '-f',
    resolve('packages/database/tests/project-site-gate-fixture.sql'),
    '-c',
    'commit;',
  ]);
  const project = run(
    `select id from public.projects where organization_id=${literal(org)} and code='demo-3bhk'`,
  );
  assert.match(project, /^[0-9a-f-]{36}$/);
  const call = (purpose = 'command', id = project, organization = org) =>
    `select public.universal_project_gate_admission(${literal(organization)},${literal(id)},${literal(purpose)})`;
  const decode = (raw, purpose = 'command', actor = owner, id = project) =>
    contract.decodeUniversalProjectGateAdmission(
      { ...raw, requestId },
      {
        version: 1,
        requestId,
        scope: { userId: actor, organizationId: org },
        projectId: id,
        purpose,
      },
    );
  const admission = (purpose = 'command', actor = owner, id = project) =>
    decode(
      JSON.parse(run(auth(call(purpose, id), actor, { readOnly: true }))),
      purpose,
      actor,
      id,
    );
  const pickerCall = `select public.universal_project_gate_projects(${literal(org)})`;
  const choices = (actor = owner, options = { readOnly: true }) =>
    contract.decodeUniversalProjectGateProjects(
      { ...JSON.parse(run(auth(pickerCall, actor, options))), requestId },
      { version: 1, requestId, scope: { userId: actor, organizationId: org } },
    );
  const config = `private.universal_staging_project_gate_scopes where organization_id=${literal(org)} and project_id=${literal(project)}`;
  const enroll = () =>
    run(`insert into private.universal_staging_project_gate_scopes(organization_id,project_id,enabled,commands_enabled,reviewed_until,lease_seconds)
    values(${literal(org)},${literal(project)},true,true,now()+interval '1 day',300)`);
  const generation = () => run(`select generation from ${config}`);
  const marker = (
    kind,
    id = project,
    organization = kind === 'actor' || kind === 'global' ? zero : org,
  ) =>
    run(
      `select marker from private.universal_project_gate_epochs where kind=${literal(kind)} and organization_id=${literal(organization)} and identity_id=${literal(id)}`,
    );
  const pending = () =>
    run('select count(*) from private.universal_project_gate_pending');
  const counts = () =>
    run(`select jsonb_build_array(
    (select count(*) from private.site_gate where project_id=${literal(project)}),
    (select count(*) from private.project_site_gate_receipts where project_id=${literal(project)}),
    (select count(*) from private.site_events where project_id=${literal(project)}))`);
  const intent = (description = '  Gate proof visitor  ') => ({
    kind: 'visitor',
    description,
    notes: '  Raw note\n保留  ',
    submission: randomUUID(),
  });
  const delivery = (
    mode,
    proof,
    value,
    origin = proof.authority.target.projectIncarnation,
    expected = contract.projectGateAdmissionCorrelation(proof),
  ) =>
    `select public.universal_project_gate_${mode}_v2(${[org, project, value.kind, value.description, value.notes, value.submission, origin].map(literal).join(',')},${json(expected)})`;
  const canonicalDefinition = run(
    "select pg_get_functiondef('public.project_site_command(uuid,uuid,text,jsonb)'::regprocedure)",
  );

  assert.equal(
    run('select count(*) from private.universal_staging_project_gate_scopes'),
    '0',
  );
  for (const name of [
    'universal_project_gate_admission(uuid,uuid,text)',
    'universal_project_gate_receipt_v2(uuid,uuid,text,text,text,uuid,uuid,jsonb)',
    'universal_project_gate_projects(uuid)',
  ])
    assert.equal(
      run(
        `select provolatile::text||':'||prosecdef::text from pg_proc where oid=${literal('public.' + name)}::regprocedure`,
      ),
      's:true',
    );
  for (const table of [
    'universal_project_gate_epochs',
    'universal_project_gate_pending',
    'universal_staging_project_gate_scopes',
  ]) {
    assert.equal(
      run(
        `select relrowsecurity and relforcerowsecurity from pg_class where oid=${literal('private.' + table)}::regclass`,
      ),
      't',
    );
    expectError('select * from private.' + table, '42501');
  }
  expectError(call(), '42501');
  expectError(call(), '42501', owner, { anon: true });
  expectError(call('other'), '22023');
  assert.deepEqual(choices().projects, []);
  expectError(pickerCall, '42501', owner, { anon: true });
  enroll();
  expectError(call('command', project, otherOrg), '42501');
  expectError(call('command', randomUUID()), '42501');
  passed(
    'fresh canonical schema/fixture, default-empty exact-project enrollment, private FORCE RLS and anonymous/tenant/target denial',
  );

  // Assigned staff need neither CRM nor direct project-directory permission.
  run(
    `delete from public.membership_roles where membership_id in(select id from public.organization_memberships where organization_id=${literal(org)} and user_id in(${literal(watchman)},${literal(engineer)}))`,
  );
  const watch = admission('command', watchman);
  assert.deepEqual(watch.authority.readAuthority.context.grants, []);
  assert.ok(
    watch.authority.readAuthority.context.entitlements.includes('projects'),
  );
  assert.equal(
    run(
      auth(
        `select count(*) from public.projects where id=${literal(project)}`,
        watchman,
        { readOnly: true },
      ),
    ),
    '0',
  );
  assert.equal(watch.snapshot.recordCount, 1);
  assert.equal(watch.snapshot.records[0].id, project);
  assert.equal(
    admission('receipt-recovery', engineer).authority.access.submit,
    false,
  );
  expectError(call(), '42501', engineer);
  run(
    `update private.site_team set role='manager' where project_id=${literal(project)} and user_id=${literal(watchman)}`,
  );
  assert.equal(admission('command', watchman).authority.access.submit, true);
  run(
    `update private.site_team set role='watchman' where project_id=${literal(project)} and user_id=${literal(watchman)}`,
  );
  const qc = randomUUID();
  run(
    `insert into private.construction_project_roles(id,organization_id,project_id,user_id,role,assigned_by,updated_by) values(${literal(qc)},${literal(org)},${literal(project)},${literal(watchman)},'quality_inspector',${literal(owner)},${literal(owner)})`,
  );
  expectError(call(), '42501', watchman);
  assert.equal(
    admission('receipt-recovery', watchman).authority.access.submit,
    false,
  );
  run(`delete from private.construction_project_roles where id=${literal(qc)}`);
  const constructionOnly = randomUUID();
  run(`update private.site_team set active=false where project_id=${literal(project)} and user_id=${literal(engineer)};
    insert into private.construction_project_roles(id,organization_id,project_id,user_id,role,assigned_by,updated_by) values(${literal(constructionOnly)},${literal(org)},${literal(project)},${literal(engineer)},'watchman',${literal(owner)},${literal(owner)})`);
  expectError(call('receipt-recovery'), '42501', engineer);
  run(
    `delete from private.construction_project_roles where id=${literal(constructionOnly)};update private.site_team set active=true where project_id=${literal(project)} and user_id=${literal(engineer)}`,
  );
  const branch = randomUUID();
  run(
    `insert into public.branches(id,organization_id,name,code) values(${literal(branch)},${literal(org)},'Gate proof branch','gate-proof');update public.organization_memberships set branch_id=${literal(branch)} where organization_id=${literal(org)} and user_id=${literal(watchman)}`,
  );
  assert.equal(admission('command', watchman).authority.access.submit, true);
  run(
    `update public.organization_memberships set branch_id=null where organization_id=${literal(org)} and user_id=${literal(watchman)}`,
  );
  passed(
    'canonical watchman/manager access without CRM or project.view, exact header only, QC precedence, construction-only denial and unchanged assigned-staff branch semantics',
  );

  assert.deepEqual(
    choices(watchman).projects.map((row) => row.id),
    [project],
  );
  const customer = run(
    `select customer_id from public.projects where id=${literal(project)}`,
  );
  run(`begin;insert into public.projects(organization_id,customer_id,name,code,created_by)
    select ${literal(org)},${literal(customer)},'Picker fixture '||n,'gate-picker-'||n,${literal(owner)} from generate_series(1,55)n;
    insert into private.universal_staging_project_gate_scopes(organization_id,project_id,enabled,commands_enabled,reviewed_until,lease_seconds)
    select ${literal(org)},id,true,false,now()+interval '1 hour',300 from public.projects where organization_id=${literal(org)} and code like 'gate-picker-%';commit;`);
  const boundedChoices = choices();
  assert.equal(boundedChoices.projects.length, 50);
  assert.equal(boundedChoices.complete, false);
  assert.equal(boundedChoices.limit, 50);
  assert.deepEqual(
    choices(watchman).projects.map((row) => row.id),
    [project],
  );
  run(
    `update private.universal_staging_project_gate_scopes set enabled=false where organization_id=${literal(org)} and project_id in(select id from public.projects where organization_id=${literal(org)} and code like 'gate-picker-%')`,
  );
  assert.deepEqual(
    choices().projects.map((row) => row.id),
    [project],
  );
  run(
    `update private.universal_staging_project_gate_scopes set enabled=true,reviewed_until=now()-interval '1 second' where organization_id=${literal(org)} and project_id in(select id from public.projects where organization_id=${literal(org)} and code like 'gate-picker-%')`,
  );
  assert.deepEqual(
    choices().projects.map((row) => row.id),
    [project],
  );
  run(
    `delete from public.projects where organization_id=${literal(org)} and code like 'gate-picker-%'`,
  );
  passed(
    'transient picker uses current enrollment and canonical assigned-project scope without CRM, preserves deterministic max50 incomplete choices, and excludes disabled/expired/unassigned projects',
  );

  const command = admission();
  const recovery = admission('receipt-recovery');
  assert.equal(
    command.authority.readAuthority.fingerprint,
    recovery.authority.readAuthority.fingerprint,
  );
  assert.notEqual(
    command.authority.fingerprint,
    recovery.authority.fingerprint,
  );
  const firstGeneration = generation();
  run(
    `update private.universal_staging_project_gate_scopes set enabled=false where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  expectError(call(), '42501');
  run(
    `update private.universal_staging_project_gate_scopes set enabled=true where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  assert.notEqual(generation(), firstGeneration);
  expectError(delivery('commit', command, intent()), '40001');
  const enabledGeneration = generation();
  run(`delete from ${config}`);
  enroll();
  assert.notEqual(generation(), enabledGeneration);
  expectError(delivery('receipt', recovery, intent()), '40001');
  const value = intent();
  const fresh = admission('command', watchman);
  const beforeAppend = counts();
  const accepted = JSON.parse(
    run(auth(delivery('commit', fresh, value), watchman)),
  );
  assert.equal(accepted.action, 'gate_add');
  assert.notEqual(counts(), beforeAppend);
  const afterAppend = counts();
  assert.deepEqual(
    JSON.parse(run(auth(delivery('commit', fresh, value), watchman))),
    accepted,
  );
  assert.equal(counts(), afterAppend);
  expectError(
    delivery('commit', fresh, {
      ...value,
      description: value.description.trim(),
    }),
    '40001',
    watchman,
  );
  const retained = JSON.parse(
    run(
      `select request from private.project_site_gate_receipts where actor_id=${literal(watchman)} and submission_id=${literal(value.submission)}`,
    ),
  );
  assert.equal(retained.description, value.description);
  assert.equal(retained.notes, value.notes);
  const readProof = admission('receipt-recovery', watchman);
  assert.deepEqual(
    JSON.parse(
      run(
        auth(delivery('receipt', readProof, value), watchman, {
          readOnly: true,
        }),
      ),
    ),
    accepted,
  );
  assert.equal(
    run(
      auth(delivery('receipt', readProof, intent()), watchman, {
        readOnly: true,
      }),
    ),
    '',
  );
  assert.equal(counts(), afterAppend);
  passed(
    'separate parent/purpose proofs, enrollment disable/re-enable/delete-recreate fences, canonical exact raw duplicate/conflict and read-only unknown receipt',
  );

  const beforeData = admission();
  run(
    `update public.projects set name='Gate header renamed' where id=${literal(project)}`,
  );
  const renamed = admission();
  assert.equal(renamed.authority.fingerprint, beforeData.authority.fingerprint);
  assert.ok(
    BigInt(renamed.snapshot.cursor.revision) >
      BigInt(beforeData.snapshot.cursor.revision),
  );
  assert.equal(renamed.snapshot.records[0].name, 'Gate header renamed');
  run(auth(delivery('commit', renamed, intent('Ordinary append proof'))));
  const appended = admission();
  assert.equal(appended.authority.fingerprint, renamed.authority.fingerprint);
  assert.ok(
    BigInt(appended.snapshot.cursor.revision) >
      BigInt(renamed.snapshot.cursor.revision),
  );
  for (const change of [
    `update private.site_state set stage='handover' where project_id=${literal(project)};update private.site_state set stage='execution' where project_id=${literal(project)}`,
    `update public.projects set status='inactive' where id=${literal(project)};update public.projects set status='active' where id=${literal(project)}`,
    `update public.projects set branch_id=${literal(branch)} where id=${literal(project)};update public.projects set branch_id=null where id=${literal(project)}`,
    `update private.site_team set active=false where project_id=${literal(project)} and user_id=${literal(watchman)};update private.site_team set active=true where project_id=${literal(project)} and user_id=${literal(watchman)}`,
  ]) {
    const prior = admission();
    run('begin;' + change + ';commit;');
    assert.notEqual(
      admission().authority.fingerprint,
      prior.authority.fingerprint,
    );
    expectError(delivery('commit', prior, intent()), '40001');
  }
  const team = JSON.parse(
    run(
      `select to_jsonb(t) from private.site_team t where project_id=${literal(project)} and user_id=${literal(watchman)}`,
    ),
  );
  const priorTeam = marker('project');
  run(
    `begin;delete from private.site_team where id=${literal(team.id)};insert into private.site_team select * from jsonb_populate_record(null::private.site_team,${json(team)});commit;`,
  );
  assert.notEqual(marker('project'), priorTeam);
  run(
    `update private.site_state set stage='handover' where project_id=${literal(project)}`,
  );
  expectError(call(), '42501');
  assert.equal(admission('receipt-recovery').authority.access.submit, false);
  run(
    `update private.site_state set stage='execution' where project_id=${literal(project)}`,
  );
  passed(
    'ordinary header/gate/event changes advance only projection; role/stage/status/branch ABA and equal-row assignment recreation invalidate authority',
  );

  const settings = () =>
    run(
      `select jsonb_build_array(g.marker,s.source,s.version) from private.company_settings_global g,private.company_settings_sources s where g.id and s.organization_id=${literal(org)} and s.section='company'`,
    );
  const companyBefore = settings();
  const actorBefore = marker('actor', owner),
    otherBefore = marker('actor', watchman);
  run(
    `update auth.users set email='gate-actor@example.invalid' where id=${literal(owner)}`,
  );
  assert.notEqual(marker('actor', owner), actorBefore);
  assert.equal(marker('actor', watchman), otherBefore);
  assert.equal(settings(), companyBefore);
  const profileBefore = marker('actor', owner);
  run(
    `update public.profiles set full_name='Gate actor profile' where id=${literal(owner)}`,
  );
  assert.notEqual(marker('actor', owner), profileBefore);
  const dormant = randomUUID();
  run(
    `insert into auth.users(id,email) values(${literal(dormant)},'gate-dormant@example.invalid')`,
  );
  const dormantBefore = marker('actor', dormant);
  run(
    `delete from public.profiles where id=${literal(dormant)};delete from auth.users where id=${literal(dormant)}`,
  );
  assert.notEqual(marker('actor', dormant), dormantBefore);
  const dormantDeleted = marker('actor', dormant);
  run(
    `insert into auth.users(id,email) values(${literal(dormant)},'gate-dormant@example.invalid')`,
  );
  assert.notEqual(marker('actor', dormant), dormantDeleted);
  const industry = randomUUID();
  run(
    `insert into public.industries(id,key,name) values(${literal(industry)},'gate_${industry.replaceAll('-', '')}','Gate test industry')`,
  );
  const orgBefore = marker('organization', org),
    catalogBefore = marker('global', zero);
  run(
    `insert into public.organization_industries(organization_id,industry_id) values(${literal(org)},${literal(industry)})`,
  );
  assert.notEqual(marker('organization', org), orgBefore);
  run(
    `update public.industries set name='Gate changed industry' where id=${literal(industry)}`,
  );
  assert.notEqual(marker('global', zero), catalogBefore);
  run(
    `delete from public.organization_industries where organization_id=${literal(org)} and industry_id=${literal(industry)}`,
  );
  for (const relation of [
    'auth.users',
    'public.profiles',
    'public.organization_industries',
    'public.industries',
    'public.organizations',
    'public.projects',
    'private.site_team',
    'private.construction_project_roles',
    'private.site_state',
  ]) {
    const before = marker('global', zero);
    const within = run(
      `begin;truncate ${relation} cascade;set constraints all immediate;select marker from private.universal_project_gate_epochs where kind='global';rollback;`,
    );
    assert.notEqual(
      within,
      before,
      'TRUNCATE must change global guard: ' + relation,
    );
    assert.equal(
      marker('global', zero),
      before,
      'TRUNCATE rollback: ' + relation,
    );
  }
  const stable = marker('actor', owner);
  run(
    `begin;update auth.users set email='rolled-back@example.invalid' where id=${literal(owner)};rollback`,
  );
  assert.equal(marker('actor', owner), stable);
  run(
    `begin;set constraints all immediate;update auth.users set email='gate-immediate@example.invalid' where id=${literal(owner)};commit`,
  );
  assert.notEqual(marker('actor', owner), stable);
  const noOp = marker('actor', owner);
  run(
    `begin;set constraints all immediate;update auth.users set email=email where id=${literal(owner)};insert into auth.users(id,email) values(${literal(owner)},'ignored@example.invalid') on conflict do nothing;update auth.users set email='unused@example.invalid' where false;commit`,
  );
  assert.equal(marker('actor', owner), noOp);
  assert.equal(pending(), '0');
  expectError(call(), '40001', owner, {
    before: `update auth.users set email='own-pending@example.invalid' where id=${literal(owner)};`,
  });
  expectError(call(), '40001', owner, {
    before: `update public.projects set name='Own pending header' where id=${literal(project)};`,
  });
  expectError(call(), '55000', owner, {
    before: `delete from private.universal_project_gate_epochs where kind='actor' and identity_id=${literal(owner)};`,
  });
  passed(
    'actor/profile incarnation, industry/catalog dependencies, all new dependency TRUNCATE guards, rollback, immediate/no-op ordering and incomplete/pending proof denial',
  );

  const roleId = run(
    `select role_id from public.membership_roles mr join public.organization_memberships m on m.id=mr.membership_id where m.organization_id=${literal(org)} and m.user_id=${literal(owner)} order by role_id limit 1`,
  );
  const roleBefore = admission();
  run(
    `begin;update public.roles set name=name||' temporary' where id=${literal(roleId)};update public.roles set name=replace(name,' temporary','') where id=${literal(roleId)};commit`,
  );
  assert.notEqual(
    admission().authority.fingerprint,
    roleBefore.authority.fingerprint,
  );
  const transitionId = randomUUID();
  run(
    `insert into public.organization_entitlements(id,organization_id,module_id,enabled,source,valid_from,valid_until) select ${literal(transitionId)},${literal(org)},id,false,'promotion',now()+interval '25 seconds',now()+interval '1 hour' from public.modules where key='quotation' on conflict(organization_id,module_id,source) do update set id=excluded.id,enabled=false,valid_from=excluded.valid_from,valid_until=excluded.valid_until`,
  );
  const finite = admission();
  assert.equal(
    finite.authority.expiresAt,
    finite.authority.readAuthority.nextEntitlementTransitionAt,
  );
  assert.ok(
    Date.parse(finite.authority.expiresAt) -
      Date.parse(finite.authority.observedAt) <
      26000,
  );
  run(
    `delete from public.organization_entitlements where id=${literal(transitionId)}`,
  );
  expectError(call(), '42501', owner, {
    before: `update private.universal_staging_project_gate_scopes set reviewed_until=now()-interval '1 second' where organization_id=${literal(org)} and project_id=${literal(project)};`,
  });
  const state = JSON.parse(
    run(
      `select to_jsonb(s) from private.site_state s where project_id=${literal(project)}`,
    ),
  );
  const stateBefore = marker('project');
  run(
    `begin;delete from private.site_state where project_id=${literal(project)};insert into private.site_state select * from jsonb_populate_record(null::private.site_state,${json(state)});commit`,
  );
  assert.notEqual(marker('project'), stateBefore);
  passed(
    'common role/context ABA and site-state reincarnation change proof; finite original lease is capped by quotation transition and reviewed enrollment expiry',
  );

  // STABLE's statement snapshot is established before it waits at the private
  // enrollment read. A concurrent header/role commit cannot mix newer body or
  // permissions into this old observation; the next request must observe it.
  const beforeMvcc = admission();
  await hold(
    'lock table private.universal_staging_project_gate_scopes in access exclusive mode',
    async (release) => {
      const name = 'gate_mvcc_' + randomUUID();
      const read = child(auth(call(), owner, { readOnly: true }), name);
      await until(() => blocked(name), 'snapshot enrollment read');
      run(
        `update public.projects set name='Committed after snapshot' where id=${literal(project)}`,
      );
      await release();
      const result = await read.done;
      assert.equal(result.code, 0, result.stderr);
      const old = decode(JSON.parse(result.stdout));
      assert.deepEqual(old.snapshot, beforeMvcc.snapshot);
      assert.equal(old.authority.fingerprint, beforeMvcc.authority.fingerprint);
    },
  );
  assert.equal(
    admission().snapshot.records[0].name,
    'Committed after snapshot',
  );
  run(
    `update private.universal_staging_project_gate_scopes set lease_seconds=1 where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  await hold(
    'lock table private.universal_staging_project_gate_scopes in access exclusive mode',
    async (release) => {
      const name = 'gate_expiry_' + randomUUID();
      const read = child(auth(call(), owner, { readOnly: true }), name);
      await until(() => blocked(name), 'expired snapshot enrollment read');
      await delay(1100);
      await release();
      const result = await read.done;
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /42501/);
    },
  );
  run(
    `update private.universal_staging_project_gate_scopes set lease_seconds=300 where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  passed(
    'real blocked STABLE snapshot retains one old authority/header/checkpoint observation; elapsed original deadline fails closed after wait',
  );

  const beforeWait = admission('command', watchman);
  await hold(
    `update private.site_team set role='site_engineer' where project_id=${literal(project)} and user_id=${literal(watchman)};select 1 from public.projects where id=${literal(project)} for update`,
    async (release) => {
      const name = 'gate_role_wait_' + randomUUID();
      const send = child(
        auth(delivery('commit', beforeWait, intent()), watchman),
        name,
      );
      await until(() => blocked(name), 'canonical project waiter');
      await release();
      const result = await send.done;
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /42501|40001/);
    },
  );
  run(
    `update private.site_team set role='watchman' where project_id=${literal(project)} and user_id=${literal(watchman)}`,
  );
  const current = admission();
  const blockedIntent = intent('Enrollment retired during writer');
  const beforeBlocked = counts();
  run(`create function private.universal_gate_test_barrier() returns trigger language plpgsql set search_path='' as $$begin perform pg_advisory_xact_lock(732114,51250);return new;end$$;
    create trigger universal_gate_test_barrier before insert on private.site_gate for each row execute function private.universal_gate_test_barrier()`);
  try {
    await hold(
      'select pg_advisory_xact_lock(732114,51250)',
      async (release) => {
        const name = 'gate_writer_' + randomUUID();
        const send = child(
          auth(delivery('commit', current, blockedIntent)),
          name,
        );
        await until(() => blocked(name), 'canonical gate insert');
        run(
          `update private.universal_staging_project_gate_scopes set enabled=false where organization_id=${literal(org)} and project_id=${literal(project)}`,
        );
        await release();
        const result = await send.done;
        assert.notEqual(result.code, 0);
        assert.match(result.stderr, /42501|40001/);
      },
    );
  } finally {
    run(
      'drop trigger universal_gate_test_barrier on private.site_gate;drop function private.universal_gate_test_barrier()',
    );
    run(
      `update private.universal_staging_project_gate_scopes set enabled=true where organization_id=${literal(org)} and project_id=${literal(project)}`,
    );
  }
  assert.equal(counts(), beforeBlocked);
  assert.equal(
    run(
      auth(
        delivery('receipt', admission('receipt-recovery'), blockedIntent),
        owner,
        { readOnly: true },
      ),
    ),
    '',
  );
  passed(
    'real project lock wait rechecks revoked site role; independent enrollment retirement inside canonical gate insert rolls back entry/event/receipt',
  );

  const same = intent('Concurrent v2 exact submission');
  const sameProof = admission();
  await hold(
    `set local request.jwt.claim.sub=${literal(owner)};${delivery('commit', sameProof, same)}`,
    async (release) => {
      const name = 'gate_duplicate_' + randomUUID();
      const waiter = child(auth(delivery('commit', sameProof, same)), name);
      await until(() => blocked(name), 'duplicate project/receipt waiter');
      assert.equal(
        run(
          auth(
            delivery('receipt', admission('receipt-recovery'), same),
            owner,
            { readOnly: true },
          ),
        ),
        '',
      );
      await release();
      const result = await waiter.done;
      assert.equal(result.code, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).action, 'gate_add');
    },
  );
  assert.equal(
    run(
      `select count(*) from private.project_site_gate_receipts where submission_id=${literal(same.submission)}`,
    ),
    '1',
  );
  const markerA = marker('actor', owner),
    markerB = marker('actor', watchman);
  await hold(
    "select 1 from private.mobile_project_feed_scopes where scope_key='global' for update",
    async (release) => {
      const aName = 'gate_actor_a_' + randomUUID(),
        bName = 'gate_actor_b_' + randomUUID();
      const a = child(
        `begin;set local statement_timeout='20s';update auth.users set email='gate-lock-a@example.invalid' where id=${literal(owner)};commit`,
        aName,
      );
      const b = child(
        `begin;set local statement_timeout='20s';update auth.users set email='gate-lock-b@example.invalid' where id=${literal(watchman)};commit`,
        bName,
      );
      await until(
        () => blocked(aName) && blocked(bName),
        'two fixed global parent waiters',
      );
      assert.equal(marker('actor', owner), markerA);
      assert.equal(marker('actor', watchman), markerB);
      await release();
      for (const result of await Promise.all([a.done, b.done]))
        assert.equal(result.code, 0, result.stderr);
    },
  );
  assert.notEqual(marker('actor', owner), markerA);
  assert.notEqual(marker('actor', watchman), markerB);
  const projectBefore = marker('project');
  await hold(
    `select 1 from private.mobile_project_feed_heads where organization_id=${literal(org)} and project_id=${literal(project)} for update`,
    async (release) => {
      const aName = 'gate_site_a_' + randomUUID(),
        bName = 'gate_site_b_' + randomUUID();
      const a = child(
        `begin;set local statement_timeout='20s';update private.site_team set role='manager' where project_id=${literal(project)} and user_id=${literal(watchman)};commit`,
        aName,
      );
      const b = child(
        `begin;set local statement_timeout='20s';update private.site_team set role='procurement' where project_id=${literal(project)} and user_id=${literal(engineer)};commit`,
        bName,
      );
      await until(
        () => blocked(aName) && blocked(bName),
        'two fixed project parent waiters',
      );
      assert.equal(marker('project'), projectBefore);
      await release();
      for (const result of await Promise.all([a.done, b.done]))
        assert.equal(result.code, 0, result.stderr);
    },
  );
  assert.notEqual(marker('project'), projectBefore);
  assert.equal(pending(), '0');
  run(
    `update private.site_team set role=case when user_id=${literal(watchman)} then 'watchman' else 'site_engineer' end where project_id=${literal(project)} and user_id in(${literal(watchman)},${literal(engineer)})`,
  );
  passed(
    'same original concurrent v2 sends retain one canonical receipt; fixed global/project parent waiters serialize before extra markers without independent extra-lock acquisition',
  );

  const ownProof = admission();
  const beforeOwnMutation = counts();
  expectError(delivery('commit', ownProof, intent()), '40001', owner, {
    before: `update public.roles set name=name||' own change' where id=${literal(roleId)};`,
  });
  expectError(delivery('commit', ownProof, intent()), '40001', owner, {
    before: `update public.organizations set name=name||' own change' where id=${literal(org)};`,
  });
  // A permission not used by gate submission still belongs to the full
  // canonical context. Its own transaction must not reuse an older proof.
  expectError(delivery('commit', ownProof, intent()), '40001', owner, {
    before: `delete from public.role_permissions where role_id=${literal(roleId)} and permission_id=(select id from public.permissions where key='lead.view');`,
  });
  assert.equal(counts(), beforeOwnMutation);
  run(
    `update private.mobile_project_feed_heads set revision=9007199254740993,floor=9007199254740481 where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  assert.equal(admission().snapshot.cursor.revision, '9007199254740993');
  run(
    `update private.mobile_project_feed_heads set revision=9223372036854775807,floor=9223372036854775295 where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  const overflow = admission();
  assert.equal(overflow.snapshot.cursor.revision, '9223372036854775807');
  const overflowIntent = intent('Explicit bigint rollover observation');
  run(auth(delivery('commit', overflow, overflowIntent)));
  const afterOverflow = admission('receipt-recovery');
  assert.notEqual(
    afterOverflow.authority.target.projectIncarnation,
    overflow.authority.target.projectIncarnation,
  );
  expectError(
    delivery(
      'receipt',
      afterOverflow,
      overflowIntent,
      overflow.authority.target.projectIncarnation,
    ),
    '40001',
  );
  passed(
    'own company/role/grant mutations reject stale delivery correlation; decimal bigint checkpoints stay exact and rollover conservatively holds old-incarnation receipts',
  );

  // Owner-only canonical reset is exercised inside rollback. A repeated
  // project UUID plus submission/raw strings cannot reconnect an old origin.
  const old = admission();
  const oldOrigin = old.authority.target.projectIncarnation;
  const recreatedIntent = intent('Same text before and after project reset');
  run(auth(delivery('commit', old, recreatedIntent)));
  const oldRecovery = admission('receipt-recovery');
  const oldProject = JSON.parse(
    run(
      `select to_jsonb(p) from public.projects p where id=${literal(project)}`,
    ),
  );
  const oldCustomer = JSON.parse(
    run(
      `select to_jsonb(c) from public.customers c where id=${literal(oldProject.customer_id)}`,
    ),
  );
  const markerBeforeReset = marker('project');
  // Rebuild execution through the existing signed-agreement, actual advance,
  // drawings and client-approval fixture. No trigger or business gate is
  // disabled to manufacture the new project incarnation.
  const recreateExecution = readFileSync(
    resolve('packages/database/tests/project-site-gate-fixture.sql'),
    'utf8',
  )
    .split('\nselect public.save_role(')[0]
    .replace('\nbegin;', '\n')
    .replace(
      '\\ir site-agreement-quotation-fixture.sql',
      '\\i ' +
        resolve('packages/database/tests/site-agreement-quotation-fixture.sql'),
    )
    .replace(
      '\\ir site-agreement-helper.sql',
      '\\i ' + resolve('packages/database/tests/site-agreement-helper.sql'),
    );
  assert.ok(recreateExecution.includes("'execution_start'"));
  const resetProof =
    run(`begin;set local statement_timeout='30s';set local request.jwt.claim.sub=${literal(owner)};
    update public.customers set display_name='TEST ONLY — Gate admission reset' where organization_id=${literal(org)};
    do $reset$ declare preview jsonb;begin
      preview:=public.owner_test_data_reset_preview(${literal(org)});
      perform public.owner_test_data_reset_execute(${literal(org)},preview->>'required_phrase',preview->>'signature');
      if exists(select 1 from private.project_site_gate_receipts where project_id=${literal(project)}) then raise exception 'Reset retained canonical receipt unexpectedly';end if;
      if not exists(select 1 from private.universal_project_gate_epochs where kind='project' and identity_id=${literal(project)}) then raise exception 'Reset erased retained extra epoch';end if;
      insert into public.customers select * from jsonb_populate_record(null::public.customers,${json(oldCustomer)});
      insert into public.projects select * from jsonb_populate_record(null::public.projects,${json(oldProject)});
    end $reset$;
    ${recreateExecution}
    reset role;
    insert into private.universal_staging_project_gate_scopes(organization_id,project_id,enabled,commands_enabled,reviewed_until,lease_seconds) values(${literal(org)},${literal(project)},true,true,now()+interval '1 day',300);
    set constraints all immediate;
    do $proof$ declare fresh jsonb;correlation jsonb;result jsonb;denied boolean:=false;begin
      fresh:=public.universal_project_gate_admission(${literal(org)},${literal(project)},'command');
      if fresh#>>'{authority,target,projectIncarnation}'=${literal(oldOrigin)} then raise exception 'Project source revived';end if;
      begin perform public.universal_project_gate_commit_v2(${[org, project, recreatedIntent.kind, recreatedIntent.description, recreatedIntent.notes, recreatedIntent.submission, oldOrigin].map(literal).join(',')},${json(contract.projectGateAdmissionCorrelation(old))});exception when sqlstate '40001' then denied:=true;end;
      if not denied then raise exception 'Old unsent original was accepted';end if;
      correlation:=jsonb_build_object('purpose','command','readFingerprint',fresh#>'{authority,readAuthority,fingerprint}','authorityFingerprint',fresh#>'{authority,fingerprint}','authorizationEpoch',fresh#>'{authority,readAuthority,epochs,authorization}','enrollmentGeneration',fresh#>'{authority,readAuthority,epochs,staging}','projectIncarnation',fresh#>'{authority,target,projectIncarnation}');
      result:=public.universal_project_gate_commit_v2(${[org, project, recreatedIntent.kind, recreatedIntent.description, recreatedIntent.notes, recreatedIntent.submission].map(literal).join(',')},(fresh#>>'{authority,target,projectIncarnation}')::uuid,correlation);
      if result->>'action' is distinct from 'gate_add' then raise exception 'Fresh explicit incarnation failed';end if;
      fresh:=public.universal_project_gate_admission(${literal(org)},${literal(project)},'receipt-recovery');
      correlation:=jsonb_build_object('purpose','receipt-recovery','readFingerprint',fresh#>'{authority,readAuthority,fingerprint}','authorityFingerprint',fresh#>'{authority,fingerprint}','authorizationEpoch',fresh#>'{authority,readAuthority,epochs,authorization}','enrollmentGeneration',fresh#>'{authority,readAuthority,epochs,staging}','projectIncarnation',fresh#>'{authority,target,projectIncarnation}');
      denied:=false;
      begin perform public.universal_project_gate_receipt_v2(${[org, project, recreatedIntent.kind, recreatedIntent.description, recreatedIntent.notes, recreatedIntent.submission, oldOrigin].map(literal).join(',')},correlation);exception when sqlstate '40001' then denied:=true;end;
      if not denied then raise exception 'Fresh recovery confirmed an older project incarnation';end if;
    end $proof$;select 'RESET_RECREATION_PROVED';rollback;`);
  assert.equal(resetProof.split(/\r?\n/).at(-1), 'RESET_RECREATION_PROVED');
  assert.equal(marker('project'), markerBeforeReset);
  assert.equal(
    admission('receipt-recovery').authority.target.projectIncarnation,
    oldRecovery.authority.target.projectIncarnation,
  );
  passed(
    'real guarded owner reset/recreate retains extra history, rotates project source, rejects old command and recovery origins even when UUID/raw receipt repeat, and rollback preserves original history',
  );

  assert.equal(
    run(
      "select pg_get_functiondef('public.project_site_command(uuid,uuid,text,jsonb)'::regprocedure)",
    ),
    canonicalDefinition,
  );
  assert.equal(pending(), '0');
  const generated = spawnSync(
    process.execPath,
    [
      'packages/database/scripts/generate-types.mjs',
      ...(process.env.BUSINESS_OS_GENERATE_DATABASE_TYPES === 'yes'
        ? []
        : ['--check']),
    ],
    {
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, TEST_DATABASE_URL: connection },
    },
  );
  assert.equal(generated.status, 0, generated.stderr);
  passed(
    'canonical site writer unchanged, no orphan guard work, and generated public RPC catalog verified',
  );
} finally {
  for (const process of children) process.kill('SIGTERM');
  run('drop database "' + database + '" with (force)', base);
  rmSync(directory, { recursive: true, force: true });
}
