import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or supplier fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'operation_plans_' + randomUUID().replaceAll('-', '');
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
  literal(actor) +
  ';set local role authenticated;';
const auth = (sql, actor = owner) => begin(actor) + sql + ';commit;';
const children = new Set();
const schemaDirectory = mkdtempSync(join(tmpdir(), 'operation-plan-contract-'));
let lockWaits = 0;
let competingCases = 0;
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
  const applicationName = 'plan_' + randomUUID();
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
    }, 'exact competing session waits on the authoritative canonical row lock');
    lockWaits++;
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
      maxBuffer: 24 * 1024 * 1024,
      env: {
        ...process.env,
        TEST_DATABASE_URL: connection,
        ALLOW_TEST_DATABASE_RESET: 'yes',
      },
    },
  );
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.status, 0, initialized.stderr);
  if (verifyCanonical)
    passed(
      'the complete canonical database regression suite accepts the additive execution plan migration',
    );
  if (!process.argv.includes('--skip-types')) {
    for (const mode of process.argv.includes('--generate-types')
      ? [[], ['--check']]
      : [['--check']]) {
      const types = spawnSync(
        process.execPath,
        ['packages/database/scripts/generate-types.mjs', ...mode],
        {
          encoding: 'utf8',
          timeout: 30000,
          env: { ...process.env, TEST_DATABASE_URL: connection },
        },
      );
      assert.equal(types.error, undefined);
      assert.equal(types.status, 0, types.stderr);
    }
    passed('applied execution plan RPC types match the generated catalog');
  }
  const execution = readFileSync(file('tests/execution.sql'), 'utf8').replace(
    /rollback;\s*$/i,
    '',
  );
  const operations = readFileSync(file('tests/operations.sql'), 'utf8');
  const boundary = " ht=public.operations_save(org,'handover_templates'";
  assert.ok(operations.includes(boundary));
  run(
    execution +
      operations.slice(0, operations.indexOf(boundary)) +
      'end$$;commit;',
  );
  const project = run(
    `select c.project_id from public.contracts c join public.quotation_revisions r on r.id=c.revision_id join public.quotations q on q.id=r.quotation_id where q.quotation_number='EXECUTION-TEST'`,
  );
  const primaryPlan = run(
    `select id from public.execution_plans where organization_id=${literal(org)} and project_id=${literal(project)}`,
  );
  const finalTemplate = run(
    `select id from public.inspection_templates where organization_id=${literal(org)} and name='Final acceptance'`,
  );
  const pendingFinal = run(
    `select id from public.project_inspections where organization_id=${literal(org)} and project_id=${literal(project)} and template_id=${literal(finalTemplate)} and status='draft'`,
  );
  run(
    auth(
      `select public.operations_inspection(${literal(org)},'approve',jsonb_build_object('id',${literal(pendingFinal)},'version',1,'status','passed','results','[{"key":"finish","result":"pass","note":"Repaired"}]'::jsonb))`,
    ),
  );
  const value = (v) => literal(JSON.stringify(v)) + '::jsonb';
  const json = (sql, actor = owner) =>
    JSON.parse(run(auth(sql, actor)) || 'null');
  const context = (actor = owner, scope = project) =>
    json(
      `select public.operation_plan_context(${literal(org)},${literal(scope)})`,
      actor,
    );
  const initial = context();
  assert.equal(initial.complete, true, initial.reason);
  assert.ok(initial.sources.some((s) => s.kind === 'plan'));
  assert.ok(
    initial.sources.some(
      (s) => s.kind === 'revision' && s.revision.status === 'approved',
    ),
  );
  passed(
    'complete canonical project source includes current physical review and frozen approved history',
  );
  const { build } = await import('esbuild');
  const contractBundle = await build({
    stdin: {
      contents: `
    import assert from 'node:assert/strict';import{readFileSync}from'node:fs';
    import{parseOperationPlanContext}from'./apps/business-app/src/app/dashboard/operations/operation-plan-data';
    import{operationPlanReceiptSchema,operationPlanReceiptMatches}from'./apps/business-app/src/app/dashboard/operations/operation-plan-schema';
    const p=JSON.parse(readFileSync(0,'utf8'));parseOperationPlanContext(p.context,p.org,p.project);
    if(p.receipt){const r=p.receipt;const receipt=operationPlanReceiptSchema.parse({ok:true,operation:r.operation,projectId:r.project_id,submissionId:r.submission_id,target:r.target,values:r.values,result:r.result});assert.ok(operationPlanReceiptMatches(receipt,p.original,r.submission_id));}
  `,
      resolveDir: process.cwd(),
      sourcefile: 'operation-plan-contract-proof.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    plugins: [
      {
        name: 'isolate-read-contract',
        setup(build) {
          build.onResolve(
            { filter: /^(server-only|@business-os\/auth\/server)$/ },
            (args) => ({ path: args.path, namespace: 'contract-stub' }),
          );
          build.onLoad({ filter: /.*/, namespace: 'contract-stub' }, () => ({
            contents:
              'export async function pageServices(){throw new Error("Unexpected page service")}',
          }));
        },
      },
    ],
  });
  const contractFile = join(schemaDirectory, 'contract.mjs');
  writeFileSync(contractFile, contractBundle.outputFiles[0].text);
  const interoperable = (data, receipt, c, scope = project) => {
    const result = spawnSync(process.execPath, [contractFile], {
      input: JSON.stringify({
        org,
        project: scope,
        context: data,
        receipt,
        original: c
          ? {
              operation: c.operation,
              projectId: c.projectId ?? scope,
              target: c.target,
              values: c.values,
            }
          : undefined,
      }),
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
  };
  interoperable(initial);
  run(`create function public.test_execution_plan_contract(p_project uuid) returns uuid language plpgsql security definer set search_path='' as $$
  declare org uuid=${literal(org)};customer uuid;root uuid=gen_random_uuid();revision uuid=gen_random_uuid();contract uuid;estimate uuid;scope uuid;v integer;share jsonb;snapshot jsonb;
  begin
   select customer_id into customer from public.projects where organization_id=org and id=p_project;
   snapshot=jsonb_build_object('snapshot_version',1,'name','Additional physical execution scope','line_type','manual','quantity','1','unit',jsonb_build_object('key','each','label','Each'),'display_rate','1000','effective_amount','1000','final_amount','1000','discount_amount','0','minimum_amount',null,'customer_specifications','[]'::jsonb);
   insert into public.quotations(id,organization_id,customer_id,project_id,quotation_number) values(root,org,customer,p_project,'PLAN-FIXTURE-'||root::text);
   insert into public.quotation_revisions(id,organization_id,quotation_id,project_id,revision_number,currency,valid_until,document_snapshot)
    select revision,org,root,p_project,1,'INR',current_date+30,jsonb_build_object('branding',branding,'customer',jsonb_build_object('name','Execution Customer','billing_address','{}'::jsonb),'project',jsonb_build_object('name','Execution Project','site_address','{}'::jsonb),'display',jsonb_build_object('quantity',true,'unit_rate',true,'specifications',true)) from public.organization_quotation_settings where organization_id=org;
   insert into public.quotation_items(organization_id,revision_id,project_id,snapshot) values(org,revision,p_project,snapshot);
   update public.quotation_revisions set status='issued',issued_at=now(),totals=private.quotation_totals(id,discount) where id=revision;
   update public.quotations set status='issued',current_revision_id=revision where id=root;
   share=public.quotation_share_manage(org,'create',jsonb_build_object('revision_id',revision));
   perform public.public_quotation(share->>'token','respond','{"action":"approved","name":"Execution Customer","acknowledged":true}');
   contract=public.contract_create(org,revision);
   estimate=public.execution_estimate_command(org,'create',jsonb_build_object('contract_id',contract));
   for scope in select id from public.execution_estimate_scope_items where revision_id=estimate order by id loop
    select version into v from public.execution_estimate_revisions where id=estimate;
    perform public.execution_estimate_command(org,'exclude_scope',jsonb_build_object('id',estimate,'version',v,'scope_id',scope,'reason','Explicitly excluded for physical planning fixture'));
   end loop;
   select version into v from public.execution_estimate_revisions where id=estimate;
   perform public.execution_estimate_command(org,'submit',jsonb_build_object('id',estimate,'version',v));
   perform public.execution_estimate_command(org,'approve',jsonb_build_object('id',estimate,'version',v+1));
   return contract;
  end$$`);
  const newContract = (scope = project) =>
    run(auth(`select public.test_execution_plan_contract(${literal(scope)})`));
  const current = (kind, id, actor = owner, scope = project) => {
    const data = context(actor, scope);
    assert.equal(data.complete, true, data.reason);
    const s = [...data.creations, ...data.sources].find(
      (s) =>
        s.kind === kind &&
        (kind === 'creation'
          ? s.target.contractId
          : kind === 'plan'
            ? s.target.planId
            : s.target.revisionId) === id,
    );
    assert.ok(s, 'complete exact ' + kind + ' source');
    return s;
  };
  const rpc = (
    c,
    lookup = false,
    scope = c.projectId ?? project,
    organization = org,
  ) =>
    `select public.operation_plan_${lookup ? 'receipt_read' : 'commit'}(${literal(organization)},${literal(scope)},${literal(c.operation)},${value(c.target)},${value(c.values)},${literal(c.key)})`;
  const send = (c) => json(rpc(c));
  const createValues = (id) => ({
    contract_id: id,
    manager_id: '',
    planned_start: '',
    planned_end: '',
    notes: '  Exact original physical plan notes  ',
  });
  const create = (contract = newContract(), scope = project) => {
    const c = {
      operation: 'plan_create',
      projectId: scope,
      target: current('creation', contract, owner, scope).target,
      values: createValues(contract),
      key: randomUUID(),
    };
    return { ...c, receipt: send(c) };
  };
  const addTask = (plan, done = true, scope = project) => {
    const task = run(
      auth(
        `select public.operations_save(${literal(org)},'project_tasks',${value({ project_id: scope, plan_id: plan, title: 'Retained plan task ' + randomUUID() })})`,
      ),
    );
    if (done)
      run(
        auth(
          `select public.operations_task(${literal(org)},'task',${value({ id: task, version: 1, status: 'done', completion_percentage: '100', reason: 'Fixture completion' })})`,
        ),
      );
    return task;
  };
  const make = (operation, scope = project) => {
    if (operation === 'plan_create') {
      const contract = newContract(scope);
      return {
        operation,
        projectId: scope,
        target: current('creation', contract, owner, scope).target,
        values: createValues(contract),
        key: randomUUID(),
      };
    }
    const first = create(newContract(scope), scope),
      plan = first.receipt.result.planId,
      revision = first.receipt.result.revisionId;
    if (operation === 'plan_approve' || operation === 'plan_revise')
      addTask(plan, true, scope);
    if (operation === 'plan_revise')
      run(
        auth(
          `select public.operations_plan(${literal(org)},'approve',${value({ id: revision, version: 1 })})`,
        ),
      );
    return {
      operation,
      projectId: scope,
      target: current(
        ['plan_revise', 'plan_status'].includes(operation)
          ? 'plan'
          : 'revision',
        ['plan_revise', 'plan_status'].includes(operation) ? plan : revision,
        owner,
        scope,
      ).target,
      values:
        operation === 'plan_status'
          ? { status: 'cancelled', reason: '  Original cancellation reason  ' }
          : operation === 'plan_revise'
            ? { notes: '  Exact new revision notes  ' }
            : {},
      key: randomUUID(),
    };
  };
  const legacy = (c) => {
    if (c.operation === 'plan_refresh')
      return `select public.operations_plan_refresh(${literal(org)},${literal(c.target.revisionId)},${c.target.revisionVersion})`;
    const input =
      c.operation === 'plan_create'
        ? { ...c.values }
        : {
            ...c.values,
            id: c.target.revisionId ?? c.target.planId,
            version: c.target.revisionId
              ? c.target.revisionVersion
              : c.target.planVersion,
          };
    for (const k of ['manager_id', 'planned_start', 'planned_end'])
      if (input[k] === '') delete input[k];
    return `select public.operations_plan(${literal(org)},${literal(c.operation.slice(5))},${value(input)})`;
  };
  const rejects = (sql, code = '40001', actor = owner) => {
    const result = spawnSync(bin, args(connection), {
      input: auth(sql, actor),
      encoding: 'utf8',
      timeout: 40000,
    });
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, new RegExp(code));
    assert.doesNotMatch(result.stderr, /40P01/);
    return result;
  };
  const snapshot = () =>
    JSON.parse(
      run(`select jsonb_build_object(
    'plans',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from public.execution_plans r where organization_id=${literal(org)}),
    'revisions',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from public.execution_plan_revisions r where organization_id=${literal(org)}),
    'tasks',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from public.project_tasks r where organization_id=${literal(org)}),
    'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by submission_id),'[]') from private.operation_plan_receipts r where organization_id=${literal(org)}),
    'sources',(select coalesce(jsonb_agg(to_jsonb(r) order by contract_id),'[]') from private.operation_plan_contract_sources r where organization_id=${literal(org)}),
    'projectSources',(select coalesce(jsonb_agg(to_jsonb(r) order by project_id),'[]') from private.operation_plan_project_sources r where organization_id=${literal(org)}),
    'global',(select to_jsonb(r) from private.operation_plan_global r),
    'feedHeads',(select coalesce(jsonb_agg(to_jsonb(r) order by project_id),'[]') from private.mobile_project_feed_heads r where organization_id=${literal(org)}),
    'feedEvents',(select count(*) from private.mobile_project_feed_events where organization_id=${literal(org)}),
    'feedPending',(select count(*) from private.mobile_project_feed_pending where organization_id=${literal(org)}),
    'events',(select count(*) from public.project_execution_events where organization_id=${literal(org)}),
    'automation',(select count(*) from public.automation_events where organization_id=${literal(org)}),
    'audit',(select count(*) from public.audit_logs where organization_id=${literal(org)}),
    'sequence',(select coalesce(jsonb_agg(to_jsonb(r) order by kind,year),'[]') from private.finance_sequences r where organization_id=${literal(org)}),
    'financial',jsonb_build_object('payments',(select count(*) from public.payments where organization_id=${literal(org)}),'receipts',(select count(*) from public.receipts where organization_id=${literal(org)}),
      'invoices',(select count(*) from public.invoices where organization_id=${literal(org)}),'stock',(select count(*) from public.inventory_transactions where organization_id=${literal(org)}),
      'acceptance',(select count(*) from public.quotation_customer_responses where organization_id=${literal(org)})))`),
    );
  const untouched = snapshot(),
    unknown = {
      operation: 'plan_refresh',
      target: initial.sources.find(
        (s) => s.kind === 'revision' && s.revision.status === 'draft',
      ).target,
      values: {},
      key: randomUUID(),
    };
  context();
  assert.equal(json(rpc(unknown, true)), null);
  assert.deepEqual(snapshot(), untouched);
  passed(
    'complete context and unknown receipt reads have no business reservation numbering or financial effects',
  );
  const first = create(),
    firstProof = first.receipt;
  assert.equal(firstProof.result.entity, 'execution_plans');
  assert.equal(firstProof.result.version, 1);
  assert.equal(firstProof.result.planVersion, 1);
  assert.equal(firstProof.result.revisionVersion, 1);
  assert.equal(firstProof.result.revisionStatus, 'draft');
  assert.deepEqual(firstProof.values, first.values);
  const afterFirst = snapshot();
  assert.deepEqual(send(first), firstProof);
  assert.deepEqual(json(rpc(first, true)), firstProof);
  assert.deepEqual(snapshot(), afterFirst);
  assert.equal(
    afterFirst.plans.find((p) => p.id === firstProof.result.planId).manager_id,
    null,
  );
  assert.equal(
    afterFirst.plans.find((p) => p.id === firstProof.result.planId)
      .planned_start,
    null,
  );
  rejects(rpc({ ...first, key: randomUUID() }));
  assert.deepEqual(snapshot(), afterFirst);
  passed(
    'one plan per contract retains exact original creation and initial draft without borrowing existing writer returns',
  );
  const ca = newContract(),
    cb = newContract(),
    independent = context();
  const queued = (id) => ({
    operation: 'plan_create',
    target: independent.creations.find((s) => s.target.contractId === id)
      .target,
    values: createValues(id),
    key: randomUUID(),
  });
  const a = queued(ca),
    b = queued(cb);
  send(a);
  assert.deepEqual(current('creation', cb).target, b.target);
  send(b);
  passed(
    'independently queued creations on unchanged different contracts remain eligible after another plan is created',
  );
  const refreshed = make('plan_refresh'),
    refreshBefore = snapshot(),
    refreshProof = send(refreshed),
    refreshAfter = snapshot();
  assert.equal(refreshProof.result.planVersion, refreshed.target.planVersion);
  assert.equal(
    refreshProof.result.revisionVersion,
    refreshed.target.revisionVersion + 1,
  );
  assert.deepEqual(
    refreshAfter.plans.find((p) => p.id === refreshed.target.planId),
    refreshBefore.plans.find((p) => p.id === refreshed.target.planId),
  );
  passed(
    'refresh advances only revision version and preserves exact physical plan snapshot',
  );
  const approval = make('plan_approve'),
    approvalSource = current('revision', approval.target.revisionId),
    approvalProof = send(approval);
  assert.equal(approvalProof.result.planVersion, approval.target.planVersion);
  assert.equal(
    approvalProof.result.revisionVersion,
    approval.target.revisionVersion + 1,
  );
  assert.equal(approvalProof.result.status, 'approved');
  assert.deepEqual(
    current('revision', approval.target.revisionId).savedSnapshot,
    approvalSource.review,
  );
  const unicodeNotes = 'a'.repeat(9000) + '😀'.repeat(700);
  const revise = {
      operation: 'plan_revise',
      target: current('plan', approval.target.planId).target,
      values: { notes: unicodeNotes },
      key: randomUUID(),
    },
    reviseProof = send(revise);
  assert.equal(reviseProof.result.planVersion, revise.target.planVersion + 1);
  assert.equal(reviseProof.result.revisionVersion, 1);
  assert.notEqual(reviseProof.result.id, approvalProof.result.id);
  const approvedPrior = current('revision', approvalProof.result.id),
    nextApproval = {
      operation: 'plan_approve',
      target: current('revision', reviseProof.result.id).target,
      values: {},
      key: randomUUID(),
    },
    nextProof = send(nextApproval),
    priorAfter = current('revision', approvalProof.result.id);
  assert.deepEqual(nextProof.result.supersededRevision, {
    id: approvalProof.result.id,
    version: approvalProof.result.version,
    status: 'superseded',
  });
  assert.equal(priorAfter.revision.version, approvedPrior.revision.version);
  assert.deepEqual(priorAfter.savedSnapshot, approvedPrior.savedSnapshot);
  passed(
    'revise creates a new draft while approval preserves plan version and every previous approved snapshot version',
  );
  const status = make('plan_status');
  status.values.reason = unicodeNotes;
  const statusBefore = snapshot(),
    statusProof = send(status),
    statusAfter = snapshot();
  assert.equal(statusProof.result.planVersion, status.target.planVersion + 1);
  assert.equal(statusProof.result.planStatus, 'cancelled');
  assert.equal(statusProof.result.revisionId, null);
  assert.equal(statusProof.result.estimateRevisionId, null);
  assert.deepEqual(statusAfter.revisions, statusBefore.revisions);
  assert.deepEqual(statusAfter.financial, statusBefore.financial);
  passed(
    'status advances only the physical plan and never implies payment commercial acceptance or a revision change',
  );
  const dated = make('plan_create');
  dated.values = {
    ...dated.values,
    contract_id: dated.values.contract_id.toUpperCase(),
    manager_id: owner.toUpperCase(),
    planned_start: '0001-01-01',
    planned_end: '9999-12-31',
    notes: '  \n' + unicodeNotes + '  ',
  };
  const datedProof = send(dated),
    datedRow = snapshot().plans.find((p) => p.id === datedProof.result.planId);
  assert.deepEqual(datedProof.values, dated.values);
  assert.equal(datedRow.manager_id, owner);
  assert.equal(datedRow.planned_start, '0001-01-01');
  assert.equal(datedRow.planned_end, '9999-12-31');
  assert.equal(datedRow.notes, dated.values.notes);
  assert.equal(reviseProof.values.notes, unicodeNotes);
  assert.equal(statusProof.values.reason, unicodeNotes);
  passed(
    'plan create revision and status keep canonical code-point limits separate from raw UTF-16 and byte envelopes',
  );
  passed(
    'raw notes UUID spelling blank optional choices and complete Gregorian dates survive canonical conversion exactly',
  );
  const invalid = make('plan_create'),
    invalidBefore = snapshot();
  for (const fields of [
    { planned_start: '2026-' },
    { planned_start: '2026-02-30' },
    { planned_start: '2027-01-01', planned_end: '2026-01-01' },
    { notes: 'x'.repeat(10001) },
    { notes: '界'.repeat(7000) },
    { manager_id: randomUUID() },
  ]) {
    const c = {
      ...invalid,
      values: { ...invalid.values, ...fields },
      key: randomUUID(),
    };
    assert.equal(json(rpc(c, true)), null);
    rejects(rpc(c), '22023|22008|40001|42501');
    assert.deepEqual(snapshot(), invalidBefore);
  }
  const reason = make('plan_status'),
    reasonBefore = snapshot();
  for (const text of ['', ' \t\n', '\u00a0\ufeff', '  😀😀  ']) {
    const c = {
      ...reason,
      values: { status: 'cancelled', reason: text },
      key: randomUUID(),
    };
    assert.equal(json(rpc(c, true)), null);
    rejects(rpc(c), '22023');
    assert.deepEqual(snapshot(), reasonBefore);
  }
  send({ ...reason, values: { status: 'cancelled', reason: '  😀😀😀  ' } });
  const readOnlyStatus = {
    operation: 'plan_status',
    target: current('plan', primaryPlan).target,
    values: { status: 'ready_for_handover', reason: '' },
    key: randomUUID(),
  };
  rejects(rpc(readOnlyStatus), '22023');
  const identity = make('plan_approve');
  rejects(
    rpc({ ...identity, values: { id: identity.target.revisionId } }),
    '22023',
  );
  passed(
    'unfinished dates oversized notes invalid managers missing hosted reasons and surplus identities cannot mutate or reserve originals',
  );
  const actions = [
    'plan_create',
    'plan_revise',
    'plan_refresh',
    'plan_approve',
    'plan_status',
  ];
  for (const action of actions) {
    const c = make(action);
    run(auth(legacy(c)));
    const after = snapshot();
    assert.equal(json(rpc(c, true)), null);
    rejects(rpc(c));
    assert.deepEqual(snapshot(), after);
  }
  passed(
    'old generic canonical effects including existing plan and draft returns never become invented retained acknowledgments',
  );
  run(
    `create function public.test_plan_receipt_failure() returns trigger language plpgsql as $$begin raise exception 'injected receipt completion failure' using errcode='23514';end$$`,
  );
  for (const action of actions) {
    const c = make(action),
      before = snapshot();
    run(
      'create trigger test_plan_receipt_failure before update on private.operation_plan_receipts for each row execute function public.test_plan_receipt_failure()',
    );
    try {
      rejects(rpc(c), '23514');
      assert.deepEqual(snapshot(), before);
    } finally {
      run(
        'drop trigger test_plan_receipt_failure on private.operation_plan_receipts',
      );
    }
    assert.equal(json(rpc(c, true)), null);
    send(c);
  }
  passed(
    'receipt completion failure rolls back every canonical action revision numbering event and original reservation atomically',
  );
  for (const [c, proof] of [
    [first, firstProof],
    [refreshed, refreshProof],
    [approval, approvalProof],
    [revise, reviseProof],
    [nextApproval, nextProof],
    [status, statusProof],
  ]) {
    const before = snapshot();
    assert.deepEqual(json(rpc(c, true)), proof);
    assert.deepEqual(send(c), proof);
    assert.deepEqual(snapshot(), before);
    rejects(
      rpc({
        ...c,
        values: {
          ...c.values,
          ...('notes' in c.values ? { notes: c.values.notes.trim() } : {}),
        },
        target: { ...c.target, context: randomUUID() + ':' + 'a'.repeat(32) },
      }),
    );
  }
  passed(
    'original receipts recover exact raw commands and historical effects after later revisions approvals and terminal states',
  );
  for (const [c, proof] of [
    [first, firstProof],
    [refreshed, refreshProof],
    [approval, approvalProof],
    [revise, reviseProof],
    [nextApproval, nextProof],
    [status, statusProof],
  ])
    interoperable(context(), proof, c);
  passed(
    'actual canonical contexts and all five stored original outcomes satisfy the shared application contract',
  );
  run(`create function public.test_plan_inconsistent() returns trigger language plpgsql as $$begin
    if tg_argv[0]='create' then new.version=2;
    elsif tg_argv[0]='revise' or tg_argv[0]='refresh' then new.version=old.version;
    elsif tg_argv[0]='approve' and new.status='approved' then new.notes=new.notes||' inconsistent';
    elsif tg_argv[0]='status' then new.actual_end=current_date;end if;
    return new;end$$`);
  for (const action of actions) {
    const c = make(action),
      before = snapshot(),
      table = ['plan_refresh', 'plan_approve'].includes(action)
        ? 'execution_plan_revisions'
        : 'execution_plans';
    run(
      `create trigger test_plan_inconsistent before ${action === 'plan_create' ? 'insert' : 'update'} on public.${table} for each row execute function public.test_plan_inconsistent(${literal(action.slice(5))})`,
    );
    try {
      rejects(rpc(c), '40001');
      assert.deepEqual(snapshot(), before);
    } finally {
      run(`drop trigger test_plan_inconsistent on public.${table}`);
    }
    assert.equal(json(rpc(c, true)), null);
  }
  passed(
    'inconsistent canonical versions raw values and approval effects cannot publish a synthetic execution plan receipt',
  );
  const actorName = run(
      `select full_name from public.profiles where id=${literal(owner)}`,
    ),
    projectName = run(
      `select name from public.projects where id=${literal(project)}`,
    );
  for (const [label, change] of [
    [
      'profile label',
      `update public.profiles set full_name='Temporary plan manager label' where id=${literal(owner)};update public.profiles set full_name=${literal(actorName)} where id=${literal(owner)}`,
    ],
    [
      'project identity',
      `update public.projects set name=name||' changed' where id=${literal(project)};update public.projects set name=${literal(projectName)} where id=${literal(project)}`,
    ],
    [
      'actor status',
      `update public.profiles set status='suspended' where id=${literal(owner)};update public.profiles set status='active' where id=${literal(owner)}`,
    ],
  ]) {
    const c = make('plan_create');
    run('begin;' + change + ';commit;');
    rejects(rpc(c));
    assert.notDeepEqual(
      current('creation', c.target.contractId).target,
      c.target,
    );
    assert.equal(json(rpc(c, true)), null);
    assert.deepEqual(json(rpc(first, true)), firstProof);
    assert.ok(label);
  }
  const unitAba = make('plan_create');
  run(
    "begin;update public.units set dimension='length' where key='each';update public.units set dimension='count' where key='each';commit;",
  );
  rejects(rpc(unitAba));
  assert.equal(
    current('creation', unitAba.target.contractId).estimate.matchesCurrentScope,
    true,
  );
  for (const action of ['plan_refresh', 'plan_approve']) {
    const c = make(action),
      before = current('revision', c.target.revisionId);
    run(
      `begin;update public.execution_plan_revisions set notes=notes||' transient' where id=${literal(c.target.revisionId)};update public.execution_plan_revisions set notes=${literal(before.revision.notes)} where id=${literal(c.target.revisionId)};commit;`,
    );
    rejects(rpc(c));
    assert.equal(json(rpc(c, true)), null);
  }
  const structure = make('plan_approve'),
    task = current('revision', structure.target.revisionId).review.tasks[0];
  run(
    `begin;update public.project_tasks set notes='Temporary structure note' where id=${literal(task.id)};update public.project_tasks set notes=${literal(task.notes)} where id=${literal(task.id)};commit;`,
  );
  rejects(rpc(structure));
  const epoch = make('plan_create');
  run(
    `update private.operation_plan_contract_sources set version=2147483647 where contract_id=${literal(epoch.target.contractId)}`,
  );
  const atLimit = current('creation', epoch.target.contractId).target;
  run(
    `update public.contracts set updated_at=updated_at where id=${literal(epoch.target.contractId)}`,
  );
  const afterLimit = current('creation', epoch.target.contractId).target;
  assert.notEqual(
    atLimit.context.split(':')[0],
    afterLimit.context.split(':')[0],
  );
  passed(
    'profile project actor revision physical review and epoch rollover ABA invalidate old sources without erasing original proof',
  );
  const member = 'abababab-abab-4bab-8bab-abababababab',
    memberRole = randomUUID();
  run(`begin;insert into auth.users(id,email) values(${literal(member)},'retained-plan-member@example.test');
    insert into public.organization_memberships(organization_id,user_id,status) values(${literal(org)},${literal(member)},'active');
    insert into public.roles(id,organization_id,key,name) values(${literal(memberRole)},${literal(org)},'retained_plan_member','Retained plan member');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in ('execution.view','execution.manage','execution.approve');
    insert into public.membership_roles(organization_id,membership_id,role_id) select ${literal(org)},id,${literal(memberRole)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(member)};
    insert into public.project_execution_members(organization_id,project_id,user_id) values(${literal(org)},${literal(project)},${literal(member)});commit;`);
  const grants = (keys, enabled) =>
    enabled
      ? `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in (${keys.map(literal).join(',')}) on conflict do nothing`
      : `delete from public.role_permissions where role_id=${literal(memberRole)} and permission_id in(select id from public.permissions where key in (${keys.map(literal).join(',')}))`;
  const forActor = (c, actor) => ({
    ...c,
    target: current(
      c.operation === 'plan_create'
        ? 'creation'
        : c.target.revisionId
          ? 'revision'
          : 'plan',
      c.operation === 'plan_create'
        ? c.target.contractId
        : (c.target.revisionId ?? c.target.planId),
      actor,
    ).target,
  });
  const memberCreated = forActor(make('plan_create'), member),
    memberProof = json(rpc(memberCreated), member),
    memberPending = forActor(make('plan_approve'), member);
  run(grants(['execution.manage', 'execution.approve'], false));
  const readContext = context(member);
  assert.equal(readContext.complete, true);
  assert.equal(readContext.can_submit, false);
  assert.deepEqual(readContext.managers, []);
  assert.ok(readContext.sources.some((s) => s.savedSnapshot));
  for (const s of [...readContext.creations, ...readContext.sources])
    assert.deepEqual(s.actions, []);
  const memberState = snapshot();
  assert.deepEqual(json(rpc(memberCreated, true), member), memberProof);
  assert.deepEqual(json(rpc(memberCreated), member), memberProof);
  assert.deepEqual(snapshot(), memberState);
  rejects(rpc(memberPending), '40001', member);
  run(grants(['execution.manage', 'execution.approve'], true));
  rejects(rpc(memberPending), '40001', member);
  assert.equal(json(rpc(first, true), member), null);
  run(grants(['execution.view'], false));
  rejects(rpc(memberCreated, true), '42501', member);
  run(grants(['execution.view'], true));
  passed(
    'current read scope preserves original proof after write revocation while read loss and foreign actors cannot recover it',
  );
  const newProject = (label) =>
    run(
      auth(`reset role;insert into public.projects(organization_id,customer_id,name,code,industry_id,project_type,assigned_user_id)
    select organization_id,customer_id,${literal(label)},${literal(randomUUID())},industry_id,project_type,${literal(owner)} from public.projects where id=${literal(project)} returning id`),
    );
  const raceProject = newProject('Retained plan race project');
  const raceMake = (action) => make(action, raceProject);
  const outcome = (r, code) => {
    if (code) {
      assert.notEqual(r.code, 0);
      assert.match(r.error, new RegExp(code + ':'));
    } else assert.equal(r.code, 0, r.error);
    assert.doesNotMatch(r.error, /40P01:/);
  };
  const resultOf = (r) =>
    JSON.parse(r.output.split(/\r?\n/).find((line) => line.startsWith('{')));
  for (const action of actions) {
    const c = raceMake(action),
      before = snapshot(),
      holder = session(rpc(c), action + ' same original first', owner, true);
    await holder.ready();
    assert.equal(json(rpc(c, true)), null);
    assert.deepEqual(snapshot(), before);
    const follower = session(rpc(c), action + ' same original second');
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two);
    assert.deepEqual(resultOf(one), resultOf(two));
    assert.equal(snapshot().events, before.events + 1);
    assert.deepEqual(json(rpc(c, true)), resultOf(one));
    assert.equal(
      snapshot().receipts.filter((r) => r.submission_id === c.key).length,
      1,
    );
    competingCases++;
  }
  passed(
    'same original concurrent deliveries share one canonical effect and receipt-only recovery stays nonblocking',
  );
  for (const action of actions) {
    const c = raceMake(action),
      changed = ['plan_create', 'plan_revise'].includes(action)
        ? { ...c, values: { ...c.values, notes: c.values.notes + ' changed' } }
        : action === 'plan_status'
          ? {
              ...c,
              values: { ...c.values, reason: c.values.reason + ' changed' },
            }
          : action === 'plan_approve'
            ? { ...c, operation: 'plan_refresh' }
            : {
                ...c,
                target: {
                  ...c.target,
                  context: randomUUID() + ':' + 'a'.repeat(32),
                },
              };
    const holder = session(rpc(c), action + ' UUID original', owner, true);
    await holder.ready();
    const follower = session(rpc(changed), action + ' UUID replacement');
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, '40001');
    assert.deepEqual(json(rpc(c, true)), resultOf(one));
    competingCases++;
  }
  passed(
    'concurrent UUID reuse cannot substitute raw notes reasons actions or exact original sources',
  );
  for (const action of actions) {
    const c = raceMake(action),
      other = { ...c, key: randomUUID() },
      before = snapshot();
    const holder = session(
      rpc(c),
      action + ' distinct original first',
      owner,
      true,
    );
    await holder.ready();
    const follower = session(rpc(other), action + ' distinct original second');
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, '40001');
    assert.equal(json(rpc(other, true)), null);
    assert.equal(snapshot().events, before.events + 1);
    competingCases++;
  }
  const independentOne = raceMake('plan_create'),
    independentTwo = raceMake('plan_create');
  independentOne.target = current(
    'creation',
    independentOne.target.contractId,
    owner,
    raceProject,
  ).target;
  const separateHolder = session(
    rpc(independentOne),
    'independent contract first',
    owner,
    true,
  );
  await separateHolder.ready();
  const separateWaiter = session(
    rpc(independentTwo),
    'independent contract second',
  );
  await waiting(separateWaiter, separateHolder);
  separateHolder.finish('commit');
  const separate = await Promise.all([
    separateHolder.done,
    separateWaiter.done,
  ]);
  separate.forEach((r) => outcome(r));
  assert.notEqual(
    resultOf(separate[0]).result.planId,
    resultOf(separate[1]).result.planId,
  );
  competingCases++;
  passed(
    'different identities serialize unchanged independent contracts and reject stale competing plan sources',
  );
  for (const action of actions) {
    const c = raceMake(action),
      before = snapshot(),
      holder = session(rpc(c), action + ' rollback original', owner, true);
    await holder.ready();
    const follower = session(rpc(c), action + ' retry after rollback');
    await waiting(follower, holder);
    holder.finish('rollback');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two);
    assert.deepEqual(json(rpc(c, true)), resultOf(two));
    assert.equal(snapshot().events, before.events + 1);
    assert.equal(
      snapshot().receipts.filter((r) => r.submission_id === c.key).length,
      1,
    );
    competingCases++;
  }
  passed(
    'rolled back first deliveries leave no phantom receipt duplicate plan revision or extra number',
  );
  for (const action of actions) {
    for (const ending of ['commit', 'rollback']) {
      const c = raceMake(action),
        before = snapshot(),
        holder = session(
          legacy(c),
          action + ' legacy first ' + ending,
          owner,
          true,
        );
      await holder.ready();
      const follower = session(
        rpc(c),
        action + ' retained after legacy ' + ending,
      );
      await waiting(follower, holder);
      holder.finish(ending);
      const [one, two] = await Promise.all([holder.done, follower.done]);
      outcome(one);
      outcome(two, ending === 'commit' ? '40001' : undefined);
      if (ending === 'commit') assert.equal(json(rpc(c, true)), null);
      else assert.deepEqual(json(rpc(c, true)), resultOf(two));
      assert.equal(snapshot().events, before.events + 1);
      competingCases++;
    }
    const c = raceMake(action),
      before = snapshot(),
      holder = session(rpc(c), action + ' retained first', owner, true);
    await holder.ready();
    const follower = session(legacy(c), action + ' legacy second');
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(
      two,
      ['plan_create', 'plan_revise'].includes(action) ? undefined : '40001',
    );
    assert.equal(snapshot().events, before.events + 1);
    assert.deepEqual(json(rpc(c, true)), resultOf(one));
    competingCases++;
  }
  passed(
    'legacy and retained plan writers share organization-first serialization without inventing proof for reused IDs',
  );
  for (const [label, change, code] of [
    ['write grant', grants(['execution.approve'], false), '40001'],
    [
      'membership',
      `update public.organization_memberships set status='suspended' where organization_id=${literal(org)} and user_id=${literal(member)}`,
      '42501',
    ],
    [
      'project membership',
      `select public.operations_save(${literal(org)},'project_execution_members',jsonb_build_object('id',(select id from public.project_execution_members where project_id=${literal(project)} and user_id=${literal(member)}),'version',(select version from public.project_execution_members where project_id=${literal(project)} and user_id=${literal(member)}),'active',false))`,
      '42501',
    ],
  ]) {
    const c = forActor(make('plan_approve'), member),
      holder = session(
        'reset role;' + change,
        label + ' revocation',
        owner,
        true,
      );
    await holder.ready();
    const follower = session(rpc(c), label + ' retained approval', member);
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, code);
    assert.equal(
      snapshot().receipts.filter((r) => r.submission_id === c.key).length,
      0,
    );
    competingCases++;
    run(grants(['execution.approve'], true));
    run(
      `update public.organization_memberships set status='active' where organization_id=${literal(org)} and user_id=${literal(member)};update public.project_execution_members set active=true where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(member)}`,
    );
  }
  passed(
    'current write membership and project grants are rechecked after actual competing revocations',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = raceMake('plan_create'),
      holder = session(
        `reset role;update public.profiles set full_name='In-flight manager label' where id=${literal(owner)}`,
        'manager label ' + ending,
        owner,
        true,
      );
    await holder.ready();
    const follower = session(rpc(c), 'creation after manager label ' + ending);
    await waiting(follower, holder);
    assert.deepEqual(json(rpc(first, true)), firstProof);
    holder.finish(ending);
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, ending === 'commit' ? '40001' : undefined);
    competingCases++;
    run(
      `update public.profiles set full_name=${literal(actorName)} where id=${literal(owner)}`,
    );
  }
  passed(
    'manager profile changes serialize creation review while exact stored receipt lookup remains nonblocking',
  );
  for (const kind of [
    'task',
    'milestone',
    'package',
    'dependency_add',
    'dependency_remove',
  ]) {
    for (const ending of ['commit', 'rollback']) {
      let c = raceMake('plan_approve'),
        detail = current('revision', c.target.revisionId, owner, raceProject),
        taskId = detail.review.tasks[0].id,
        statement;
      if (kind.startsWith('dependency')) {
        const predecessor = addTask(c.target.planId, true, raceProject);
        if (kind === 'dependency_remove')
          run(
            auth(
              `select public.operations_task(${literal(org)},'dependency_add',jsonb_build_object('id',${literal(taskId)},'version',(select version from public.project_tasks where id=${literal(taskId)}),'predecessor_id',${literal(predecessor)}))`,
            ),
          );
        c = {
          ...c,
          target: current('revision', c.target.revisionId, owner, raceProject)
            .target,
        };
        statement = `select public.operations_task(${literal(org)},${literal(kind)},jsonb_build_object('id',${literal(taskId)},'version',(select version from public.project_tasks where id=${literal(taskId)}),'predecessor_id',${literal(predecessor)}))`;
      } else {
        const entity =
          kind === 'task'
            ? 'project_tasks'
            : kind === 'milestone'
              ? 'project_milestones'
              : 'work_packages';
        statement = `select public.operations_save(${literal(org)},${literal(entity)},${value({ project_id: raceProject, plan_id: c.target.planId, [kind === 'task' ? 'title' : 'name']: 'Competing complete ' + kind })})`;
      }
      const holder = session(
        statement,
        kind + ' source ' + ending,
        owner,
        true,
      );
      await holder.ready();
      const follower = session(rpc(c), 'approval after ' + kind + ' ' + ending);
      await waiting(follower, holder);
      holder.finish(ending);
      const [one, two] = await Promise.all([holder.done, follower.done]);
      outcome(one);
      outcome(two, ending === 'commit' ? '40001' : undefined);
      competingCases++;
    }
  }
  passed(
    'task milestone package and dependency changes serialize complete approval review in commit and rollback races',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = raceMake('plan_refresh'),
      basis = current(
        'revision',
        c.target.revisionId,
        owner,
        raceProject,
      ).estimate;
    const next = run(
      auth(
        `select public.execution_estimate_command(${literal(org)},'revise',${value({ id: basis.id, version: basis.version })})`,
      ),
    );
    run(
      auth(
        `select public.execution_estimate_command(${literal(org)},'submit',jsonb_build_object('id',${literal(next)},'version',(select version from public.execution_estimate_revisions where id=${literal(next)})))`,
      ),
    );
    c.target = current(
      'revision',
      c.target.revisionId,
      owner,
      raceProject,
    ).target;
    const statement = `select public.execution_estimate_command(${literal(org)},'approve',jsonb_build_object('id',${literal(next)},'version',(select version from public.execution_estimate_revisions where id=${literal(next)})))`;
    const holder = session(
      statement,
      'estimate approval ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const follower = session(rpc(c), 'refresh after estimate ' + ending);
    await waiting(follower, holder);
    holder.finish(ending);
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, ending === 'commit' ? '40001' : undefined);
    competingCases++;
    if (ending === 'commit') {
      const renewed = {
          ...c,
          key: randomUUID(),
          target: current('revision', c.target.revisionId, owner, raceProject)
            .target,
        },
        proof = send(renewed);
      assert.equal(proof.result.estimateRevisionId, next);
      assert.equal(proof.result.planVersion, c.target.planVersion);
    }
  }
  passed(
    'a newly approved estimate invalidates captured basis while a reviewed refresh records the exact new estimate without changing plan version',
  );
  const closed = raceMake('plan_approve');
  run(
    auth(
      `select public.operations_plan(${literal(org)},'status',${value({ id: closed.target.planId, version: closed.target.planVersion, status: 'cancelled', reason: 'Explicit physical cancellation' })})`,
    ),
  );
  closed.target = current(
    'revision',
    closed.target.revisionId,
    owner,
    raceProject,
  ).target;
  const closedProof = send(closed);
  assert.equal(closedProof.result.planStatus, 'cancelled');
  assert.equal(closedProof.result.planVersion, closed.target.planVersion);
  passed(
    'retained approval preserves the established canonical rule without inventing an extra closed-plan restriction',
  );
  const scalarOf = (r) =>
    r.output.split(/\r?\n/).find((line) => /^[0-9a-f-]{36}$/.test(line));
  for (const kind of ['task', 'inspection', 'snag'])
    for (const ending of ['commit', 'rollback']) {
      const c = {
        operation: 'plan_status',
        target: current('plan', primaryPlan).target,
        values: {
          status: 'ready_for_handover',
          reason: 'Current physical readiness reviewed',
        },
        key: randomUUID(),
      };
      assert.ok(
        current('plan', primaryPlan).allowedStatuses.includes(
          'ready_for_handover',
        ),
      );
      const statement =
        kind === 'task'
          ? `select public.operations_save(${literal(org)},'project_tasks',${value({ project_id: project, plan_id: primaryPlan, title: 'Concurrent readiness task' })})`
          : kind === 'inspection'
            ? `select public.operations_inspection(${literal(org)},'create',${value({ project_id: project, template_id: finalTemplate, inspector_id: owner })})`
            : `select public.operations_snag(${literal(org)},'create',${value({ project_id: project, title: 'Concurrent critical snag', priority: 'critical' })})`;
      const holder = session(
        statement,
        kind + ' readiness ' + ending,
        owner,
        true,
      );
      await holder.ready();
      const follower = session(
        rpc(c),
        'physical status after ' + kind + ' ' + ending,
      );
      await waiting(follower, holder);
      holder.finish(ending);
      const [one, two] = await Promise.all([holder.done, follower.done]);
      outcome(one);
      outcome(two, ending === 'commit' ? '40001' : undefined);
      competingCases++;
      if (ending === 'commit') {
        assert.equal(context().readiness.ready, false);
        assert.equal(json(rpc(c, true)), null);
        assert.deepEqual(json(rpc(first, true)), firstProof);
        const id = scalarOf(one);
        if (kind === 'task')
          run(
            auth(
              `select public.operations_task(${literal(org)},'task',${value({ id, version: 1, status: 'done' })})`,
            ),
          );
        else if (kind === 'inspection')
          run(
            auth(
              `select public.operations_inspection(${literal(org)},'approve',${value({ id, version: 1, status: 'passed', results: [{ key: 'finish', result: 'pass', note: 'Verified current physical review' }] })})`,
            ),
          );
        else
          for (const [version, status, evidence] of [
            [1, 'in_progress', {}],
            [
              2,
              'ready_for_review',
              { resolution: 'Repaired concurrent critical issue' },
            ],
            [3, 'verified', { verification: 'Verified repaired issue' }],
            [4, 'closed', { verification: 'Accepted physical correction' }],
          ])
            run(
              auth(
                `select public.operations_snag(${literal(org)},'transition',${value({ id, version, status, ...evidence })})`,
              ),
            );
        assert.equal(context().readiness.ready, true);
      } else
        run(
          auth(
            `select public.operations_plan(${literal(org)},'status',${value({ id: primaryPlan, version: resultOf(two).result.planVersion, status: 'punch_list', reason: 'Continue physical readiness review' })})`,
          ),
        );
    }
  passed(
    'task inspection and critical snag races recheck complete physical readiness before plan status changes',
  );
  const gateProject = newProject('Retained plan agreement gate project'),
    gateContract = newContract(gateProject),
    gateCreation = create(gateContract, gateProject),
    gatePlan = gateCreation.receipt.result.planId;
  addTask(gatePlan, true, gateProject);
  send({
    operation: 'plan_approve',
    projectId: gateProject,
    target: current(
      'revision',
      gateCreation.receipt.result.revisionId,
      owner,
      gateProject,
    ).target,
    values: {},
    key: randomUUID(),
  });
  run(
    auth(
      `select public.project_site_command(${literal(org)},${literal(gateProject)},'initialize','{}'::jsonb)`,
    ),
  );
  const ownerException = () =>
    run(
      auth(
        `select public.project_agreement_command(${literal(org)},${literal(gateProject)},${literal(gateContract)},'owner_exception',${value({ reason: 'Explicit disposable fixture authorization before physical execution review', reference: 'Retained planning local fixture' })})`,
      ),
    );
  ownerException();
  run(
    auth(
      `select public.contract_transition(${literal(org)},${literal(gateContract)},1,'active')`,
    ),
  );
  const scheduleValues = {
    label: 'Physical plan fixture schedule',
    items: [
      {
        label: 'Final physical stage',
        calculation_type: 'remaining',
        value: '0',
      },
    ],
  };
  let schedule = run(
    `select id from public.payment_schedules where organization_id=${literal(org)} and contract_id=${literal(gateContract)} and status='active'`,
  );
  if (!schedule) {
    schedule = run(
      auth(
        `select public.payment_schedule_save(${literal(org)},${literal(gateContract)},${value(scheduleValues)})`,
      ),
    );
    run(
      auth(
        `select public.payment_schedule_activate(${literal(org)},${literal(schedule)},1)`,
      ),
    );
  }
  const gateSource = () => current('plan', gatePlan, owner, gateProject);
  const enter = () => ({
    operation: 'plan_status',
    projectId: gateProject,
    target: gateSource().target,
    values: { status: 'in_progress', reason: 'Explicit physical start review' },
    key: randomUUID(),
  });
  const noAdvance = enter();
  assert.equal(gateSource().agreementAuthorized, false);
  rejects(rpc(noAdvance), '22023');
  run(
    auth(
      `select public.project_advance_waive(${literal(org)},${literal(gateProject)},'Owner authorizes physical work under the existing explicit advance waiver policy')`,
    ),
  );
  assert.equal(gateSource().agreementAuthorized, true);
  rejects(rpc(noAdvance), '40001');
  const started = enter(),
    moneyBefore = snapshot().financial,
    startedProof = send(started);
  assert.equal(startedProof.result.planStatus, 'in_progress');
  assert.deepEqual(snapshot().financial, moneyBefore);
  assert.equal(
    run(
      `select actual_start::text=current_date::text from public.execution_plans where id=${literal(gatePlan)}`,
    ),
    't',
  );
  const prepareStart = () => {
    const s = gateSource();
    if (s.plan.status === 'in_progress')
      run(
        auth(
          `select public.operations_plan(${literal(org)},'status',${value({ id: gatePlan, version: s.plan.version, status: 'on_hold', reason: 'Hold pending current physical review' })})`,
        ),
      );
    return enter();
  };
  const advanceAba = prepareStart();
  run(`begin;do $$declare r private.project_advance_requirements;begin select * into r from private.project_advance_requirements where contract_id=${literal(gateContract)};
    update private.project_advance_requirements set waived_by=null,waived_at=null,waiver_reason=null where contract_id=r.contract_id;
    update private.project_advance_requirements set waived_by=r.waived_by,waived_at=r.waived_at,waiver_reason=r.waiver_reason where contract_id=r.contract_id;end$$;commit;`);
  assert.equal(gateSource().agreementAuthorized, true);
  rejects(rpc(advanceAba));
  for (const ending of ['commit', 'rollback']) {
    const c = prepareStart(),
      latest = run(
        `select id from private.project_agreement_events where contract_id=${literal(gateContract)} order by sequence desc limit 1`,
      );
    const holder = session(
      `select public.project_agreement_command(${literal(org)},${literal(gateProject)},${literal(gateContract)},'revoke',${value({ previous_event_id: latest, reason: 'Current agreement evidence withdrawn for review' })})`,
      'agreement revocation ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      rpc(c),
      'start after agreement revocation ' + ending,
    );
    await waiting(follower, holder);
    holder.finish(ending);
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, ending === 'commit' ? '40001' : undefined);
    competingCases++;
    if (ending === 'commit') ownerException();
  }
  for (const ending of ['commit', 'rollback']) {
    prepareStart();
    schedule = run(
      `select id from public.payment_schedules where organization_id=${literal(org)} and contract_id=${literal(gateContract)} and status='active'`,
    );
    const next = run(
        auth(
          `select public.payment_schedule_save(${literal(org)},${literal(gateContract)},${value({ ...scheduleValues, supersedes_id: schedule })})`,
        ),
      ),
      c = enter();
    const holder = session(
      `select public.payment_schedule_activate(${literal(org)},${literal(next)},1)`,
      'schedule replacement ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      rpc(c),
      'start after schedule replacement ' + ending,
    );
    await waiting(follower, holder);
    holder.finish(ending);
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, ending === 'commit' ? '40001' : undefined);
    competingCases++;
  }
  assert.deepEqual(json(rpc(started, true)), startedProof);
  passed(
    'current agreement advance waiver and schedule authority bind physical start without creating financial acceptance or payment proof',
  );
  prepareStart();
  run(
    `update private.project_advance_requirements set waived_by=null,waived_at=null,waiver_reason=null where contract_id=${literal(gateContract)}`,
  );
  const recordAdvance = () =>
    run(
      auth(
        `select public.payment_record(${literal(org)},${literal(gateContract)},jsonb_build_object('idempotency_key',gen_random_uuid(),'payment_date',current_date,'amount','100','method_id',(select id from public.payment_methods where organization_id=${literal(org)} and kind='bank_transfer' limit 1)))`,
      ),
    );
  let advance = recordAdvance();
  for (const ending of ['commit', 'rollback']) {
    const c = prepareStart();
    assert.equal(gateSource().agreementAuthorized, true);
    const holder = session(
      `select public.payment_void(${literal(org)},${literal(advance)},'Local fixture advance withdrawn')`,
      'recorded advance void ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      rpc(c),
      'physical start after advance void ' + ending,
    );
    await waiting(follower, holder);
    holder.finish(ending);
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, ending === 'commit' ? '40001' : undefined);
    competingCases++;
    if (ending === 'commit') {
      assert.equal(gateSource().agreementAuthorized, false);
      advance = recordAdvance();
    }
  }
  passed(
    'recorded advance void races invalidate physical start authority while unchanged rolled back payment evidence remains eligible',
  );
  const completionWithoutHandover = {
    operation: 'plan_status',
    target: current('plan', primaryPlan).target,
    values: { status: 'completed', reason: 'Review physical completion' },
    key: randomUUID(),
  };
  assert.equal(current('plan', primaryPlan).hasApprovedHandover, false);
  rejects(rpc(completionWithoutHandover), '22023');
  const handoverTemplate = run(
    auth(
      `select public.operations_save(${literal(org)},'handover_templates',${value({ name: 'Execution plan completion evidence', checklist: [{ key: 'physical', label: 'Physical finish reviewed', required: true }] })})`,
    ),
  );
  const handover = run(
    auth(
      `select public.operations_handover(${literal(org)},'create',${value({ plan_id: primaryPlan, template_id: handoverTemplate })})`,
    ),
  );
  run(
    auth(
      `select public.operations_handover(${literal(org)},'approve',${value({ id: handover, version: 1, results: [{ key: 'physical', result: 'pass', note: 'Actual fixture inspection complete' }], commercial_review: 'Existing commercial position reviewed', materials_review: 'Physical materials reviewed' })})`,
    ),
  );
  const completion = {
      ...completionWithoutHandover,
      key: randomUUID(),
      target: current('plan', primaryPlan).target,
    },
    completionBefore = snapshot(),
    completionProof = send(completion),
    completionAfter = snapshot();
  assert.equal(completionProof.result.planStatus, 'completed');
  assert.equal(
    completionProof.result.planVersion,
    completion.target.planVersion + 1,
  );
  assert.deepEqual(completionBefore.financial, completionAfter.financial);
  assert.equal(
    run(
      `select actual_end::text=current_date::text from public.execution_plans where id=${literal(primaryPlan)}`,
    ),
    't',
  );
  assert.deepEqual(completionAfter.revisions, completionBefore.revisions);
  passed(
    'physical completion requires the canonical approved handover and records only the exact plan version status and date',
  );
  for (const kind of [
    'project',
    'contract',
    'plan',
    'revision',
    'task',
    'project_epoch',
    'contract_epoch',
  ]) {
    const c = raceMake('plan_approve');
    let table,
      idKey = 'id',
      id;
    if (kind === 'project') {
      table = 'public.projects';
      id = raceProject;
    } else if (kind === 'contract') {
      table = 'public.contracts';
      id = c.target.contractId;
    } else if (kind === 'plan') {
      table = 'public.execution_plans';
      id = c.target.planId;
    } else if (kind === 'revision') {
      table = 'public.execution_plan_revisions';
      id = c.target.revisionId;
    } else if (kind === 'task') {
      table = 'public.project_tasks';
      id = current('revision', c.target.revisionId, owner, raceProject).review
        .tasks[0].id;
    } else if (kind === 'project_epoch') {
      table = 'private.operation_plan_project_sources';
      idKey = 'project_id';
      id = raceProject;
    } else {
      table = 'private.operation_plan_contract_sources';
      idKey = 'contract_id';
      id = c.target.contractId;
    }
    const before = snapshot(),
      holder = session(
        `reset role;select ${idKey} from ${table} where ${idKey}=${literal(id)} for update`,
        kind + ' inverse maintenance',
        owner,
        true,
      );
    await holder.ready();
    const follower = session(rpc(c), kind + ' guarded approval');
    outcome(await follower.done, '40001');
    holder.finish('rollback');
    outcome(await holder.done);
    assert.deepEqual(snapshot(), before);
    send(c);
    competingCases++;
  }
  passed(
    'inverse project contract plan revision task and source epoch locks fail safely without deadlock or partial effects',
  );
  for (const firstWriter of ['retained', 'legacy']) {
    const c = raceMake('plan_create'),
      direct = `reset role;insert into public.execution_plans(organization_id,project_id,contract_id,plan_number,status) values(${literal(org)},${literal(raceProject)},${literal(c.target.contractId)},${literal('DIRECT-' + randomUUID())},'planning') returning id`;
    const holder = session(
      firstWriter === 'retained' ? rpc(c) : direct,
      firstWriter + ' insertion first',
      owner,
      true,
    );
    await holder.ready();
    const follower = session(
      firstWriter === 'retained' ? direct : rpc(c),
      firstWriter + ' insertion second',
    );
    await waiting(follower, holder);
    holder.finish('commit');
    const [one, two] = await Promise.all([holder.done, follower.done]);
    outcome(one);
    outcome(two, firstWriter === 'retained' ? '23505' : '40001');
    competingCases++;
    if (firstWriter === 'retained')
      assert.deepEqual(json(rpc(c, true)), resultOf(one));
    else assert.equal(json(rpc(c, true)), null);
  }
  passed(
    'old direct insertions acquire organization authority before unique keys so competing creations cannot invert locks or borrow their rows',
  );
  rejects(`select * from private.operation_plan_receipts`, '42501');
  rejects(
    `reset role;update private.operation_plan_receipts set receipt=receipt where submission_id=${literal(first.key)}`,
  );
  rejects(
    `reset role;delete from private.operation_plan_receipts where submission_id=${literal(first.key)}`,
  );
  rejects(
    `reset role;set local role anon;select public.operation_plan_context(${literal(org)},${literal(project)})`,
    '42501',
  );
  rejects(rpc(first, true, randomUUID()), '42501');
  rejects(
    rpc(first, true, project, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    '42501',
  );
  const pending = raceMake('plan_refresh'),
    pendingBefore = snapshot();
  rejects(`reset role;insert into private.operation_plan_receipts(organization_id,actor_id,submission_id,project_id,original)
   values(${literal(org)},${literal(owner)},${literal(pending.key)},${literal(pending.projectId)},private.operation_plan_original(${literal(pending.projectId)},${literal(pending.operation)},${value(pending.target)},${value(pending.values)},${literal(pending.key)}));set local role authenticated;${rpc(pending, true)}`);
  assert.deepEqual(snapshot(), pendingBefore);
  passed(
    'foreign scopes anonymous access private proof edits and incomplete reservations cannot forge an original acknowledgment',
  );
  const crowdedPlan = create(),
    capacityBefore = snapshot();
  const inspectCapacity = (rows, noteSize) => {
    const lines = run(`begin;set local request.jwt.claim.sub=${literal(owner)};
     insert into public.project_tasks(organization_id,project_id,plan_id,title,notes) select ${literal(org)},${literal(project)},${literal(crowdedPlan.receipt.result.planId)},'Bounded review task '||n,repeat('x',${noteSize}) from generate_series(1,${rows})n;
     select jsonb_build_object('count',(select count(*) from public.project_tasks where plan_id=${literal(crowdedPlan.receipt.result.planId)}),'snapshotBytes',octet_length(private.ops_plan_snapshot(${literal(crowdedPlan.receipt.result.planId)})::text),'context',public.operation_plan_context(${literal(org)},${literal(project)}),'receipt',${rpc(first, true).replace(/^select /, '')});rollback;`).split(
      /\r?\n/,
    );
    return JSON.parse(lines.find((line) => line.startsWith('{')));
  };
  const oversized = inspectCapacity(120, 3000);
  assert.ok(oversized.snapshotBytes < 1048576);
  assert.equal(oversized.count, 120);
  assert.equal(oversized.context.complete, false);
  assert.match(oversized.context.reason, /one MiB/);
  assert.deepEqual(oversized.receipt, firstProof);
  const tooMany = inspectCapacity(501, 0);
  assert.equal(tooMany.context.complete, false);
  assert.match(tooMany.context.reason, /capacity/);
  for (const result of [oversized, tooMany]) {
    assert.equal(result.context.can_submit, false);
    assert.deepEqual(result.context.creations, []);
    assert.deepEqual(result.context.sources, []);
    assert.deepEqual(result.context.managers, []);
    assert.equal(result.context.readiness, null);
    interoperable(result.context);
  }
  assert.deepEqual(snapshot(), capacityBefore);
  const corrupt = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};alter table public.execution_plan_revisions disable trigger operations_history;
    update public.execution_plan_revisions set snapshot=snapshot-'tasks' where id=${literal(approvalProof.result.id)};
    select public.operation_plan_context(${literal(org)},${literal(project)});rollback;`)
      .split(/\r?\n/)
      .find((line) => line.startsWith('{')),
  );
  assert.equal(corrupt.complete, false);
  assert.deepEqual(corrupt.sources, []);
  assert.deepEqual(snapshot(), capacityBefore);
  passed(
    'aggregate one-MiB review overflow oversized physical inventories and malformed approved history close all editable sources without truncation or receipt loss',
  );
  const removed = create(),
    removedPlan = removed.receipt.result.planId;
  rejects(
    `reset role;delete from public.execution_plan_revisions where plan_id=${literal(removedPlan)}`,
    '23514',
  );
  run(
    `begin;alter table public.execution_plan_revisions disable trigger operations_history;delete from public.execution_plan_revisions where plan_id=${literal(removedPlan)};alter table public.execution_plan_revisions enable trigger operations_history;delete from public.execution_plans where id=${literal(removedPlan)};commit;`,
  );
  const removedState = snapshot();
  assert.deepEqual(json(rpc(removed, true)), removed.receipt);
  assert.deepEqual(send(removed), removed.receipt);
  assert.deepEqual(snapshot(), removedState);
  passed(
    'original receipt recovery survives privileged physical record removal without recreating a plan or revision',
  );
  interoperable(context());
  interoperable(context(owner, raceProject), undefined, undefined, raceProject);
  assert.ok(competingCases >= 65, competingCases);
  assert.ok(lockWaits >= 55, lockWaits);
  passed(
    competingCases +
      ' real competing PostgreSQL sessions cases including ' +
      lockWaits +
      ' observed lock waits completed without deadlocks',
  );
} finally {
  rmSync(schemaDirectory, { recursive: true, force: true });
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^operation_plans_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
