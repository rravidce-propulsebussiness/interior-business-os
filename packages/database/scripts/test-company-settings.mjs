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
const database = 'company_settings_' + randomUUID().replaceAll('-', '');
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
  const applicationName = 'settings_' + randomUUID();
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
  passed('Settings RPC generated types match the applied schema');
  if (verifyCanonical)
    passed(
      'full canonical database assertions pass with retained Settings sources and receipts',
    );
  run(readFileSync(file('tests/company-settings-receipts.sql'), 'utf8'));
  run(
    'delete from public.organization_entitlements where organization_id=' +
      literal(org) +
      " and not enabled and module_id in(select id from public.modules where key='billing')",
  );
  const current = (section) => {
    const context = JSON.parse(
      run(auth('select public.company_settings_context(' + literal(org) + ')')),
    );
    assert.equal(context.complete, true);
    const source = context.sources.find(
      (value) =>
        value.target.section === section &&
        (section !== 'workflow' ||
          value.target.key === 'workflow:construction'),
    );
    assert.ok(source?.submit, 'current section has explicit submit grant');
    return source;
  };
  const values = (source) => {
    if (source.target.section === 'company')
      return { ...source.values, tradeName: '  Concurrent settings  ' };
    if (source.target.section === 'workflow')
      return {
        industryKey: 'construction',
        rows: [
          {
            id: 'retained-stage',
            name: 'Retained stage',
            description: '',
            percent: null,
            days: '007',
            repeatsPerFloor: false,
            items: [
              {
                id: 'inspection',
                kind: 'check',
                title: 'Alignment inspection',
                days: '1',
                guideText: '',
                guideVideoUrl: '',
              },
            ],
          },
        ],
      };
    return source.values;
  };
  const json = (value) => literal(JSON.stringify(value)) + '::jsonb';
  const call = (source, value, key, lookup = false) =>
    'select public.' +
    (lookup ? 'company_settings_receipt_read' : 'company_settings_commit') +
    '(' +
    literal(org) +
    ',' +
    literal(key) +
    ',' +
    json(source.target) +
    ',' +
    json(value) +
    ')';
  const assertGood = async (operation) => {
    const result = await operation.done;
    assert.equal(result.code, 0, result.error);
    return result;
  };
  for (const finish of ['commit', 'rollback']) {
    const source = current('company');
    const value = values(source);
    const key = randomUUID();
    const holder = session(
      call(source, value, key),
      'same original holder',
      owner,
      true,
    );
    await holder.ready();
    assert.equal(run(auth(call(source, value, key, true) + ' is null')), 't');
    passed(
      'in-flight Settings receipt lookup is nonblocking unknown and performs no write',
    );
    const waiter = session(call(source, value, key), 'same original contender');
    await waiting(waiter, holder);
    holder.finish(finish);
    await assertGood(holder);
    await assertGood(waiter);
    assert.equal(
      run(
        'select count(*) from private.company_settings_receipts where submission_id=' +
          literal(key),
      ),
      '1',
    );
    passed(
      finish === 'commit'
        ? 'equal concurrent Settings submissions recover one original receipt'
        : 'rolled-back Settings delivery admits the waiting original exactly once',
    );
  }
  {
    const source = current('company');
    const value = values(source);
    const holder = session(
      call(source, value, randomUUID()),
      'distinct fresh holder',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      call(source, value, randomUUID()),
      'distinct fresh contender',
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    await assertGood(holder);
    const result = await waiter.done;
    assert.notEqual(result.code, 0);
    assert.match(result.error, /40001/);
    assert.doesNotMatch(result.error, /40P01/);
    passed(
      'distinct Settings submissions serialize before receipt FKs and reject only the stale source',
    );
  }
  {
    const first = current('company');
    const second = current('workflow');
    const holder = session(
      call(first, values(first), randomUUID()),
      'independent company holder',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      call(second, values(second), randomUUID()),
      'independent workflow contender',
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    await assertGood(holder);
    await assertGood(waiter);
    passed(
      'independent company and workflow settings both commit under one company lock',
    );
  }
  for (const finish of ['commit', 'rollback']) {
    const source = current('company');
    const value = values(source);
    const website = { ...value, tradeName: 'Website changed settings' };
    const holder = session(
      'select public.organization_identity_settings_save(' +
        literal(org) +
        ',' +
        json(website) +
        ')',
      'canonical website holder',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      call(source, value, randomUUID()),
      'retained source after website',
    );
    await waiting(waiter, holder);
    holder.finish(finish);
    await assertGood(holder);
    const result = await waiter.done;
    if (finish === 'commit') {
      assert.notEqual(result.code, 0);
      assert.match(result.error, /40001/);
    } else assert.equal(result.code, 0, result.error);
    passed(
      finish === 'commit'
        ? 'committed website settings invalidate the waiting retained source'
        : 'rolled-back website settings preserve the waiting retained source',
    );
  }
  {
    const source = current('company');
    const value = values(source);
    const holder = session(
      call(source, value, randomUUID()),
      'retained receipt before commit',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      'select public.organization_identity_settings_save(' +
        literal(org) +
        ',' +
        json({ ...value, tradeName: 'Later website edit' }) +
        ')',
      'website after retained receipt',
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    await assertGood(holder);
    await assertGood(waiter);
    passed(
      'website changes wait beyond retained receipt creation until the original transaction commits',
    );
  }
  for (const finish of ['commit', 'rollback']) {
    const source = current('invoice_template');
    const value = values(source);
    const holder = session(
      'reset role;update private.gst_invoice_templates set name=name||' +
        literal(' ') +
        ' where id=' +
        literal(value.templateId) +
        ';update private.gst_invoice_templates set name=btrim(name) where id=' +
        literal(value.templateId) +
        ';set local role authenticated',
      'shared template ABA',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      call(source, value, randomUUID()),
      'template selection after catalog ABA',
    );
    await waiting(waiter, holder);
    holder.finish(finish);
    await assertGood(holder);
    const result = await waiter.done;
    if (finish === 'commit') {
      assert.notEqual(result.code, 0);
      assert.match(result.error, /40001/);
    } else assert.equal(result.code, 0, result.error);
    passed(
      finish === 'commit'
        ? 'committed shared-template ABA rejects the waiting frozen selection'
        : 'rolled-back shared-template ABA preserves the waiting frozen selection',
    );
  }
  {
    const source = current('invoice_template');
    const value = values(source);
    const holder = session(
      call(source, value, randomUUID()),
      'template receipt before commit',
      owner,
      true,
    );
    await holder.ready();
    const waiter = session(
      'reset role;update private.gst_invoice_templates set name=name where id=' +
        literal(value.templateId),
      'catalog change after receipt',
    );
    await waiting(waiter, holder);
    holder.finish('commit');
    await assertGood(holder);
    await assertGood(waiter);
    passed(
      'shared template mutation waits beyond selection receipt creation until commit',
    );
  }
} finally {
  for (const state of children) state.child.kill('SIGTERM');
  await Promise.all([...children].map((state) => state.done));
  assert.match(database, /^company_settings_[0-9a-f]{32}$/);
  run(
    'select pg_terminate_backend(pid) from pg_stat_activity where datname=' +
      literal(database) +
      ' and pid<>pg_backend_pid()',
    base,
  );
  run('drop database "' + database + '"', base);
}
