import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file } from './postgres.mjs';

// This suite needs committed setup for real competing PostgreSQL sessions.
// It always creates and removes only its own fresh local database; none of the
// canonical project or supplier fixture is committed into the caller's database.
const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
const verifyCanonical = process.argv.includes('--canonical');
const database = 'operation_handovers_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'handover_' + randomUUID();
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
      'the complete canonical database regression suite accepts the additive handover migration',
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
    passed('applied handover RPC types match the generated catalog');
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
  const context = (actor = owner) =>
    json(
      `select public.operation_handover_context(${literal(org)},${literal(project)})`,
      actor,
    );
  const source = (plan, actor = owner) => {
    const current = context(actor);
    assert.equal(current.complete, true);
    const found = [...current.creations, ...current.sources].find(
      (s) => s.target.planId === plan,
    );
    assert.ok(found, 'complete original plan/record source');
    return found;
  };
  const template = run(
    auth(
      `select public.operations_save(${literal(org)},'handover_templates',${value(
        {
          name: 'Retained handover checklist',
          checklist: [
            { key: 'keys', label: 'Original keys delivered', required: true },
            {
              key: 'care',
              label: 'Care instructions explained',
              required: false,
            },
          ],
        },
      )})`,
    ),
  );
  const otherTemplate = run(
    auth(
      `select public.operations_save(${literal(org)},'handover_templates',${value({ name: 'Other handover checklist', checklist: [{ key: 'other', label: 'Other frozen checklist', required: true }] })})`,
    ),
  );
  [project, primaryPlan, template, otherTemplate, finalTemplate].forEach((id) =>
    assert.match(id, /^[0-9a-f-]{36}$/),
  );
  // Additional plans use distinct accepted commercial records. Only fixture
  // setup inserts physical plan rows; every tested handover uses its canonical writer.
  run(`create function public.test_handover_plan(p_project uuid) returns uuid language plpgsql security definer set search_path='' as $$
  declare org uuid=${literal(org)};customer uuid;root uuid=gen_random_uuid();revision uuid=gen_random_uuid();contract uuid;plan uuid;share jsonb;snapshot jsonb;
  begin
   select customer_id into customer from public.projects where organization_id=org and id=p_project;
   snapshot=jsonb_build_object('snapshot_version',1,'name','Additional handover scope','line_type','manual','quantity','1','unit',jsonb_build_object('key','each','label','Each'),'display_rate','1000','effective_amount','1000','final_amount','1000','discount_amount','0','minimum_amount',null,'customer_specifications','[]'::jsonb);
   insert into public.quotations(id,organization_id,customer_id,project_id,quotation_number) values(root,org,customer,p_project,'HANDOVER-'||root::text);
   insert into public.quotation_revisions(id,organization_id,quotation_id,project_id,revision_number,currency,valid_until,document_snapshot)
    select revision,org,root,p_project,1,'INR',current_date+30,jsonb_build_object('branding',branding,'customer',jsonb_build_object('name','Execution Customer','billing_address','{}'::jsonb),'project',jsonb_build_object('name','Execution Project','site_address','{}'::jsonb),'display',jsonb_build_object('quantity',true,'unit_rate',true,'specifications',true)) from public.organization_quotation_settings where organization_id=org;
   insert into public.quotation_items(organization_id,revision_id,project_id,snapshot) values(org,revision,p_project,snapshot);
   update public.quotation_revisions set status='issued',issued_at=now(),totals=private.quotation_totals(id,discount) where id=revision;
   update public.quotations set status='issued',current_revision_id=revision where id=root;
   share=public.quotation_share_manage(org,'create',jsonb_build_object('revision_id',revision));
   perform public.public_quotation(share->>'token','respond','{"action":"approved","name":"Execution Customer","acknowledged":true}');
   contract=public.contract_create(org,revision);
   insert into public.execution_plans(organization_id,project_id,contract_id,plan_number,status) values(org,p_project,contract,'PLAN-HANDOVER-'||root::text,'punch_list') returning id into plan;
   return plan;
  end$$`);
  const newPlan = () =>
    run(auth(`select public.test_handover_plan(${literal(project)})`));
  const rpc = (
    operation,
    target,
    values,
    submission,
    lookup = false,
    scope = project,
    organization = org,
  ) =>
    `select public.operation_handover_${lookup ? 'receipt_read' : 'commit'}(${literal(organization)},${literal(scope)},${literal(operation)},${value(target)},${value(values)},${literal(submission)})`;
  const mutation = (c, readOnly = false) =>
    rpc(c.operation, c.target, c.values, c.key, readOnly);
  const send = (operation, plan, values, actor = owner) => {
    const target = source(plan, actor).target,
      key = randomUUID();
    return {
      operation,
      target,
      key,
      values,
      receipt: json(rpc(operation, target, values, key), actor),
    };
  };
  const create = (plan = newPlan(), actor = owner) =>
    send(
      'handover_create',
      plan,
      { plan_id: plan, template_id: template },
      actor,
    );
  const fields = (current, approve = false) => ({
    ...current.values,
    results: current.checklist.map((item) => ({
      key: item.key,
      result: approve ? 'pass' : item.result,
      note: '  Exact checklist note  ',
    })),
    customer_notes: '  Exact customer notes  ',
    internal_notes: '  PRIVATE STAFF NOTE  ',
    acknowledgement: '  Staff-entered acknowledgement evidence  ',
    commercial_review: '  Commercial position reviewed  ',
    materials_review: '  Physical material reconciliation reviewed  ',
  });
  const make = (operation, actor = owner) => {
    const plan = newPlan();
    if (operation !== 'handover_create') create(plan, actor);
    const current = source(plan, actor);
    return {
      operation,
      target: current.target,
      key: randomUUID(),
      values:
        operation === 'handover_create'
          ? { plan_id: plan, template_id: template }
          : fields(current, operation === 'handover_approve'),
    };
  };
  const legacy = (operation, target, values) => {
    const input =
      operation === 'handover_create'
        ? values
        : { ...values, id: target.handoverId, version: target.version };
    for (const key of ['handover_date', 'warranty_start', 'warranty_end'])
      if (input[key] === '') delete input[key];
    return `select public.operations_handover(${literal(org)},${literal(operation.slice(9))},${value(input)})`;
  };
  const snapshot = () =>
    JSON.parse(
      run(`select jsonb_build_object(
   'handovers',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from public.handover_records r where organization_id=${literal(org)}),
   'plans',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]') from public.execution_plans r where organization_id=${literal(org)}),
   'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by submission_id),'[]') from private.operation_handover_receipts r where organization_id=${literal(org)}),
   'company',(select to_jsonb(r) from private.operation_handover_company_sources r where organization_id=${literal(org)}),
   'projects',(select coalesce(jsonb_agg(to_jsonb(r) order by project_id),'[]') from private.operation_handover_project_sources r where organization_id=${literal(org)}),
   'planSources',(select coalesce(jsonb_agg(to_jsonb(r) order by plan_id),'[]') from private.operation_handover_plan_sources r where organization_id=${literal(org)}),
   'global',(select to_jsonb(r) from private.operation_handover_global r),
   'events',(select count(*) from public.project_execution_events where organization_id=${literal(org)}),
   'automation',(select count(*) from public.automation_events where organization_id=${literal(org)}),
   'audit',(select count(*) from public.audit_logs where organization_id=${literal(org)}),
   'sequence',(select coalesce(jsonb_agg(to_jsonb(r) order by kind,year),'[]') from private.finance_sequences r where organization_id=${literal(org)}),
   'financial',jsonb_build_object('payments',(select count(*) from public.payments where organization_id=${literal(org)}),'receipts',(select count(*) from public.receipts where organization_id=${literal(org)}),
    'invoices',(select count(*) from public.invoices where organization_id=${literal(org)}),'stock',(select count(*) from public.inventory_transactions where organization_id=${literal(org)}),
    'acceptance',(select count(*) from public.quotation_customer_responses where organization_id=${literal(org)})))`),
    );
  const rejects = (sql, code = '40001', actor = owner) => {
    const r = spawnSync(bin, args(connection), {
      input: auth(sql, actor),
      encoding: 'utf8',
      timeout: 35000,
    });
    assert.notEqual(r.status, 0, 'must reject: ' + sql);
    assert.match(r.stderr, new RegExp(code + ':'), r.stderr);
    assert.doesNotMatch(r.stderr, /40P01:/, 'no deadlock');
  };
  const outcome = (r, code) => {
    if (code) {
      assert.notEqual(r.code, 0);
      assert.match(r.error, new RegExp(code + ':'));
    } else assert.equal(r.code, 0, r.error);
    assert.doesNotMatch(r.error, /40P01:/);
  };
  const resultOf = (r) =>
    JSON.parse(r.output.split(/\r?\n/).find((line) => line.startsWith('{')));
  const scalarOf = (r) =>
    r.output.split(/\r?\n/).find((line) => /^[0-9a-f-]{36}$/.test(line));
  const actions = ['handover_create', 'handover_save', 'handover_approve'];

  const first = make('handover_create'),
    beforeRead = snapshot();
  assert.equal(context().readiness.ready, true);
  assert.equal(json(mutation(first, true)), null);
  assert.equal(
    json(
      mutation({ ...first, values: { plan_id: '', template_id: '' } }, true),
    ),
    null,
  );
  assert.deepEqual(snapshot(), beforeRead);
  passed(
    'complete context and unknown original receipt reads have no business or reservation effects',
  );
  const firstReceipt = json(mutation(first));
  assert.deepEqual(firstReceipt.values, first.values);
  assert.deepEqual(firstReceipt.target, first.target);
  assert.equal(firstReceipt.result.entity, 'handover_records');
  assert.equal(firstReceipt.result.planId, first.target.planId);
  assert.equal(firstReceipt.result.planVersion, first.target.planVersion);
  assert.equal(firstReceipt.result.version, 1);
  assert.equal(firstReceipt.result.status, 'draft');
  assert.equal(firstReceipt.result.planStatus, 'punch_list');
  assert.deepEqual(snapshot().financial, beforeRead.financial);
  const afterCreate = snapshot();
  assert.deepEqual(json(mutation(first)), firstReceipt);
  assert.deepEqual(json(mutation(first, true)), firstReceipt);
  assert.deepEqual(snapshot(), afterCreate);
  rejects(mutation({ ...first, key: randomUUID() }));
  rejects(
    mutation({
      ...first,
      values: { ...first.values, template_id: otherTemplate },
    }),
  );
  assert.deepEqual(snapshot(), afterCreate);
  passed(
    'one handover per plan preserves its exact original creation receipt and unchanged physical plan',
  );

  const planA = newPlan(),
    planB = newPlan();
  const queuedA = {
    operation: 'handover_create',
    target: source(planA).target,
    key: randomUUID(),
    values: { plan_id: planA, template_id: template },
  };
  const queuedB = {
    operation: 'handover_create',
    target: source(planB).target,
    key: randomUUID(),
    values: {
      plan_id: planB.toUpperCase(),
      template_id: otherTemplate.toUpperCase(),
    },
  };
  json(mutation(queuedA));
  assert.deepEqual(source(planB).target, queuedB.target);
  const savedB = json(mutation(queuedB));
  assert.deepEqual(savedB.values, queuedB.values);
  assert.equal(savedB.result.planId, planB);
  assert.notEqual(savedB.result.id, source(planA).target.handoverId);
  passed(
    'independently queued creations for different unchanged plans remain eligible',
  );

  const saveSource = source(first.target.planId),
    saveValues = {
      ...fields(saveSource),
      customer_notes: 'a'.repeat(9000) + '😀'.repeat(700),
      results: fields(saveSource).results.reverse(),
      handover_date: '2026-12-23',
      warranty_start: '2026-12-23',
      warranty_end: '2027-12-23',
    };
  const saved = send('handover_save', first.target.planId, saveValues);
  assert.deepEqual(saved.receipt.values, saveValues);
  assert.deepEqual(
    source(first.target.planId).checklist.map((i) => i.key),
    ['keys', 'care'],
  );
  const clearText = {
    ...fields(source(first.target.planId)),
    results: fields(source(first.target.planId)).results.map((row, index) =>
      index === 0 ? { ...row, note: '😀'.repeat(3000) } : row,
    ),
    customer_notes: '',
    handover_date: '',
    warranty_start: '',
    warranty_end: '',
  };
  const keptDates = send('handover_save', first.target.planId, clearText);
  const kept = source(first.target.planId);
  assert.equal(kept.values.customer_notes, '');
  assert.equal(kept.values.handover_date, '2026-12-23');
  assert.equal(kept.values.warranty_start, '2026-12-23');
  assert.equal(kept.values.warranty_end, '2027-12-23');
  assert.deepEqual(kept.datePolicy, {
    blankDateBehavior: 'keep_existing',
    canClearDates: false,
  });
  assert.deepEqual(keptDates.receipt.values, clearText);
  assert.equal(keptDates.receipt.values.results[0].note, '😀'.repeat(3000));
  passed(
    'handover business notes and checklist text use canonical code points within independent raw and byte envelopes',
  );
  assert.equal(keptDates.receipt.result.planVersion, first.target.planVersion);
  const invalidSave = {
    operation: 'handover_save',
    target: kept.target,
    values: { ...clearText, warranty_start: '2028-01-01' },
    key: randomUUID(),
  };
  const invalidBefore = snapshot();
  rejects(mutation(invalidSave), '22023');
  assert.deepEqual(snapshot(), invalidBefore);
  passed(
    'raw results notes and blank dates preserve frozen checklist order and explicit saved-date semantics',
  );
  const approval = make('handover_approve'),
    beforeApproval = snapshot();
  const approved = json(mutation(approval));
  assert.equal(approved.result.version, approval.target.version + 1);
  assert.equal(approved.result.planVersion, approval.target.planVersion + 1);
  assert.equal(approved.result.status, 'approved');
  assert.equal(approved.result.planStatus, 'handed_over');
  const approvedSource = source(approval.target.planId);
  assert.deepEqual(approvedSource.actions, []);
  assert.deepEqual(
    approvedSource.checklist.map(({ key, label, required }) => ({
      key,
      label,
      required,
    })),
    [
      { key: 'keys', label: 'Original keys delivered', required: true },
      { key: 'care', label: 'Care instructions explained', required: false },
    ],
  );
  assert.deepEqual(approvedSource.values, approval.values);
  const approvedRow = snapshot().handovers.find(
    (h) => h.id === approved.result.id,
  );
  assert.equal(approvedRow.approved_by, owner);
  assert.ok(approvedRow.approved_at);
  assert.equal(
    approvedRow.document_snapshot.notes,
    approval.values.customer_notes,
  );
  assert.equal(
    approvedRow.document_snapshot.acknowledgement,
    approval.values.acknowledgement,
  );
  assert.equal(approvedRow.document_snapshot.internal_notes, undefined);
  assert.equal(approvedRow.document_snapshot.commercial_review, undefined);
  assert.equal(approvedRow.document_snapshot.materials_review, undefined);
  assert.ok(
    !JSON.stringify(approvedRow.document_snapshot).includes(
      'PRIVATE STAFF NOTE',
    ),
  );
  assert.deepEqual(snapshot().financial, beforeApproval.financial);
  assert.equal(snapshot().events, beforeApproval.events + 1);
  const approvedAfter = snapshot();
  assert.deepEqual(json(mutation(approval, true)), approved);
  assert.deepEqual(json(mutation(approval)), approved);
  assert.deepEqual(snapshot(), approvedAfter);
  passed(
    'approval acknowledges both canonical records and preserves private notes without inventing payment or customer acceptance',
  );

  const invalid = make('handover_save'),
    invalidState = snapshot();
  for (const values of [
    { ...invalid.values, results: [] },
    {
      ...invalid.values,
      results: [invalid.values.results[0], invalid.values.results[0]],
    },
    {
      ...invalid.values,
      results: invalid.values.results.map((r, i) =>
        i ? r : { ...r, key: 'unknown' },
      ),
    },
    {
      ...invalid.values,
      results: invalid.values.results.map((r, i) =>
        i ? r : { ...r, result: 'unfinished' },
      ),
    },
    {
      ...invalid.values,
      results: invalid.values.results.map((r, i) =>
        i ? r : { ...r, note: 'x'.repeat(3001) },
      ),
    },
    { ...invalid.values, internal_notes: 'x'.repeat(10001) },
    { ...invalid.values, handover_date: '2026-1' },
    {
      ...invalid.values,
      warranty_start: '2028-01-01',
      warranty_end: '2027-01-01',
    },
  ]) {
    assert.equal(json(mutation({ ...invalid, values }, true)), null);
    rejects(mutation({ ...invalid, values }), '(22023|23514)');
    assert.deepEqual(snapshot(), invalidState);
  }
  rejects(
    mutation({
      ...invalid,
      values: { ...invalid.values, handover_date: '2026-02-30' },
    }),
    '22008',
  );
  assert.deepEqual(snapshot(), invalidState);
  const invalidApproval = make('handover_approve'),
    beforeInvalidApproval = snapshot();
  for (const values of [
    { ...invalidApproval.values, commercial_review: '  😀😀  ' },
    { ...invalidApproval.values, materials_review: '  a  ' },
    {
      ...invalidApproval.values,
      results: invalidApproval.values.results.map((r, i) =>
        i ? r : { ...r, result: 'na' },
      ),
    },
    {
      ...invalidApproval.values,
      results: invalidApproval.values.results.map((r, i) =>
        i ? { ...r, result: 'fail' } : r,
      ),
    },
  ]) {
    rejects(mutation({ ...invalidApproval, values }), '(22023|23514)');
    assert.deepEqual(snapshot(), beforeInvalidApproval);
  }
  const unicodeApproval = {
    ...invalidApproval,
    values: { ...invalidApproval.values, commercial_review: '  😀😀😀  ' },
  };
  assert.deepEqual(
    json(mutation(unicodeApproval)).values,
    unicodeApproval.values,
  );
  passed(
    'unfinished invalid duplicate and incomplete checklist originals remain recoverable but cannot mutate or reserve handovers',
  );

  const frozen = make('handover_save'),
    catalogCreate = make('handover_create');
  // Creating fixture contracts legitimately changes document context, so pin
  // both review targets only after all independent setup has completed.
  frozen.target = source(frozen.target.planId).target;
  const templateBefore = JSON.parse(
    run(
      `select to_jsonb(t) from public.handover_templates t where id=${literal(template)}`,
    ),
  );
  const templateEdit = (checklist) =>
    `select public.operations_save(${literal(org)},'handover_templates',${value({ id: template, version: Number(run(`select version from public.handover_templates where id=${literal(template)}`)), name: templateBefore.name, checklist })})`;
  run(
    auth(
      templateEdit([
        {
          key: 'replacement',
          label: 'A different current template',
          required: false,
        },
      ]),
    ),
  );
  assert.deepEqual(source(frozen.target.planId).target, frozen.target);
  assert.deepEqual(
    source(frozen.target.planId).checklist.map((x) => x.key),
    ['keys', 'care'],
  );
  json(mutation(frozen));
  rejects(mutation(catalogCreate));
  run(auth(templateEdit(templateBefore.checklist)));
  rejects(mutation(catalogCreate));
  passed(
    'frozen handover checklists survive current template edits while creation review detects catalog ABA',
  );

  const legacyCreation = make('handover_create');
  const legacyId = run(
    auth(
      legacy(
        legacyCreation.operation,
        legacyCreation.target,
        legacyCreation.values,
      ),
    ),
  );
  assert.ok(legacyId);
  const afterLegacy = snapshot();
  assert.equal(json(mutation(legacyCreation, true)), null);
  rejects(mutation(legacyCreation));
  assert.deepEqual(snapshot(), afterLegacy);
  passed(
    'legacy matching creations remain unacknowledged and are never converted into synthetic retained receipts',
  );

  run(`create function private.test_handover_completion_failure() returns trigger language plpgsql as $$begin raise exception 'Injected receipt failure' using errcode='23514';end$$;
    create trigger test_handover_completion_failure before update on private.operation_handover_receipts for each row execute function private.test_handover_completion_failure()`);
  try {
    for (const action of actions) {
      // Setup needs successful creation receipts before the failure hook.
      run(
        'alter table private.operation_handover_receipts disable trigger test_handover_completion_failure',
      );
      const c = make(action);
      run(
        'alter table private.operation_handover_receipts enable trigger test_handover_completion_failure',
      );
      const before = snapshot();
      rejects(mutation(c), '23514');
      assert.deepEqual(snapshot(), before);
    }
  } finally {
    run(
      'drop trigger test_handover_completion_failure on private.operation_handover_receipts;drop function private.test_handover_completion_failure()',
    );
  }
  passed(
    'receipt completion failure rolls back the handover plan numbering events and original reservation atomically',
  );

  const canonicalWriter = run(
    "select pg_get_functiondef('public.operations_handover(uuid,text,jsonb)'::regprocedure)",
  );
  const borrowed = make('handover_create');
  const brokenCreate = `create or replace function public.operations_handover(p_organization_id uuid,p_operation text,p_input jsonb) returns uuid language sql security definer set search_path='' as $$select ${literal(firstReceipt.result.id)}::uuid$$`;
  try {
    run(brokenCreate);
    const before = snapshot();
    rejects(mutation(borrowed));
    assert.deepEqual(snapshot(), before);
  } finally {
    run(canonicalWriter);
  }
  const planAdvance =
    "update public.execution_plans set status='handed_over',version=version+1 where id=h.plan_id;";
  assert.ok(canonicalWriter.includes(planAdvance));
  for (const action of ['handover_save', 'handover_approve']) {
    const c = make(action),
      before = snapshot();
    const broken =
      action === 'handover_approve'
        ? canonicalWriter.replace(planAdvance, 'null;')
        : canonicalWriter.replace(
            "perform private.ops_event(org,h.project_id,'handover_records'",
            "update public.execution_plans set version=version+1 where id=h.plan_id; perform private.ops_event(org,h.project_id,'handover_records'",
          );
    assert.notEqual(broken, canonicalWriter);
    try {
      run(broken);
      rejects(mutation(c));
      assert.deepEqual(snapshot(), before);
    } finally {
      run(canonicalWriter);
    }
  }
  passed(
    'borrowed existing rows and inconsistent canonical plan effects cannot publish a handover acknowledgment',
  );
  const projectName = run(
    `select name from public.projects where id=${literal(project)}`,
  );
  const taskId = run(
    `select id from public.project_tasks where project_id=${literal(project)} and status='done' order by id limit 1`,
  );
  const customerId = run(
    `select customer_id from public.projects where id=${literal(project)}`,
  );
  const customerName = run(
    `select display_name from public.customers where id=${literal(customerId)}`,
  );
  const ownerName = run(
    `select full_name from public.profiles where id=${literal(owner)}`,
  );
  for (const [label, change] of [
    [
      'project',
      () =>
        `update public.projects set name='Changed review address' where id=${literal(project)};update public.projects set name=${literal(projectName)} where id=${literal(project)}`,
    ],
    [
      'plan',
      (c) =>
        `update public.execution_plans set status='on_hold' where id=${literal(c.target.planId)};update public.execution_plans set status='punch_list' where id=${literal(c.target.planId)}`,
    ],
    [
      'record',
      (c) =>
        `update public.handover_records set internal_notes='Temporary note' where id=${literal(c.target.handoverId)};update public.handover_records set internal_notes='' where id=${literal(c.target.handoverId)}`,
    ],
    [
      'tasks',
      () =>
        `update public.project_tasks set status='in_progress',completion_percentage=50 where id=${literal(taskId)};update public.project_tasks set status='done',completion_percentage=100 where id=${literal(taskId)}`,
    ],
    [
      'customer',
      () =>
        `update public.customers set display_name='Changed current customer' where id=${literal(customerId)};update public.customers set display_name=${literal(customerName)} where id=${literal(customerId)}`,
    ],
    [
      'profile',
      () =>
        `update public.profiles set full_name='Changed document preparer' where id=${literal(owner)};update public.profiles set full_name=${literal(ownerName)} where id=${literal(owner)}`,
    ],
  ]) {
    const c = make('handover_save');
    run(change(c));
    assert.notDeepEqual(
      source(c.target.planId).target,
      c.target,
      label + ' epoch survives ABA',
    );
    const before = snapshot();
    rejects(mutation(c));
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(json(mutation(first, true)), firstReceipt);
  }
  passed(
    'plan record readiness document project and actor ABA invalidate old review without erasing original proof',
  );

  const member = 'abababab-abab-4bab-8bab-abababababab',
    memberRole = randomUUID();
  run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into auth.users(id,email) values(${literal(member)},'retained-handover-member@example.test');
    insert into public.organization_memberships(organization_id,user_id,status) values(${literal(org)},${literal(member)},'active');
    insert into public.roles(id,organization_id,key,name) values(${literal(memberRole)},${literal(org)},'retained_handover_member','Retained handover member');
    insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in ('handover.view','handover.create','handover.approve','execution.view');
    insert into public.membership_roles(organization_id,membership_id,role_id) select ${literal(org)},id,${literal(memberRole)} from public.organization_memberships where organization_id=${literal(org)} and user_id=${literal(member)};
    insert into public.project_execution_members(organization_id,project_id,user_id) values(${literal(org)},${literal(project)},${literal(member)});commit;`);
  const grants = (keys, enabled) =>
    enabled
      ? `insert into public.role_permissions(organization_id,role_id,permission_id) select ${literal(org)},${literal(memberRole)},id from public.permissions where key in (${keys.map(literal).join(',')}) on conflict do nothing`
      : `delete from public.role_permissions where role_id=${literal(memberRole)} and permission_id in(select id from public.permissions where key in (${keys.map(literal).join(',')}))`;
  const memberCreated = create(newPlan(), member),
    heldMember = make('handover_approve', member);
  run(grants(['handover.create', 'handover.approve', 'execution.view'], false));
  const readOnly = context(member);
  assert.equal(readOnly.complete, true);
  assert.equal(readOnly.can_submit, false);
  assert.deepEqual(readOnly.creations, []);
  assert.deepEqual(readOnly.templates, []);
  const readonlySource = readOnly.sources.find(
    (s) => s.target.planId === heldMember.target.planId,
  );
  assert.ok(readonlySource);
  assert.deepEqual(readonlySource.actions, []);
  assert.deepEqual(
    readonlySource.checklist.map((x) => x.key),
    ['keys', 'care'],
  );
  assert.equal(readonlySource.values.handover_date.length, 10);
  assert.deepEqual(
    json(mutation(memberCreated, true), member),
    memberCreated.receipt,
  );
  assert.deepEqual(
    json(mutation(memberCreated), member),
    memberCreated.receipt,
  );
  rejects(mutation(heldMember), '40001', member);
  run(grants(['handover.create', 'handover.approve', 'execution.view'], true));
  rejects(mutation(heldMember), '40001', member);
  assert.equal(json(mutation(first, true), member), null);
  run(grants(['handover.view'], false));
  rejects(mutation(memberCreated, true), '42501', member);
  run(grants(['handover.view'], true));
  passed(
    'write grant loss preserves frozen readable evidence and original receipts while read revocation and foreign actors cannot recover proof',
  );

  const deleted = create(),
    deletedId = deleted.receipt.result.id;
  rejects(
    `delete from public.handover_records where id=${literal(deletedId)}`,
    '(23514|42501)',
  );
  // An administrator can repair/remove a draft in a recovery operation. The
  // canonical history guard still rejects ordinary deletion above; temporarily
  // disable only that guard in this disposable fixture to prove receipt independence.
  try {
    run(
      `alter table public.handover_records disable trigger operations_history;delete from public.handover_records where id=${literal(deletedId)}`,
    );
  } finally {
    run(
      'alter table public.handover_records enable trigger operations_history',
    );
  }
  const deletedState = snapshot();
  assert.deepEqual(json(mutation(deleted, true)), deleted.receipt);
  assert.deepEqual(json(mutation(deleted)), deleted.receipt);
  assert.deepEqual(snapshot(), deletedState);
  passed(
    'original receipt recovery survives privileged deletion of its draft without recreating the business row',
  );
  for (const action of actions) {
    const c = make(action),
      before = snapshot();
    const firstSession = session(
      mutation(c),
      action + ' same original winner',
      owner,
      true,
    );
    await firstSession.ready();
    assert.equal(json(mutation(c, true)), null);
    assert.deepEqual(snapshot(), before);
    const duplicate = session(mutation(c), action + ' same original duplicate');
    await waiting(duplicate, firstSession);
    firstSession.finish('commit');
    const [a, b] = await Promise.all([firstSession.done, duplicate.done]);
    outcome(a);
    outcome(b);
    assert.deepEqual(resultOf(a), resultOf(b));
    assert.equal(snapshot().events, before.events + 1);
    assert.deepEqual(json(mutation(c, true)), resultOf(a));
    assert.equal(
      snapshot().receipts.filter((r) => r.submission_id === c.key).length,
      1,
    );
    competingCases++;
  }
  passed(
    'same original concurrent deliveries share one canonical effect and pending receipt lookup remains nonblocking',
  );

  for (const action of actions) {
    const c = make(action),
      changed =
        action === 'handover_create'
          ? { ...c, values: { ...c.values, template_id: otherTemplate } }
          : action === 'handover_save'
            ? { ...c, operation: 'handover_approve' }
            : {
                ...c,
                target: {
                  ...c.target,
                  context: randomUUID() + ':' + 'a'.repeat(32),
                },
              };
    const firstSession = session(
      mutation(c),
      action + ' UUID reuse original',
      owner,
      true,
    );
    await firstSession.ready();
    const replacement = session(
      mutation(changed),
      action + ' UUID reuse changed evidence',
    );
    await waiting(replacement, firstSession);
    firstSession.finish('commit');
    const [a, b] = await Promise.all([firstSession.done, replacement.done]);
    outcome(a);
    outcome(b, '40001');
    assert.deepEqual(json(mutation(c, true)), resultOf(a));
    assert.equal(
      snapshot().receipts.filter((r) => r.submission_id === c.key).length,
      1,
    );
    competingCases++;
  }
  passed(
    'concurrent submission UUID reuse cannot replace original raw values action or plan source',
  );

  for (const action of actions) {
    const c = make(action),
      other = { ...c, key: randomUUID() },
      before = snapshot();
    const firstSession = session(
      mutation(c),
      action + ' distinct identity winner',
      owner,
      true,
    );
    await firstSession.ready();
    const competing = session(
      mutation(other),
      action + ' distinct identity competitor',
    );
    await waiting(competing, firstSession);
    firstSession.finish('commit');
    const [a, b] = await Promise.all([firstSession.done, competing.done]);
    outcome(a);
    outcome(b, '40001');
    assert.equal(json(mutation(other, true)), null);
    assert.equal(snapshot().events, before.events + 1);
    competingCases++;
  }
  const independentA = make('handover_create'),
    independentB = make('handover_create');
  independentA.target = source(independentA.target.planId).target;
  const independentFirst = session(
    mutation(independentA),
    'independent plan first',
    owner,
    true,
  );
  await independentFirst.ready();
  const independentSecond = session(
    mutation(independentB),
    'independent plan second',
  );
  await waiting(independentSecond, independentFirst);
  independentFirst.finish('commit');
  const [independentOne, independentTwo] = await Promise.all([
    independentFirst.done,
    independentSecond.done,
  ]);
  outcome(independentOne);
  outcome(independentTwo);
  assert.notEqual(
    resultOf(independentOne).result.id,
    resultOf(independentTwo).result.id,
  );
  competingCases++;
  passed(
    'distinct identities serialize unchanged independent plans successfully and reject competing actions on a stale plan source',
  );

  for (const action of actions) {
    const c = make(action),
      before = snapshot();
    const failed = session(
      mutation(c),
      action + ' rolled back first delivery',
      owner,
      true,
    );
    await failed.ready();
    const retry = session(mutation(c), action + ' retry after rollback');
    await waiting(retry, failed);
    failed.finish('rollback');
    const [a, b] = await Promise.all([failed.done, retry.done]);
    outcome(a);
    outcome(b);
    assert.equal(snapshot().events, before.events + 1);
    assert.deepEqual(json(mutation(c, true)), resultOf(b));
    competingCases++;
  }
  passed(
    'rolled back first deliveries leave no phantom receipt extra number or duplicate handover',
  );

  for (const action of actions) {
    for (const finish of ['commit', 'rollback']) {
      const c = make(action),
        before = snapshot();
      const old = session(
        legacy(c.operation, c.target, c.values),
        action + ' legacy ' + finish,
        owner,
        true,
      );
      await old.ready();
      const retained = session(
        mutation(c),
        action + ' retained after legacy ' + finish,
      );
      await waiting(retained, old);
      old.finish(finish);
      const [a, b] = await Promise.all([old.done, retained.done]);
      outcome(a);
      outcome(b, finish === 'commit' ? '40001' : undefined);
      assert.equal(snapshot().events, before.events + 1);
      if (finish === 'commit') assert.equal(json(mutation(c, true)), null);
      else assert.deepEqual(json(mutation(c, true)), resultOf(b));
      competingCases++;
    }
  }
  const reverse = make('handover_approve');
  const retainedFirst = session(
    mutation(reverse),
    'retained approval before legacy',
    owner,
    true,
  );
  await retainedFirst.ready();
  const legacySecond = session(
    legacy(reverse.operation, reverse.target, reverse.values),
    'legacy approval after retained',
  );
  await waiting(legacySecond, retainedFirst);
  retainedFirst.finish('commit');
  const [retainedOutcome, legacyOutcome] = await Promise.all([
    retainedFirst.done,
    legacySecond.done,
  ]);
  outcome(retainedOutcome);
  outcome(legacyOutcome, '40001');
  competingCases++;
  passed(
    'legacy and retained writers share canonical organization-first serialization in both directions',
  );
  for (const [label, statement, code] of [
    ['write grant', grants(['handover.approve'], false), '40001'],
    [
      'membership',
      `update public.organization_memberships set status='suspended' where organization_id=${literal(org)} and user_id=${literal(member)}`,
      '42501',
    ],
    [
      'project access',
      `update public.project_execution_members set active=false where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(member)}`,
      '42501',
    ],
  ]) {
    const c = make('handover_approve', member);
    const holder = session(
      'reset role;' + statement,
      label + ' revocation',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      mutation(c),
      label + ' after current review',
      member,
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    outcome(await holder.done);
    outcome(await waiter.done, code);
    competingCases++;
    run(grants(['handover.approve'], true));
    run(`update public.organization_memberships set status='active' where organization_id=${literal(org)} and user_id=${literal(member)};
      update public.project_execution_members set active=true where organization_id=${literal(org)} and project_id=${literal(project)} and user_id=${literal(member)}`);
  }
  passed(
    'current write membership and project grants are rechecked after real competing revocations',
  );

  for (const ending of ['commit', 'rollback']) {
    const c = make('handover_approve');
    const holder = session(
      `reset role;update public.profiles set full_name='In-flight document preparer' where id=${literal(owner)}`,
      'profile source ' + ending,
      owner,
      true,
    );
    await holder.ready();
    assert.deepEqual(json(mutation(first, true)), firstReceipt);
    const waiter = session(
      mutation(c),
      'review waits for profile document source',
    );
    await waiting(waiter, holder);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
    competingCases++;
    run(
      `update public.profiles set full_name=${literal(ownerName)} where id=${literal(owner)}`,
    );
  }
  passed(
    'document profile changes serialize new approval while stored original receipt reads remain nonblocking',
  );

  for (const kind of ['task', 'inspection', 'snag']) {
    for (const ending of ['commit', 'rollback']) {
      const c = make('handover_approve');
      const statement =
        kind === 'task'
          ? `select public.operations_save(${literal(org)},'project_tasks',${value({ project_id: project, plan_id: primaryPlan, title: 'Concurrent readiness task' })})`
          : kind === 'inspection'
            ? `select public.operations_inspection(${literal(org)},'create',${value({ project_id: project, template_id: finalTemplate, inspector_id: owner })})`
            : `select public.operations_snag(${literal(org)},'create',${value({ project_id: project, title: 'Concurrent critical snag', priority: 'critical' })})`;
      const holder = session(
        statement,
        kind + ' readiness source ' + ending,
        owner,
        true,
      );
      await holder.ready();
      const waiter = session(
        mutation(c),
        'approval after ' + kind + ' readiness',
      );
      await waiting(waiter, holder);
      holder.finish(ending);
      const a = await holder.done,
        b = await waiter.done;
      outcome(a);
      outcome(b, ending === 'commit' ? '40001' : undefined);
      competingCases++;
      if (ending === 'commit') {
        assert.equal(context().readiness.ready, false);
        assert.equal(json(mutation(c, true)), null);
        assert.deepEqual(json(mutation(first, true)), firstReceipt);
        if (kind === 'task')
          run(
            auth(
              `select public.operations_task(${literal(org)},'task',${value({ id: scalarOf(a), version: 1, status: 'done' })})`,
            ),
          );
        else if (kind === 'inspection')
          run(
            auth(
              `select public.operations_inspection(${literal(org)},'approve',${value({ id: scalarOf(a), version: 1, status: 'passed', results: [{ key: 'finish', result: 'pass', note: 'Verified after concurrent review' }] })})`,
            ),
          );
        else {
          const id = scalarOf(a);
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
        }
        assert.equal(context().readiness.ready, true);
      }
    }
  }
  passed(
    'task inspection and critical snag races recheck complete readiness and rolled back changes remain approvable',
  );

  for (const ending of ['commit', 'rollback']) {
    const c = make('handover_approve');
    const holder = session(
      `select public.operations_plan(${literal(org)},'status',${value({ id: c.target.planId, version: c.target.planVersion, status: 'ready_for_handover' })})`,
      'plan preparation ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(c), 'approval after plan status');
    await waiting(waiter, holder);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
    competingCases++;
  }
  passed(
    'physical plan state races serialize approval and cannot acknowledge a plan that did not advance',
  );

  for (const ending of ['commit', 'rollback']) {
    const c = make('handover_create');
    const holder = session(
      `reset role;update public.handover_templates set active=false where id=${literal(template)};update public.handover_templates set active=true where id=${literal(template)}`,
      'template catalog ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(mutation(c), 'creation after template catalog');
    await waiting(waiter, holder);
    holder.finish(ending);
    outcome(await holder.done);
    outcome(await waiter.done, ending === 'commit' ? '40001' : undefined);
    competingCases++;
  }
  const frozenRace = make('handover_save');
  const frozenHolder = session(
    `reset role;update public.handover_templates set name=name||' current edit' where id=${literal(template)}`,
    'current template versus frozen handover',
    owner,
    true,
  );
  await frozenHolder.ready();
  const frozenWaiter = session(
    mutation(frozenRace),
    'frozen checklist save after current template edit',
  );
  await waiting(frozenWaiter, frozenHolder);
  frozenHolder.finish('commit');
  outcome(await frozenHolder.done);
  outcome(await frozenWaiter.done);
  competingCases++;
  passed(
    'creation catalog races invalidate stale choices while existing handovers retain their own frozen checklist source',
  );

  for (const [table, key] of [
    ['projects', 'project'],
    ['execution_plans', 'plan'],
    ['handover_records', 'handover'],
  ]) {
    const c = make('handover_approve'),
      before = snapshot();
    const id =
      key === 'project'
        ? project
        : key === 'plan'
          ? c.target.planId
          : c.target.handoverId;
    const inverse = session(
      `reset role;select id from public.${table} where id=${literal(id)} for update`,
      key + ' inverse maintenance lock',
      owner,
      true,
    );
    await inverse.ready();
    const guarded = session(mutation(c), key + ' guarded retained approval');
    outcome(await guarded.done, '40001');
    inverse.finish('rollback');
    outcome(await inverse.done);
    assert.deepEqual(snapshot(), before);
    assert.equal(json(mutation(c, true)), null);
    competingCases++;
  }
  passed(
    'inverse project plan and handover maintenance locks hold safely without lock inversion or partial effects',
  );
  for (const ending of ['commit', 'rollback']) {
    const c = make('handover_approve'),
      before = snapshot();
    const holder = session(
      `reset role;update public.project_tasks set status='in_progress',completion_percentage=50 where id=${literal(taskId)}`,
      'direct task readiness ' + ending,
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      mutation(c),
      'approval during direct task readiness change',
    );
    // Task outbox inserts and repeated source-row changes can retain an
    // organization FK KEY SHARE lock. Approval correctly waits at its first
    // organization lock, before reaching the later project NOWAIT guard.
    // Release the real blocker before inspecting the fresh canonical outcome.
    await waiting(waiter, holder);
    assert.equal(json(mutation(c, true)), null);
    assert.deepEqual(snapshot(), before);
    holder.finish(ending);
    outcome(await holder.done);
    const delivered = await waiter.done;
    outcome(delivered, ending === 'commit' ? '40001' : undefined);
    competingCases++;
    if (ending === 'rollback') {
      const receipt = resultOf(delivered),
        after = snapshot();
      assert.deepEqual(receipt.target, c.target);
      assert.deepEqual(receipt.values, c.values);
      assert.equal(receipt.operation, c.operation);
      assert.equal(receipt.submission_id, c.key);
      assert.equal(receipt.result.id, c.target.handoverId);
      assert.equal(receipt.result.version, c.target.version + 1);
      assert.equal(receipt.result.planId, c.target.planId);
      assert.equal(receipt.result.planVersion, c.target.planVersion + 1);
      assert.equal(receipt.result.status, 'approved');
      assert.equal(receipt.result.planStatus, 'handed_over');
      assert.deepEqual(json(mutation(c, true)), receipt);
      assert.deepEqual(json(mutation(c)), receipt);
      assert.deepEqual(snapshot(), after);
    } else {
      assert.equal(json(mutation(c, true)), null);
      rejects(mutation(c));
      run(
        `update public.project_tasks set status='done',completion_percentage=100 where id=${literal(taskId)}`,
      );
    }
  }
  passed(
    'direct task readiness updates serialize approval with no early receipt and exact commit or rollback outcomes',
  );
  const deniedBefore = snapshot();
  rejects('select * from private.operation_handover_receipts', '42501');
  rejects(
    `reset role;update private.operation_handover_receipts set receipt=receipt where submission_id=${literal(first.key)}`,
    '40001',
  );
  rejects(
    `reset role;delete from private.operation_handover_receipts where submission_id=${literal(first.key)}`,
    '40001',
  );
  rejects(
    `reset role;set local role anon;select public.operation_handover_context(${literal(org)},${literal(project)})`,
    '42501',
  );
  rejects(
    rpc(
      first.operation,
      first.target,
      first.values,
      first.key,
      true,
      randomUUID(),
    ),
    '42501',
  );
  rejects(
    rpc(
      first.operation,
      first.target,
      first.values,
      first.key,
      true,
      project,
      randomUUID(),
    ),
    '42501',
  );
  assert.deepEqual(snapshot(), deniedBefore);
  const reserved = make('handover_create');
  const reservationBefore = snapshot();
  rejects(
    `reset role;insert into private.operation_handover_receipts(organization_id,actor_id,submission_id,project_id,original)
    values(${literal(org)},${literal(owner)},${literal(reserved.key)},${literal(project)},private.operation_handover_original(${literal(project)},${literal(reserved.operation)},${value(reserved.target)},${value(reserved.values)},${literal(reserved.key)}));
    set local role authenticated;${mutation(reserved, true)}`,
    '40001',
  );
  assert.deepEqual(snapshot(), reservationBefore);
  assert.equal(
    snapshot().receipts.some(
      (r) => r.receipt === null || r.completed_at === null,
    ),
    false,
  );
  passed(
    'foreign scopes anonymous access direct proof edits and incomplete reservations cannot forge original handover receipts',
  );

  const capacityBefore = snapshot();
  const crowded = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    insert into public.handover_templates(organization_id,name,checklist) select ${literal(org)},'Capacity template '||n,'[{"key":"one","label":"One item","required":true}]'::jsonb from generate_series(1,251)n;
    select public.operation_handover_context(${literal(org)},${literal(project)});rollback;`)
      .split(/\r?\n/)
      .find((line) => line.startsWith('{')),
  );
  assert.equal(crowded.complete, false);
  assert.equal(crowded.can_submit, false);
  assert.deepEqual(crowded.creations, []);
  assert.deepEqual(crowded.sources, []);
  assert.deepEqual(crowded.templates, []);
  assert.equal(crowded.readiness, null);
  assert.equal(typeof crowded.reason, 'string');
  assert.deepEqual(snapshot(), capacityBefore);
  const excessive = make('handover_save'),
    beforeExcess = snapshot();
  const items = Array.from({ length: 101 }, (_, n) => ({
    key: 'item-' + n,
    label: 'Frozen item ' + n,
    required: false,
    result: 'not_checked',
    note: '',
  }));
  const tooMany = JSON.parse(
    run(`begin;set local request.jwt.claim.sub=${literal(owner)};
    update public.handover_records set checklist=${value(items)} where id=${literal(excessive.target.handoverId)};
    select public.operation_handover_context(${literal(org)},${literal(project)});rollback;`)
      .split(/\r?\n/)
      .find((line) => line.startsWith('{')),
  );
  assert.equal(tooMany.complete, false);
  assert.equal(tooMany.can_submit, false);
  assert.deepEqual(tooMany.sources, []);
  assert.deepEqual(tooMany.creations, []);
  assert.deepEqual(tooMany.templates, []);
  assert.equal(tooMany.readiness, null);
  assert.deepEqual(snapshot(), beforeExcess);
  passed(
    'over-capacity templates and frozen checklists close the entire source instead of returning truncated editable handovers',
  );
  assert.ok(competingCases >= 35);
  assert.ok(lockWaits >= 30);
  passed(
    competingCases +
      ' real competing PostgreSQL sessions cases including ' +
      lockWaits +
      ' observed lock waits completed without deadlocks',
  );
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.allSettled([...children].map((state) => state.done));
  assert.match(database, /^operation_handovers_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
