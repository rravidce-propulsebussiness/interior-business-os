import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

export function auditAgainst(ref, target, cwd) {
  const [behind, ahead] = git(
    ['rev-list', '--left-right', '--count', `${target}...${ref}`],
    cwd,
  )
    .split(/\s+/)
    .map(Number);
  if (ahead === 0) {
    return {
      behind,
      ahead,
      mergeCommits: 0,
      equivalentPatches: 0,
      uniquePatches: [],
      status: 'contained',
    };
  }
  const mergeCommits = Number(
    git(['rev-list', '--count', '--merges', `${target}..${ref}`], cwd),
  );
  const lines = git(['cherry', target, ref], cwd).split('\n').filter(Boolean);
  const uniquePatches = lines
    .filter((line) => line.startsWith('+ '))
    .map((line) => line.slice(2));
  const equivalentPatches = lines.filter((line) =>
    line.startsWith('- '),
  ).length;
  if (uniquePatches.length + equivalentPatches + mergeCommits !== ahead) {
    return {
      behind,
      ahead,
      mergeCommits,
      equivalentPatches,
      uniquePatches,
      status: 'manual-review',
    };
  }
  return {
    behind,
    ahead,
    mergeCommits,
    equivalentPatches,
    uniquePatches,
    status:
      uniquePatches.length === 0 && mergeCommits === 0
        ? 'patch-equivalent-candidate'
        : 'unmerged-or-merge-review',
  };
}

export function inventory(cwd) {
  const main = git(['rev-parse', '--verify', 'refs/remotes/origin/main'], cwd);
  const v3 = git(
    ['rev-parse', '--verify', 'refs/remotes/origin/business-os-v3'],
    cwd,
  );
  const refs = git(
    [
      'for-each-ref',
      '--format=%(refname)%09%(objectname)%09%(symref)',
      'refs/remotes/origin',
    ],
    cwd,
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
    .filter(([, , symref]) => !symref);
  return {
    main,
    v3,
    branches: refs.map(([ref, sha], index) => {
      if (index % 50 === 0)
        process.stderr.write(`Audited ${index}/${refs.length} refs\n`);
      const branch = ref.slice('refs/remotes/origin/'.length);
      return {
        branch,
        sha,
        againstMain: auditAgainst(sha, main, cwd),
        againstV3: auditAgainst(sha, v3, cwd),
        disposition: 'hold-pending-deployment-and-recovery-verification',
      };
    }),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (
    git(['rev-parse', '--is-shallow-repository'], process.cwd()) !== 'false'
  ) {
    throw new Error('Full Git history is required');
  }
  process.stdout.write(
    `${JSON.stringify(inventory(process.cwd()), null, 2)}\n`,
  );
}
