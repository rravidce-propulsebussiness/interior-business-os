import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyNativeReleaseGates } from './native-release-gates.mjs';

const head = 'a'.repeat(40);
const files = [
  ['android-build.yml', ['Android integration formatting', 'android']],
  [
    'android-hybrid-check.yml',
    ['sync', 'Emulator encrypted storage and in-place upgrades'],
  ],
  ['ci.yml', ['verify', 'ERP permissions and wildcard regression']],
  ['client-app-check.yml', ['business-app']],
  ['boq-cost-integrity.yml', ['verify-boq']],
  ['whatsapp-calling-check.yml', ['calls']],
  ['whatsapp-broadcast-check.yml', ['targeted']],
];
const prefix = '.github/workflows/';

function pages(key, values, count = values.length) {
  return [{ total_count: count, [key]: values }];
}

function fixture() {
  const runs = files.map(([file], index) => ({
    id: 100 + index,
    path: prefix + file,
    head_sha: head,
    event: 'pull_request',
    run_number: 50 + index,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
  }));
  const jobs = new Map(
    files.map(([, names], index) => [
      runs[index].id,
      names.map((name, n) => ({
        id: 1_000 + index * 10 + n,
        name,
        head_sha: head,
        run_id: runs[index].id,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
      })),
    ]),
  );
  const requests = [];
  const read = (path) => {
    requests.push(path);
    if (path.includes('?head_sha=')) return pages('workflow_runs', runs);
    const match = /\/runs\/(\d+)\/attempts\/(\d+)\/jobs\?per_page=100$/.exec(
      path,
    );
    assert.ok(match, 'Only exact workflow attempt jobs may be requested');
    return pages('jobs', jobs.get(Number(match[1])));
  };
  return { runs, jobs, requests, read };
}

test('all seven latest same-commit workflows and their jobs must pass', () => {
  const f = fixture();
  const result = verifyNativeReleaseGates(head, 100, f.read);
  assert.deepEqual(result, {
    head,
    runs: files.map(([file], index) => ({
      path: prefix + file,
      id: 100 + index,
      attempt: 1,
    })),
  });
  assert.equal(f.requests.length, 9);
  assert.equal(f.requests[0], f.requests.at(-1));
});

test('APK success alone cannot authorize publication', () => {
  const f = fixture();
  f.runs.splice(1);
  assert.throws(
    () => verifyNativeReleaseGates(head, 100, f.read),
    /android-hybrid-check/,
  );
});

test('every required workflow must be present on this exact PR commit', () => {
  for (let index = 0; index < files.length; index++) {
    for (const replacement of [
      { head_sha: 'b'.repeat(40) },
      { event: 'push' },
      { path: '.github/workflows/unrelated.yml' },
    ]) {
      const f = fixture();
      Object.assign(f.runs[index], replacement);
      assert.throws(() => verifyNativeReleaseGates(head, 100, f.read));
    }
  }
});

test('a newer failed, cancelled or incomplete workflow overrides older success', () => {
  for (const state of [
    { status: 'completed', conclusion: 'failure' },
    { status: 'completed', conclusion: 'cancelled' },
    { status: 'completed', conclusion: 'timed_out' },
    { status: 'completed', conclusion: 'skipped' },
    { status: 'completed', conclusion: 'neutral' },
    { status: 'in_progress', conclusion: null },
    { status: 'queued', conclusion: null },
  ]) {
    const f = fixture();
    f.runs.push({ ...f.runs[2], id: 200, run_number: 100, ...state });
    assert.throws(() => verifyNativeReleaseGates(head, 100, f.read), /ci\.yml/);
  }
});

test('a later successful APK run does not authorize an older selected artifact', () => {
  const f = fixture();
  f.runs.push({ ...f.runs[0], id: 200, run_number: 100 });
  assert.throws(
    () => verifyNativeReleaseGates(head, 100, f.read),
    /artifact is not from the latest/,
  );
});

test('an earlier failed run does not invalidate a later successful exact attempt', () => {
  const f = fixture();
  f.runs.push({
    ...f.runs[2],
    id: 90,
    run_number: 1,
    conclusion: 'failure',
  });
  assert.equal(verifyNativeReleaseGates(head, 100, f.read).runs.length, 7);
});

test('all designated jobs must execute successfully, including emulator upgrades', () => {
  for (const run of fixture().runs) {
    for (let index = 0; index < fixture().jobs.get(run.id).length; index++) {
      for (const state of [
        { status: 'completed', conclusion: 'skipped' },
        { status: 'completed', conclusion: 'failure' },
        { status: 'in_progress', conclusion: null },
      ]) {
        const f = fixture();
        Object.assign(f.jobs.get(run.id)[index], state);
        assert.throws(
          () => verifyNativeReleaseGates(head, 100, f.read),
          /Release job is not successful/,
        );
      }
    }
  }
  const f = fixture();
  f.jobs.get(101).pop();
  assert.throws(
    () => verifyNativeReleaseGates(head, 100, f.read),
    /Emulator encrypted storage and in-place upgrades/,
  );
});

test('a success from another job identity, commit or attempt is not evidence', () => {
  for (const changed of [
    { run_id: 999 },
    { head_sha: 'b'.repeat(40) },
    { run_attempt: 2 },
    { name: 'unrelated' },
  ]) {
    const f = fixture();
    Object.assign(f.jobs.get(101)[1], changed);
    assert.throws(
      () => verifyNativeReleaseGates(head, 100, f.read),
      /Release job is not successful/,
    );
  }
});

test('reruns check the successful current attempt instead of stale jobs', () => {
  const f = fixture();
  f.runs[1].run_attempt = 3;
  for (const job of f.jobs.get(101)) job.run_attempt = 3;
  assert.equal(verifyNativeReleaseGates(head, 100, f.read).runs[1].attempt, 3);
  assert.ok(f.requests.some((path) => path.includes('/101/attempts/3/jobs')));
  f.jobs.get(101)[1].run_attempt = 1;
  assert.throws(() => verifyNativeReleaseGates(head, 100, f.read));
});

test('a rerun or new attempt during job verification blocks publication', () => {
  for (const change of ['failed', 'pending', 'new-attempt', 'new-run']) {
    const f = fixture();
    let reads = 0;
    assert.throws(() =>
      verifyNativeReleaseGates(head, 100, (path) => {
        if (path.includes('?head_sha=') && ++reads === 2) {
          if (change === 'failed') f.runs[2].conclusion = 'failure';
          if (change === 'pending') f.runs[2].status = 'queued';
          if (change === 'new-attempt') f.runs[2].run_attempt++;
          if (change === 'new-run')
            f.runs.push({ ...f.runs[2], id: 200, run_number: 100 });
        }
        return f.read(path);
      }),
    );
  }
});

test('complete pagination is required and all pages participate in selection', () => {
  const f = fixture();
  const result = verifyNativeReleaseGates(head, 100, (path) => {
    const [page] = f.read(path);
    const key = 'workflow_runs' in page ? 'workflow_runs' : 'jobs';
    return [
      { ...page, [key]: page[key].slice(0, 1) },
      { ...page, [key]: page[key].slice(1) },
    ];
  });
  assert.equal(result.runs.length, 7);
  for (const incomplete of [
    [],
    [{}],
    pages('workflow_runs', f.runs, f.runs.length + 1),
    [
      { total_count: 7, workflow_runs: f.runs.slice(0, 1) },
      { total_count: 8, workflow_runs: f.runs.slice(1) },
    ],
  ])
    assert.throws(() => verifyNativeReleaseGates(head, 100, () => incomplete));
});

test('duplicate runs and ambiguous required jobs fail closed', () => {
  const duplicatedRun = fixture();
  duplicatedRun.runs.push({ ...duplicatedRun.runs[0] });
  assert.throws(() => verifyNativeReleaseGates(head, 100, duplicatedRun.read));
  const duplicatedJob = fixture();
  duplicatedJob.jobs.get(101).push({
    ...duplicatedJob.jobs.get(101)[1],
    id: 9000,
  });
  assert.throws(() => verifyNativeReleaseGates(head, 100, duplicatedJob.read));
});

test('malformed identities are rejected before API use', () => {
  const f = fixture();
  for (const value of ['', 'main', 'A'.repeat(40), `${head}\nextra`])
    assert.throws(() => verifyNativeReleaseGates(value, 100, f.read));
  for (const value of [0, -1, '100', 1.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => verifyNativeReleaseGates(head, value, f.read));
  assert.equal(f.requests.length, 0);
  for (const field of ['id', 'run_number', 'run_attempt']) {
    const invalid = fixture();
    invalid.runs[0][field] = 0;
    assert.throws(() => verifyNativeReleaseGates(head, 100, invalid.read));
  }
});

test('publisher checks every gate before artifact use and again before release creation', () => {
  const workflow = readFileSync(
    new URL('../../../.github/workflows/native-release.yml', import.meta.url),
    'utf8',
  );
  const first = workflow.indexOf(
    'node apps/android-app/checks/native-release-gates.mjs "$build" "$run"',
  );
  const second = workflow.indexOf(
    'node apps/android-app/checks/native-release-gates.mjs "$TESTED_SHA" "$APK_RUN_ID"',
  );
  assert.ok(first >= 0 && first < workflow.indexOf('gh run download'));
  assert.ok(second > first && second < workflow.indexOf('gh release create'));
  assert.match(workflow, /branches\/main.*\$SOURCE_SHA/);
});
