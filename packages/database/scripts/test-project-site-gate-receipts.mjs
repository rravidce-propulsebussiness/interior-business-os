import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file, psql } from './postgres.mjs';

if (!process.argv.includes('--concurrency')) {
  console.log(psql(['-f', file('tests/project-site-gate-receipts.sql')]));
} else {
  // Competing sessions require committed fixtures, isolated from the shared DB.
  const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
  const database = 'gate_receipts_' + randomUUID().replaceAll('-', '');
  const target = new URL(base);
  target.pathname = '/' + database;
  const connection = assertLocalTestDatabase(target.toString());
  const bin =
    process.env.PSQL_PATH ??
    (process.platform === 'win32'
      ? 'C:/Program Files/PostgreSQL/18/bin/psql.exe'
      : 'psql');
  const args = (url) => ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', url];
  const run = (sql, url = connection, extra = []) => {
    const result = spawnSync(bin, [...args(url), ...extra], {
      input: sql,
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error || result.status !== 0)
      throw new Error(result.stderr || String(result.error));
    return result.stdout.trim();
  };
  const literal = (value) => "'" + String(value).replaceAll("'", "''") + "'";
  const org = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const actor = '11111111-1111-4111-8111-111111111111';
  const begin =
    "begin;set local statement_timeout='25s';set local request.jwt.claim.sub=" +
    literal(actor) +
    ';set local role authenticated;';
  const auth = (sql) => begin + sql + ';commit;';
  const children = new Set();
  async function until(check, label) {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (check()) return;
      await delay(50);
    }
    throw new Error('Timed out: ' + label);
  }
  function session(sql, name, hold = false) {
    const child = spawn(bin, args(connection), {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const state = { child, output: '', error: '', closed: false };
    children.add(state);
    child.stdout.on('data', (part) => (state.output += String(part)));
    child.stderr.on('data', (part) => (state.error += String(part)));
    const done = new Promise((resolve) => {
      child.on('error', (error) => (state.error += error.message));
      child.on('close', (code) => {
        state.closed = true;
        children.delete(state);
        resolve({ code, output: state.output.trim(), error: state.error });
      });
    });
    const marker = 'held_' + randomUUID().replaceAll('-', '');
    child.stdin.write(
      'set application_name=' + literal(name) + ';' + begin + sql + ';',
    );
    if (hold) child.stdin.write('select ' + literal(marker) + ';\n');
    else child.stdin.end('commit;\n');
    return {
      done,
      async ready() {
        await until(() => {
          if (state.closed)
            throw new Error(
              state.error || 'Gate writer closed before its hold',
            );
          return state.output.split(/\r?\n/).includes(marker);
        }, 'gate writer completes while its transaction remains open');
      },
      finish: (command) => child.stdin.end(command + ';\n'),
    };
  }
  async function waiting(name) {
    await until(
      () =>
        run(
          'select count(*) from pg_stat_activity where datname=' +
            literal(database) +
            ' and application_name=' +
            literal(name) +
            " and wait_event_type='Lock'",
        ) === '1',
      'same gate submission waits for the uncommitted receipt',
    );
  }
  const receipt = (output) => {
    const line = output.split(/\r?\n/).find((value) => value.startsWith('{'));
    assert.ok(line);
    const value = JSON.parse(line);
    assert.deepEqual(Object.keys(value).sort(), ['action', 'id']);
    assert.equal(value.action, 'gate_add');
    assert.match(value.id, /^[0-9a-f-]{36}$/i);
    return value;
  };
  const passed = (label) => console.log('PASS: ' + label);

  run('create database "' + database + '"', base);
  try {
    const initialized = spawnSync(
      process.execPath,
      ['packages/database/scripts/verify.mjs', '--initialize-only'],
      {
        encoding: 'utf8',
        timeout: 180000,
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
    run(undefined, connection, [
      '-f',
      file('tests/project-site-gate-fixture.sql'),
      '-c',
      'commit;',
    ]);
    const project = run(
      'select id from public.projects where organization_id=' +
        literal(org) +
        " and code='demo-3bhk'",
    );
    assert.match(project, /^[0-9a-f-]{36}$/i);
    const request = (description) => ({
      kind: 'visitor',
      description,
      notes: '  Retained gate race note\n保留  ',
      submission: randomUUID(),
    });
    const call = (operation, value) =>
      'public.project_site_gate_' +
      operation +
      '(' +
      [
        org,
        project,
        value.kind,
        value.description,
        value.notes,
        value.submission,
      ]
        .map(literal)
        .join(',') +
      ')';
    const counts = (value) =>
      JSON.parse(
        run(
          'select jsonb_build_array(' +
            '(select count(*) from private.site_gate where project_id=' +
            literal(project) +
            ' and description=' +
            literal(value.description.trim()) +
            '),' +
            '(select count(*) from private.project_site_gate_receipts where organization_id=' +
            literal(org) +
            ' and actor_id=' +
            literal(actor) +
            ' and submission_id=' +
            literal(value.submission) +
            '),' +
            '(select count(*) from private.site_events e join private.site_gate g on g.id=e.record_id where e.project_id=' +
            literal(project) +
            ' and g.description=' +
            literal(value.description.trim()) +
            " and e.action='gate.visitor'))",
        ),
      );

    const first = request('Concurrent equal gate entry');
    const a = session('select ' + call('commit', first), database + '_a', true);
    await a.ready();
    const b = session('select ' + call('commit', first), database + '_b');
    await waiting(database + '_b');
    assert.equal(
      run(
        auth(
          'select coalesce(' +
            call('receipt_read', first) +
            "::text,'unknown')",
        ),
      ),
      'unknown',
    );
    assert.deepEqual(counts(first), [0, 0, 0]);
    passed('in-flight gate lookup is nonblocking unknown and writes nothing');
    a.finish('commit');
    const [aResult, bResult] = await Promise.all([a.done, b.done]);
    assert.equal(aResult.code, 0, aResult.error);
    assert.equal(bResult.code, 0, bResult.error);
    assert.deepEqual(receipt(aResult.output), receipt(bResult.output));
    assert.deepEqual(counts(first), [1, 1, 1]);
    passed(
      'concurrent equal gate submissions create one entry audit and receipt',
    );

    const rollback = request('Rollback waiter gate entry');
    const c = session(
      'select ' + call('commit', rollback),
      database + '_c',
      true,
    );
    await c.ready();
    const d = session('select ' + call('commit', rollback), database + '_d');
    await waiting(database + '_d');
    c.finish('rollback');
    const [cResult, dResult] = await Promise.all([c.done, d.done]);
    assert.equal(cResult.code, 0, cResult.error);
    assert.equal(dResult.code, 0, dResult.error);
    assert.notEqual(receipt(cResult.output).id, receipt(dResult.output).id);
    assert.deepEqual(counts(rollback), [1, 1, 1]);
    passed('rolled-back gate claim allows its waiter to append exactly once');

    const collision = request('Changed payload gate collision');
    const e = session(
      'select ' + call('commit', collision),
      database + '_e',
      true,
    );
    await e.ready();
    const f = session(
      'select ' + call('commit', { ...collision, notes: 'Different notes' }),
      database + '_f',
    );
    await waiting(database + '_f');
    e.finish('commit');
    const [eResult, fResult] = await Promise.all([e.done, f.done]);
    assert.equal(eResult.code, 0, eResult.error);
    assert.notEqual(fResult.code, 0);
    assert.match(fResult.error, /different gate entry/);
    assert.deepEqual(counts(collision), [1, 1, 1]);
    assert.deepEqual(
      receipt(run(auth('select ' + call('receipt_read', collision)))),
      receipt(eResult.output),
    );
    passed(
      'concurrent changed gate payload cannot replace the original receipt',
    );

    const staff = run(
      auth(
        `select public.company_employee_save('${org}', '{"name":"Test Worker","role":"Supervisor","department":"Site Team","salaryType":"monthly","status":"active","city":"Hyderabad","phone":"","email":"","address":"","workLocation":"","dateOfBirth":"","joiningDate":"","emergencyName":"","emergencyPhone":""}'::jsonb)`,
      ),
    );
    assert.match(staff, /^[0-9a-f-]{36}$/i);
    const mark = (status, replace = false) =>
      `select public.company_employee_attendance_commit('${org}','${staff}',current_date,'${status}','Test shift',${replace})`;
    const writer = session(mark('present', true), database + '_web', true);
    await writer.ready();
    const phone = session(mark('absent'), database + '_phone');
    await waiting(database + '_phone');
    writer.finish('commit');
    const saved = await writer.done;
    const conflict = await phone.done;
    assert.equal(saved.code, 0, saved.error);
    assert.equal(conflict.code, 0, conflict.error);
    assert.equal(conflict.output, 'f');
    assert.equal(run(auth(mark('present'))), 't');
    assert.equal(run(auth(mark('absent', true))), 't');
    assert.equal(run(auth(mark('present'))), 'f');
    passed('attendance conflict, identical replay and website correction');
  } finally {
    for (const state of children) state.child.kill();
    assert.match(database, /^gate_receipts_[a-f0-9]{32}$/);
    run('drop database if exists "' + database + '" with (force)', base);
  }
}
