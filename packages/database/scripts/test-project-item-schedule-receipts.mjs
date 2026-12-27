import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { assertLocalTestDatabase } from '../../../scripts/local-test-target.ts';
import { file, psql } from './postgres.mjs';

if (!process.argv.includes('--concurrency')) {
  console.log(psql(['-f', file('tests/project-item-schedule-receipts.sql')]));
} else {
  // Separate sessions must see committed fixtures. Follow the existing
  // operations-concurrency test: initialize a new, generated LOCAL database,
  // never commit the accepted-contract fixture into the shared test database.
  const base = assertLocalTestDatabase(process.env.TEST_DATABASE_URL ?? '');
  const database = 'schedule_receipts_' + randomUUID().replaceAll('-', '');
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
    `begin;set local statement_timeout='25s';` +
    `set local request.jwt.claim.sub='${actor}';set local role authenticated;`;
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
    child.stdin.write(`set application_name=${literal(name)};${begin}${sql};`);
    if (hold) child.stdin.write(`select ${literal(marker)};\n`);
    else child.stdin.end('commit;\n');
    return {
      done,
      async ready() {
        await until(() => {
          if (state.closed)
            throw new Error(
              state.error || 'Session closed before its held transaction',
            );
          return state.output.split(/\r?\n/).includes(marker);
        }, 'first writer completes while its transaction remains open');
      },
      finish: (command) => child.stdin.end(command + ';\n'),
    };
  }
  async function waiting(name) {
    await until(
      () =>
        run(
          `select count(*) from pg_stat_activity where datname=${literal(database)} and application_name=${literal(name)} and wait_event_type='Lock'`,
        ) === '1',
      'competing request waits on the same uncommitted receipt',
    );
  }
  const passed = (label) => console.log('PASS: ' + label);

  run(`create database "${database}"`, base);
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
      file('tests/project-item-schedule-receipt-fixture.sql'),
      '-c',
      'commit;',
    ]);
    const project = run(
      `select id from public.projects where organization_id='${org}' and code='demo-3bhk'`,
    );
    const foundation = run(
      `select id from private.construction_project_stages where project_id=${literal(project)} and instance_code='FOUNDATION'`,
    );
    const design = run(
      `select id from private.construction_project_stages where project_id=${literal(project)} and instance_code='DESIGN'`,
    );
    for (const id of [project, foundation, design])
      assert.match(id, /^[0-9a-f-]{36}$/i);
    const request = (stage, index, title) => ({
      project,
      stage,
      kind: 'work',
      index,
      title,
      start: '2027-02-01',
      finish: '2027-02-03',
      note: '  Concurrent original note  ',
      version: 0,
      submission: randomUUID(),
    });
    const expression = (operation, value) => {
      assert.ok(['commit', 'receipt_read'].includes(operation));
      return (
        `public.project_stage_item_schedule_${operation}(` +
        [
          org,
          value.project,
          value.stage,
          value.kind,
          value.index,
          value.title,
          value.start,
          value.finish,
          value.note,
          value.version,
          value.submission,
        ]
          .map(literal)
          .join(',') +
        ')'
      );
    };
    const receipt = (value) =>
      JSON.parse(run(auth('select ' + expression('receipt_read', value))));
    const counts = (value) =>
      JSON.parse(
        run(`select jsonb_build_object(
      'receipts',(select count(*) from private.project_stage_item_schedule_receipts where organization_id='${org}' and actor_id='${actor}' and submission_id=${literal(value.submission)}),
      'history',(select count(*) from private.project_stage_item_schedule_history where stage_id=${literal(value.stage)} and item_kind='work' and item_index=${value.index}),
      'version',(select version from private.project_stage_item_schedule where stage_id=${literal(value.stage)} and item_kind='work' and item_index=${value.index}))`),
      );

    const equal = request(foundation, 0, 'Reinforcement and concrete work');
    const first = session(
      'select ' + expression('commit', equal),
      'schedule_receipt_equal_first',
      true,
    );
    await first.ready();
    assert.equal(
      run(auth('select ' + expression('receipt_read', equal) + ' is null')),
      't',
    );
    assert.deepEqual(counts(equal), { receipts: 0, history: 0, version: null });
    passed(
      'in-flight receipt lookup is nonblocking unknown and performs no mutation',
    );
    const second = session(
      'select ' + expression('commit', equal),
      'schedule_receipt_equal_second',
    );
    await waiting('schedule_receipt_equal_second');
    first.finish('commit');
    const equalResults = await Promise.all([first.done, second.done]);
    for (const result of equalResults)
      assert.equal(result.code, 0, result.error);
    assert.deepEqual(JSON.parse(equalResults[1].output), {
      saved: true,
      version: 1,
    });
    assert.deepEqual(receipt(equal), { saved: true, version: 1 });
    assert.deepEqual(counts(equal), { receipts: 1, history: 1, version: 1 });
    passed(
      'concurrent identical submissions produce one canonical write and one original receipt',
    );

    const rolledBack = request(design, 0, 'Prepare architectural design');
    const abandoned = session(
      'select ' + expression('commit', rolledBack),
      'schedule_receipt_rollback_first',
      true,
    );
    await abandoned.ready();
    const survivor = session(
      'select ' + expression('commit', rolledBack),
      'schedule_receipt_rollback_second',
    );
    await waiting('schedule_receipt_rollback_second');
    abandoned.finish('rollback');
    const rollbackResults = await Promise.all([abandoned.done, survivor.done]);
    for (const result of rollbackResults)
      assert.equal(result.code, 0, result.error);
    assert.deepEqual(receipt(rolledBack), { saved: true, version: 1 });
    assert.deepEqual(counts(rolledBack), {
      receipts: 1,
      history: 1,
      version: 1,
    });
    passed('rolled-back claim lets its identical waiter commit exactly once');

    const changed = request(design, 1, 'Confirm current drawings');
    const original = session(
      'select ' + expression('commit', changed),
      'schedule_receipt_changed_first',
      true,
    );
    await original.ready();
    const collision = session(
      'select ' +
        expression('commit', { ...changed, note: 'Different request' }),
      'schedule_receipt_changed_second',
    );
    await waiting('schedule_receipt_changed_second');
    original.finish('commit');
    const [accepted, rejected] = await Promise.all([
      original.done,
      collision.done,
    ]);
    assert.equal(accepted.code, 0, accepted.error);
    assert.notEqual(rejected.code, 0);
    assert.match(
      rejected.error,
      /Planning submission already belongs to another request/,
    );
    assert.deepEqual(receipt(changed), { saved: true, version: 1 });
    assert.deepEqual(counts(changed), { receipts: 1, history: 1, version: 1 });
    passed(
      'concurrent changed-payload collision preserves the original write and receipt',
    );
  } finally {
    for (const { child } of children) child.kill('SIGTERM');
    if (!/^schedule_receipts_[a-f0-9]{32}$/.test(database))
      throw new Error('Unexpected generated receipt test database');
    run(`drop database "${database}" with(force)`, base);
  }
}
