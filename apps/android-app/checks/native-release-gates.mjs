import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const repository = 'rravidce-propulsebussiness/interior-business-os';
const prefix = '.github/workflows/';
const required = [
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

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

// gh --paginate --slurp supplies every API page. An incomplete or changing
// page set cannot prove that there is no newer failed run or omitted job.
function rows(pages, key) {
  if (!Array.isArray(pages) || pages.length === 0)
    throw new Error('Missing release evidence pages');
  const total = pages[0]?.total_count;
  if (!Number.isSafeInteger(total) || total < 0)
    throw new Error('Invalid release evidence count');
  const result = [];
  const ids = new Set();
  for (const page of pages) {
    if (page?.total_count !== total || !Array.isArray(page[key]))
      throw new Error('Incomplete release evidence pages');
    for (const row of page[key]) {
      if (!positiveInteger(row?.id) || ids.has(row.id))
        throw new Error('Ambiguous release evidence');
      ids.add(row.id);
      result.push(row);
    }
  }
  if (result.length !== total)
    throw new Error('Incomplete release evidence pages');
  return result;
}

function selectRuns(head, artifactRun, pages) {
  const runs = rows(pages, 'workflow_runs');
  return required.map(([file, jobs]) => {
    const path = prefix + file;
    const candidates = runs.filter(
      (run) =>
        run.path === path &&
        run.head_sha === head &&
        run.event === 'pull_request',
    );
    for (const run of candidates) {
      if (!positiveInteger(run.run_number) || !positiveInteger(run.run_attempt))
        throw new Error(`Invalid release workflow identity: ${path}`);
    }
    // A rerun updates the attempt of its existing run. A fresh workflow run
    // has a later run number; an earlier green result cannot hide it.
    const latest = candidates.sort(
      (a, b) => b.run_number - a.run_number || b.id - a.id,
    )[0];
    if (
      !latest ||
      latest.status !== 'completed' ||
      latest.conclusion !== 'success'
    )
      throw new Error(`Release workflow is not successful: ${path}`);
    if (file === 'android-build.yml' && latest.id !== artifactRun)
      throw new Error('APK artifact is not from the latest verified run');
    return { path, id: latest.id, attempt: latest.run_attempt, jobs };
  });
}

/** Check live GitHub evidence. The injected reader keeps tests off the network. */
export function verifyNativeReleaseGates(head, artifactRun, readApi) {
  if (!/^[0-9a-f]{40}$/.test(head) || !positiveInteger(artifactRun))
    throw new Error('Invalid release evidence target');
  const api = `repos/${repository}/actions/runs`;
  const query = `${api}?head_sha=${head}&event=pull_request&per_page=100`;
  const selected = selectRuns(head, artifactRun, readApi(query));
  for (const run of selected) {
    const jobs = rows(
      readApi(`${api}/${run.id}/attempts/${run.attempt}/jobs?per_page=100`),
      'jobs',
    );
    for (const name of run.jobs) {
      const matches = jobs.filter((job) => job.name === name);
      const job = matches[0];
      if (
        matches.length !== 1 ||
        job.run_id !== run.id ||
        job.run_attempt !== run.attempt ||
        job.head_sha !== head ||
        job.status !== 'completed' ||
        job.conclusion !== 'success'
      )
        throw new Error(`Release job is not successful: ${run.path}: ${name}`);
    }
  }
  // Do not accept an attempt that was rerun, cancelled or superseded while
  // its jobs were being checked. The publisher repeats this entire check.
  const current = selectRuns(head, artifactRun, readApi(query));
  if (JSON.stringify(current) !== JSON.stringify(selected))
    throw new Error('Release workflow evidence changed during verification');
  return {
    head,
    runs: selected.map(({ path, id, attempt }) => ({ path, id, attempt })),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [head, run] = process.argv.slice(2);
  if (
    process.argv.length !== 4 ||
    !/^[1-9][0-9]*$/.test(run ?? '') ||
    process.env.GITHUB_REPOSITORY !== repository
  )
    throw new Error('Usage: native-release-gates.mjs COMMIT_SHA APK_RUN_ID');
  const checked = verifyNativeReleaseGates(head, Number(run), (path) =>
    JSON.parse(
      execFileSync('gh', ['api', '--paginate', '--slurp', path], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'inherit'],
      }),
    ),
  );
  process.stdout.write(JSON.stringify(checked) + '\n');
}
