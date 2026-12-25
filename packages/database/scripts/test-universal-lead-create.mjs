import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';

// All enrollment and business writes below belong to a fresh disposable local
// database. No hosted URL, application credentials or provider is contacted.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const database = 'universal_lead_create_' + randomUUID().replaceAll('-', '');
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
function execute(sql, url = connection) {
  return spawnSync(bin, args(url), {
    input: sql,
    encoding: 'utf8',
    timeout: 40000,
    maxBuffer: 16 * 1024 * 1024,
  });
}
function run(sql, url = connection) {
  const result = execute(sql, url);
  if (result.error || result.status !== 0)
    throw new Error(String(result.error ?? '') + '\n' + result.stderr);
  return result.stdout.trim();
}
const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const otherOrg = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const owner = '11111111-1111-4111-8111-111111111111';
const editor = randomUUID(),
  branchEditor = randomUUID(),
  branch = randomUUID();
const role = randomUUID(),
  branchRole = randomUUID(),
  membership = randomUUID(),
  branchMembership = randomUUID();
const auth = (sql, actor = owner, options = {}) =>
  `begin isolation level read committed${options.readOnly ? ' read only' : ''};set local statement_timeout='20s';${options.before ?? ''}` +
  `set local request.jwt.claim.sub=${literal(actor)};set local role ${options.anon ? 'anon' : 'authenticated'};${sql};commit;`;
function expectError(sql, code, actor = owner, options = {}) {
  const result = execute(auth(sql, actor, options));
  assert.notEqual(result.status, 0, 'Expected SQL error ' + code);
  assert.match(result.stderr, new RegExp('ERROR:\\s+' + code + ':'));
}
const directory = mkdtempSync(join(tmpdir(), 'lead-create-contract-'));
const contractPath = join(directory, 'contract.mjs');
await build({
  stdin: {
    contents:
      "export * from './packages/core/src/universal-lead-create.ts'; export * from './packages/core/src/universal-lead-create-admission.ts';",
    resolveDir: process.cwd(),
    loader: 'ts',
  },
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
  const end = Date.now() + 12000;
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
    `begin;set local statement_timeout='25s';${sql};select 'LOCKED';\n`,
    'create_hold_' + randomUUID(),
    true,
  );
  await until(() => holder.output().includes('LOCKED'), 'lock holder');
  let released = false;
  const release = async () => {
    if (!released) {
      released = true;
      holder.process.stdin.end('commit;\n');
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
const createConfig = `private.universal_staging_lead_create_scopes where organization_id=${literal(org)}`;
const callAdmission = (
  purpose = 'command',
  draftId = randomUUID(),
  organization = org,
) =>
  `select public.universal_lead_create_admission(${literal(organization)},${purpose.endsWith('directory') ? 'null' : literal(draftId)},${literal(purpose)})`;
function admission(purpose = 'command', draftId = randomUUID(), actor = owner) {
  const requestId = randomUUID();
  return contract.decodeUniversalLeadCreateAdmission(
    {
      ...JSON.parse(
        run(auth(callAdmission(purpose, draftId), actor, { readOnly: true })),
      ),
      requestId,
    },
    {
      version: 1,
      requestId,
      scope: { userId: actor, organizationId: org },
      purpose,
      ...(purpose.endsWith('directory') ? {} : { draftId }),
    },
  );
}
const generation = () => run(`select generation from ${createConfig}`);
const epoch = () =>
  run(`select private.universal_lead_create_catalog_epoch(${literal(org)})`);
const counts = () =>
  JSON.parse(
    run(
      `select jsonb_build_object('leads',(select count(*) from public.leads where organization_id=${literal(org)}),'receipts',(select count(*) from private.universal_lead_create_receipts where organization_id=${literal(org)}),'activities',(select count(*) from public.lead_activities where organization_id=${literal(org)}))`,
    ),
  );
let phoneSequence = 10000;
function intent(options = {}) {
  const grant =
    options.grant ?? admission('command', options.draftId, options.actor);
  const service = options.service ?? 'construction';
  const input = {
    name: '  Fresh local intake  ',
    phone: options.phone ?? '+91 98' + String(++phoneSequence).padStart(8, '0'),
    email: '',
    location: ' Chennai ',
    pincode: '600001',
    notes: '  Literal note\n保留🙂  ',
    service,
    sourceId:
      grant.catalog.sources.find((entry) => entry.key === 'manual')?.id ??
      grant.catalog.sources[0].id,
    stageId: grant.catalog.stages[0].id,
    ...(service === 'construction'
      ? {
          construction: {
            projectType: 'residential',
            plotArea: '0100.50',
            floors: 'g1',
            builtUpArea: '',
            budget: '20 lakh',
            timeline: '',
          },
        }
      : {
          interior: {
            propertyType: 'apartment',
            bhk: '2_bhk',
            scope: 'selected_work',
            selectedWork: ['modular_kitchen', 'wardrobes'],
            style: '',
            budget: '',
            timeline: '',
          },
        }),
    extraRequirements: options.extraRequirements ?? {},
  };
  const body = contract.prepareUniversalLeadCreate(input, grant.catalog);
  const original = JSON.stringify(body, null, 2).replace(
    'Fresh local intake',
    '\\u0046resh local intake',
  );
  return {
    grant,
    id: options.id ?? randomUUID(),
    body,
    original,
    origin: contract.universalLeadCreateOrigin(grant),
    expected: contract.universalLeadCreateExpected(grant),
  };
}
const call = (mode, item, expected = item.expected, organization = org) =>
  `select coalesce(public.universal_lead_create_${mode === 'commit' ? 'commit' : 'receipt_read'}(${literal(organization)},${literal(item.id)},${literal(item.original)},${json(item.origin)},${json(expected)})::text,'null')`;
const commit = (item, actor = owner) =>
  contract.universalLeadCreateResponseSchema.parse(
    JSON.parse(run(auth(call('commit', item), actor))),
  );
const recovery = (item, actor = owner) => {
  const grant = admission('receipt-recovery', item.origin.draftId, actor);
  const raw = JSON.parse(
    run(
      auth(
        call('receipt', item, contract.universalLeadCreateExpected(grant)),
        actor,
        { readOnly: true },
      ),
    ),
  );
  return raw === null
    ? null
    : contract.universalLeadCreateResponseSchema.parse(raw);
};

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
  console.log(
    'PASS: fresh canonical schema and repeatable seeds on disposable loopback PostgreSQL',
  );
  for (const name of [
    'universal_staging_lead_create_scopes',
    'universal_lead_create_epochs',
    'universal_lead_create_pending',
    'universal_lead_create_receipts',
  ]) {
    assert.equal(
      run(
        `select relrowsecurity and relforcerowsecurity from pg_class where oid=${literal('private.' + name)}::regclass`,
      ),
      't',
    );
    expectError('select * from private.' + name, '42501');
  }
  expectError(callAdmission(), '42501');
  expectError(callAdmission(), '42501', owner, { anon: true });
  run(
    `insert into private.universal_staging_read_scopes(organization_id,enabled,reviewed_until,lease_seconds) values(${literal(org)},true,now()+interval '1 day',900)`,
  );
  expectError(callAdmission(), '42501');
  const suppliedGeneration = randomUUID();
  run(`insert into private.universal_staging_lead_create_scopes(organization_id,enabled,reviewed_until,generation) values(${literal(org)},true,now()+interval '1 day',${literal(suppliedGeneration)});
    insert into public.organization_industries(organization_id,industry_id) select ${literal(org)},id from public.industries where key='construction' on conflict do nothing;
    update public.crm_requirement_fields set active=false where organization_id=${literal(org)}`);
  assert.notEqual(generation(), suppliedGeneration);
  expectError(callAdmission('command', randomUUID(), otherOrg), '42501');
  assert.equal(
    run(
      "select provolatile::text||':'||prosecdef::text from pg_proc where oid='public.universal_lead_create_admission(uuid,uuid,text)'::regprocedure",
    ),
    's:true',
  );
  assert.equal(
    run(
      "select provolatile::text||':'||prosecdef::text from pg_proc where oid='public.universal_lead_create_receipt_read(uuid,uuid,text,jsonb,jsonb)'::regprocedure",
    ),
    's:true',
  );
  console.log(
    'PASS: default-empty independent enrollment, forced incarnation, FORCE RLS, anonymous/tenant denial and read-only RPCs',
  );

  const baseline = counts();
  const first = admission();
  assert.ok(
    first.catalog.services.some((entry) => entry.service === 'construction'),
  );
  assert.ok(
    first.catalog.services.some((entry) => entry.service === 'interior'),
  );
  const repeated = admission('command', first.authority.target.draftId);
  assert.equal(first.authority.fingerprint, repeated.authority.fingerprint);
  assert.deepEqual(counts(), baseline);
  for (const purpose of ['draft-directory', 'receipt-directory']) {
    const value = admission(purpose);
    assert.equal('target' in value.authority, false);
    assert.equal(value.catalog, null);
    assert.deepEqual(value.authority.capabilities[0].actions, [
      purpose === 'draft-directory' ? 'draft:discover' : 'receipt:discover',
    ]);
    expectError(
      `select public.universal_lead_create_admission(${literal(org)},${literal(randomUUID())},${literal(purpose)})`,
      '22023',
    );
    assert.throws(() => contract.universalLeadCreateExpected(value));
  }
  run(
    `update private.universal_staging_lead_create_scopes set reviewed_until=now()+interval '30 seconds' where organization_id=${literal(org)}`,
  );
  const limited = admission();
  assert.ok(
    Date.parse(limited.authority.expiresAt) -
      Date.parse(limited.authority.observedAt) <=
      30000,
  );
  assert.ok(
    Date.parse(limited.authority.expiresAt) <=
      Date.parse(limited.authority.readAuthority.expiresAt),
  );
  run(
    `update private.universal_staging_lead_create_scopes set reviewed_until=now()+interval '1 day' where organization_id=${literal(org)}`,
  );
  console.log(
    'PASS: actual SQL passes shared portable decoders; finite capture versus ID-only directory purposes and no admission writes',
  );

  run(`insert into auth.users(id,email) values(${literal(editor)},'create-editor@example.invalid'),(${literal(branchEditor)},'create-branch@example.invalid');
    insert into public.branches(id,organization_id,name,code) values(${literal(branch)},${literal(org)},'Create fixture','CREATE');
    insert into public.roles(id,organization_id,key,name) values(${literal(role)},${literal(org)},'create_fixture','Create fixture'),(${literal(branchRole)},${literal(org)},'create_branch_fixture','Create branch');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},r.id,p.id from public.roles r cross join public.permissions p where r.id in (${literal(role)},${literal(branchRole)}) and p.key in ('lead.view','lead.create');
    insert into public.organization_memberships(id,organization_id,user_id,branch_id,status) values(${literal(membership)},${literal(org)},${literal(editor)},null,'active'),(${literal(branchMembership)},${literal(org)},${literal(branchEditor)},${literal(branch)},'active');
    insert into public.membership_roles(organization_id,membership_id,role_id,branch_id) values(${literal(org)},${literal(membership)},${literal(role)},null),(${literal(org)},${literal(branchMembership)},${literal(branchRole)},${literal(branch)});`);
  assert.equal(admission('command', randomUUID(), editor).scope.userId, editor);
  expectError(callAdmission(), '42501', branchEditor);
  expectError(callAdmission('receipt-directory'), '42501', branchEditor);
  run(
    `delete from public.role_permissions where role_id=${literal(role)} and permission_id=(select id from public.permissions where key='lead.create')`,
  );
  expectError(callAdmission(), '42501', editor);
  expectError(callAdmission('draft-directory'), '42501', editor);
  assert.equal(
    admission('receipt-directory', undefined, editor).purpose,
    'receipt-directory',
  );
  assert.equal(
    admission('receipt-recovery', randomUUID(), editor).purpose,
    'receipt-recovery',
  );
  run(
    `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key='lead.create'`,
  );
  console.log(
    'PASS: canonical organization create/view/CRM permission, branch-only denial and view-only historical discovery/recovery',
  );

  for (const service of ['construction', 'interior']) {
    const item = intent({ service });
    const before = counts();
    const accepted = commit(item);
    assert.equal(accepted.original.body, item.original);
    assert.deepEqual(accepted.origin, item.origin);
    assert.notEqual(accepted.receipt.leadId, item.id);
    assert.notEqual(accepted.receipt.leadId, item.origin.draftId);
    const saved = JSON.parse(
      run(
        `select to_jsonb(l) from public.leads l where id=${literal(accepted.receipt.leadId)}`,
      ),
    );
    assert.equal(saved.version, 1);
    assert.equal(saved.branch_id, null);
    assert.equal(saved.assigned_to, null);
    assert.equal(saved.name, item.body.name);
    assert.deepEqual(saved.requirements, item.body.requirements);
    assert.equal(counts().leads, before.leads + 1);
    assert.equal(counts().receipts, before.receipts + 1);
    assert.equal(
      run(
        `select count(*) from public.lead_activities where lead_id=${literal(saved.id)} and body='Lead created'`,
      ),
      '1',
    );
    const stable = counts();
    assert.deepEqual(commit(item), accepted);
    assert.deepEqual(recovery(item), accepted);
    assert.deepEqual(counts(), stable);
    const changed = { ...item, original: JSON.stringify(item.body) };
    expectError(call('commit', changed), '40001');
    const recoveryExpected = contract.universalLeadCreateExpected(
      admission('receipt-recovery', item.origin.draftId),
    );
    expectError(call('receipt', changed, recoveryExpected), '40001');
  }
  const absent = intent();
  const absentCounts = counts();
  assert.equal(recovery(absent), null);
  assert.deepEqual(counts(), absentCounts);
  console.log(
    'PASS: both canonical service writers, generated ID/number/version, exact lexical original/receipt, one write on duplicate submission and absence stays unknown',
  );

  const malformed = intent();
  for (const mutate of [
    (body) => ({ ...body, id: randomUUID() }),
    (body) => ({ ...body, version: 1 }),
    (body) => ({ ...body, assigned_to: owner }),
    (body) => ({ ...body, branch_id: branch }),
    (body) => ({
      ...body,
      requirements: { ...body.requirements, extra_unknown: 'bad' },
    }),
    (body) => ({ ...body, source_detail: 'propulse' }),
    (body) => ({
      ...body,
      site_address: { ...body.site_address, postal_code: 'bad' },
    }),
  ])
    expectError(
      call('commit', {
        ...malformed,
        original: JSON.stringify(mutate(malformed.body)),
      }),
      '22023',
    );
  for (const body of [
    malformed.original.replace('{', '{"name":"duplicate",'),
    malformed.original.replace(
      '"requirements": {',
      '"requirements": {"service":"construction",',
    ),
    malformed.original.replace(
      '"site_address": {',
      '"site_address": {"city":"Chennai",',
    ),
    ' '.repeat(65537) + malformed.original,
  ])
    expectError(call('commit', { ...malformed, original: body }), '22023');
  assert.deepEqual(counts(), absentCounts);
  console.log(
    'PASS: SQL rejects foreign IDs, version/assignment/branch widening, duplicate JSON keys, malformed details and body overflow before acceptance',
  );

  const deleted = intent();
  const deletedReceipt = commit(deleted);
  run(
    auth(
      `select public.crm_delete_lead(${literal(org)},${json({ id: deletedReceipt.receipt.leadId, version: 1 })})`,
    ),
  );
  assert.equal(
    run(
      `select count(*) from public.leads where id=${literal(deletedReceipt.receipt.leadId)}`,
    ),
    '0',
  );
  assert.deepEqual(recovery(deleted), deletedReceipt);
  const afterDelete = counts();
  assert.deepEqual(commit(deleted), deletedReceipt);
  assert.deepEqual(counts(), afterDelete);
  const deletion = execute(
    `delete from private.universal_lead_create_receipts where submission_id=${literal(deleted.id)}`,
  );
  assert.notEqual(deletion.status, 0);
  assert.match(deletion.stderr, /23514/);
  console.log(
    'PASS: accepted create identity survives canonical lead deletion and cannot be individually erased or reexecuted',
  );

  const historical = intent(),
    historicalReceipt = commit(historical);
  const oldGeneration = generation();
  run(
    `update private.universal_staging_lead_create_scopes set enabled=false where organization_id=${literal(org)}`,
  );
  expectError(callAdmission('receipt-directory'), '42501');
  run(
    `update private.universal_staging_lead_create_scopes set enabled=true,generation=${literal(oldGeneration)} where organization_id=${literal(org)}`,
  );
  assert.notEqual(generation(), oldGeneration);
  expectError(call('commit', historical), '40001');
  assert.deepEqual(recovery(historical), historicalReceipt);
  assert.equal(
    recovery(historical, editor),
    null,
    'another authorized actor cannot read a retained original',
  );
  const nextGeneration = generation();
  run(
    `delete from ${createConfig};insert into private.universal_staging_lead_create_scopes(organization_id,enabled,reviewed_until,generation) values(${literal(org)},true,now()+interval '1 day',${literal(nextGeneration)})`,
  );
  assert.notEqual(generation(), nextGeneration);
  assert.deepEqual(recovery(historical), historicalReceipt);
  console.log(
    'PASS: enrollment update/disable/re-enable/delete-recreate ABA fences old queued origins while fresh read-only recovery preserves exact history',
  );

  const question = randomUUID();
  run(
    `insert into public.crm_requirement_fields(id,organization_id,name,key,field_type) values(${literal(question)},${literal(org)},'Configured fixture','create_fixture_question','text')`,
  );
  for (const table of [
    'lead_sources',
    'crm_pipeline_stages',
    'crm_requirement_fields',
  ]) {
    const id =
      table === 'crm_requirement_fields'
        ? question
        : run(
            `select id from public.${table} where organization_id=${literal(org)} order by id limit 1`,
          );
    const before = epoch();
    run(
      `update public.${table} set name=name||' changed' where id=${literal(id)};update public.${table} set name=left(name,length(name)-8) where id=${literal(id)}`,
    );
    assert.notEqual(epoch(), before);
    const unchanged = epoch();
    run(
      `begin;update public.${table} set name=name||' rollback' where id=${literal(id)};rollback`,
    );
    assert.equal(epoch(), unchanged);
    expectError(callAdmission(), '40001', owner, {
      before: `update public.${table} set name=name||' pending' where id=${literal(id)};`,
    });
    run(
      `begin;set constraints all immediate;update public.${table} set name=name where id=${literal(id)};commit`,
    );
    assert.equal(
      run('select count(*) from private.universal_lead_create_pending'),
      '0',
    );
  }
  const beforeRecreate = epoch();
  run(`create temporary table saved_question as select * from public.crm_requirement_fields where id=${literal(question)};
    delete from public.crm_requirement_fields where id=${literal(question)};insert into public.crm_requirement_fields select * from saved_question`);
  assert.notEqual(epoch(), beforeRecreate);
  const beforeTruncate = epoch();
  run(
    `create temporary table saved_questions as table public.crm_requirement_fields;truncate public.crm_requirement_fields;insert into public.crm_requirement_fields select * from saved_questions`,
  );
  assert.notEqual(epoch(), beforeTruncate);
  // Referenced source/stage truncation is inspected only in a rolled-back
  // owner fixture transaction. It still must rotate the retained global epoch.
  for (const table of ['lead_sources', 'crm_pipeline_stages']) {
    const inserted = randomUUID(),
      key = 'create_epoch_' + table;
    const columns =
      run(`select string_agg(quote_ident(attname),',' order by attnum) from pg_attribute
      where attrelid=${literal('public.' + table)}::regclass and attnum>0 and not attisdropped and attgenerated=''`);
    run(
      `insert into public.${table}(id,organization_id,name,key) values(${literal(inserted)},${literal(org)},'Epoch fixture',${literal(key)})`,
    );
    const beforeDelete = epoch();
    run(`create temporary table source_image as select * from public.${table} where id=${literal(inserted)};
      delete from public.${table} where id=${literal(inserted)};insert into public.${table}(${columns}) select ${columns} from source_image`);
    assert.notEqual(epoch(), beforeDelete);
    const beforeReset = epoch();
    const truncatedEpoch =
      run(`begin;truncate public.${table} cascade;set constraints all immediate;
      select private.universal_lead_create_catalog_epoch(${literal(org)});rollback`);
    assert.match(truncatedEpoch, /^[a-f0-9]{64}$/);
    assert.notEqual(truncatedEpoch, beforeReset);
    assert.equal(
      epoch(),
      beforeReset,
      'rolled-back TRUNCATE restores the prior epoch',
    );
  }
  const afterCatalog = intent();
  run(
    `update public.crm_requirement_fields set name=name||' changed' where id=${literal(question)}`,
  );
  expectError(call('commit', afterCatalog), '40001');
  assert.deepEqual(recovery(historical), historicalReceipt);
  console.log(
    'PASS: configuration ABA, delete/reinsert, TRUNCATE, rollback and immediate-constraint pending ordering; stale queued config rejected and historical recovery retained',
  );

  run(
    `insert into public.crm_requirement_fields(organization_id,name,key,field_type,required) select ${literal(org)},'Required fixture '||n,'create_required_'||n,'text',true from generate_series(1,30)n`,
  );
  const complete = admission();
  assert.equal(
    complete.catalog.requirementFields.filter((field) =>
      field.key.startsWith('create_required_'),
    ).length,
    30,
  );
  assert.throws(() => intent({ grant: complete }));
  const extraRequirements = Object.fromEntries(
    complete.catalog.requirementFields
      .filter((field) => field.key.startsWith('create_required_'))
      .map((field) => [field.key, 'answered']),
  );
  commit(intent({ grant: complete, extraRequirements }));
  run(
    `insert into public.crm_requirement_fields(organization_id,name,key,field_type) select ${literal(org)},'Overflow fixture '||n,'create_overflow_'||n,'text' from generate_series(1,101)n`,
  );
  expectError(callAdmission(), '54000');
  assert.equal(admission('receipt-directory').catalog, null);
  run(
    `delete from public.crm_requirement_fields where organization_id=${literal(org)} and (key like 'create_required_%' or key like 'create_overflow_%')`,
  );
  console.log(
    'PASS: complete catalog includes more than25 questions, enforces all required answers and fails closed on row overflow without blocking metadata-only receipt discovery',
  );

  const mvccDraft = randomUUID(),
    beforeMvcc = admission('command', mvccDraft);
  // The wrapper is confined to this disposable database. It pauses the body
  // read inside the same STABLE statement while a separate config write commits.
  run(`alter function private.universal_lead_create_catalog(uuid) rename to universal_lead_create_test_catalog;
    create function private.universal_lead_create_catalog(p_org uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
    begin perform pg_advisory_xact_lock(786541,601);return private.universal_lead_create_test_catalog(p_org);end$$`);
  let oldSnapshot;
  await hold('select pg_advisory_xact_lock(786541,601)', async (release) => {
    const name = 'create_snapshot_' + randomUUID();
    const reader = child(
      auth(callAdmission('command', mvccDraft), owner, { readOnly: true }),
      name,
    );
    await until(() => blocked(name), 'STABLE catalog snapshot');
    run(
      `update public.crm_requirement_fields set name=name||' observed' where id=${literal(question)}`,
    );
    await release();
    const result = await reader.done;
    assert.equal(result.code, 0, result.stderr);
    oldSnapshot = JSON.parse(result.stdout);
  });
  run(
    'drop function private.universal_lead_create_catalog(uuid);alter function private.universal_lead_create_test_catalog(uuid) rename to universal_lead_create_catalog',
  );
  assert.equal(
    oldSnapshot.authority.fingerprint,
    beforeMvcc.authority.fingerprint,
  );
  assert.deepEqual(oldSnapshot.catalog, beforeMvcc.catalog);
  assert.notEqual(
    admission('command', mvccDraft).authority.fingerprint,
    oldSnapshot.authority.fingerprint,
  );
  console.log(
    'PASS: paused STABLE admission returns one coherent old catalog/epoch while a committed configuration mutation is visible to the next proof',
  );

  const once = intent();
  const beforeOnce = counts();
  let firstConcurrent, secondConcurrent;
  await hold(
    `select 1 from public.organizations where id=${literal(org)} for update`,
    async (release) => {
      const nameA = 'create_same_a_' + randomUUID(),
        nameB = 'create_same_b_' + randomUUID();
      const a = child(auth(call('commit', once)), nameA),
        b = child(auth(call('commit', once)), nameB);
      await until(
        () => blocked(nameA) && blocked(nameB),
        'same submission org waiters',
      );
      await release();
      [firstConcurrent, secondConcurrent] = await Promise.all([a.done, b.done]);
    },
  );
  assert.equal(firstConcurrent.code, 0, firstConcurrent.stderr);
  assert.equal(secondConcurrent.code, 0, secondConcurrent.stderr);
  assert.deepEqual(
    JSON.parse(firstConcurrent.stdout),
    JSON.parse(secondConcurrent.stdout),
  );
  assert.equal(counts().leads, beforeOnce.leads + 1);
  assert.equal(counts().receipts, beforeOnce.receipts + 1);
  const sharedPhone = '+91 98' + String(++phoneSequence).padStart(8, '0');
  const distinctA = intent({ phone: sharedPhone }),
    distinctB = intent({ phone: sharedPhone });
  const beforeDistinct = counts();
  await hold(
    `select 1 from public.organizations where id=${literal(org)} for update`,
    async (release) => {
      const nameA = 'create_contact_a_' + randomUUID(),
        nameB = 'create_contact_b_' + randomUUID();
      const a = child(auth(call('commit', distinctA)), nameA),
        b = child(auth(call('commit', distinctB)), nameB);
      await until(
        () => blocked(nameA) && blocked(nameB),
        'distinct contact preflight waiters',
      );
      await release();
      const results = await Promise.all([a.done, b.done]);
      for (const result of results) assert.equal(result.code, 0, result.stderr);
      assert.notEqual(
        JSON.parse(results[0].stdout).receipt.leadId,
        JSON.parse(results[1].stdout).receipt.leadId,
      );
    },
  );
  assert.equal(counts().leads, beforeDistinct.leads + 2);
  expectError(call('commit', intent({ phone: sharedPhone })), '22023');
  console.log(
    'PASS: real same-submission concurrency writes once; distinct preflight-passing contact duplicates preserve canonical non-unique policy',
  );

  const revokedGrant = intent({ actor: editor });
  await hold(
    `select 1 from public.organizations where id=${literal(org)} for no key update`,
    async (release, holder) => {
      const name = 'create_grant_' + randomUUID();
      const writer = child(auth(call('commit', revokedGrant), editor), name);
      await until(
        () => blocked(name),
        'writer before committed grant revocation',
      );
      holder.process.stdin.write(
        `delete from public.role_permissions where role_id=${literal(role)} and permission_id=(select id from public.permissions where key='lead.create');select 'REVOKED';\n`,
      );
      await until(
        () => holder.output().includes('REVOKED'),
        'grant revocation under canonical org lock',
      );
      await release();
      const result = await writer.done;
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /42501|40001/);
    },
  );
  run(
    `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(role)},id from public.permissions where key='lead.create'`,
  );
  console.log(
    'PASS: current canonical permission is rechecked after waiting for a committed grant deletion under the existing organization lock',
  );

  const waitingItem = intent({ actor: editor });
  await hold(
    `select 1 from public.organizations where id=${literal(org)} for no key update`,
    async (release) => {
      const name = 'create_revoked_' + randomUUID();
      const writer = child(auth(call('commit', waitingItem), editor), name);
      await until(() => blocked(name), 'writer before organization lock');
      // Enrollment is intentionally independent of canonical organization locks.
      run(
        `update private.universal_staging_lead_create_scopes set enabled=false where organization_id=${literal(org)}`,
      );
      await release();
      const result = await writer.done;
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /42501|40001/);
    },
  );
  run(
    `update private.universal_staging_lead_create_scopes set enabled=true where organization_id=${literal(org)}`,
  );
  for (const relation of [
    'public.leads',
    'private.universal_lead_create_receipts',
  ]) {
    const event =
      relation === 'public.leads' ? 'before insert' : 'after update';
    run(`create function private.create_test_pause() returns trigger language plpgsql set search_path='' as $$begin perform pg_advisory_xact_lock(786541,600);return new;end$$;
      create trigger create_test_pause ${event} on ${relation} for each row execute function private.create_test_pause()`);
    const item = intent(),
      before = counts();
    await hold('select pg_advisory_xact_lock(786541,600)', async (release) => {
      const name = 'create_inflight_' + randomUUID();
      const writer = child(auth(call('commit', item)), name);
      await until(() => blocked(name), 'writer inside ' + relation);
      run(
        `update private.universal_staging_lead_create_scopes set enabled=false where organization_id=${literal(org)}`,
      );
      await release();
      const result = await writer.done;
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /42501|40001/);
    });
    assert.deepEqual(counts(), before);
    run(
      `drop trigger create_test_pause on ${relation};drop function private.create_test_pause();update private.universal_staging_lead_create_scopes set enabled=true where organization_id=${literal(org)}`,
    );
  }
  console.log(
    'PASS: independent retirement while waiting, inside canonical writer and after receipt completion rolls back lead/activity/receipt atomically',
  );

  run(
    `update private.universal_staging_lead_create_scopes set reviewed_until=now()+interval '1 second' where organization_id=${literal(org)}`,
  );
  const expiring = intent(),
    beforeExpiry = counts();
  await hold(
    `select 1 from public.organizations where id=${literal(org)} for update`,
    async (release) => {
      const name = 'create_expired_' + randomUUID(),
        writer = child(auth(call('commit', expiring)), name);
      await until(() => blocked(name), 'expiring writer');
      await delay(1100);
      await release();
      const result = await writer.done;
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /42501|40001/);
    },
  );
  assert.deepEqual(counts(), beforeExpiry);
  run(
    `update private.universal_staging_lead_create_scopes set reviewed_until=now()+interval '1 day' where organization_id=${literal(org)}`,
  );
  const retained = counts().receipts;
  run(`begin;set local request.jwt.claim.sub=${literal(owner)};do $proof$ declare preview jsonb;begin
    preview:=public.owner_test_data_reset_preview(${literal(org)});
    if (preview->'counts'->>'private.universal_lead_create_receipts')::integer is distinct from ${retained} then raise exception 'Missing create receipts';end if;
    perform public.owner_test_data_reset_execute(${literal(org)},preview->>'required_phrase',preview->>'signature');
    if exists(select 1 from private.universal_lead_create_receipts where organization_id=${literal(org)}) or exists(select 1 from ${createConfig}) then raise exception 'Reset omitted create targets';end if;
    if not exists(select 1 from private.universal_lead_create_epochs where kind='organization' and identity_id=${literal(org)}) then raise exception 'Reset removed retained epoch';end if;
    end $proof$;rollback`);
  assert.equal(counts().receipts, retained);
  assert.equal(
    run('select count(*) from private.universal_lead_create_pending'),
    '0',
  );
  console.log(
    'PASS: deadline cannot renew across lock wait; explicit guarded owner reset includes receipt/enrollment but retains incarnation epochs',
  );
} finally {
  for (const process of children) process.kill('SIGTERM');
  run('drop database if exists "' + database + '" with (force)', base);
  rmSync(directory, { recursive: true, force: true });
}
