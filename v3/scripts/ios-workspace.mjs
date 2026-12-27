import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';

const entries = readdirSync('apps/universal/ios').filter(
  (name) => name.endsWith('.xcworkspace') && name !== 'Pods.xcworkspace',
);
assert.equal(entries.length, 1, 'Expected one generated application workspace');
const name = entries[0];
assert.ok(
  /^[A-Za-z0-9_-]+\.xcworkspace$/.test(name),
  'Unexpected generated workspace name',
);
const workspace = `apps/universal/ios/${name}`;
const scheme = name.replace(/\.xcworkspace$/, '');
const list = JSON.parse(
  execFileSync('xcodebuild', ['-list', '-json', '-workspace', workspace], {
    encoding: 'utf8',
  }),
);
assert.ok(
  list.workspace?.schemes?.includes(scheme),
  'Generated application scheme missing',
);
mkdirSync('.tools/v3-ci', { recursive: true });
// Both values are constrained above before becoming a shell assignment.
writeFileSync(
  '.tools/v3-ci/ios-workspace.env',
  `V3_IOS_WORKSPACE='${workspace}'\nV3_IOS_SCHEME='${scheme}'\n`,
);
console.log(
  JSON.stringify({ workspace, scheme, productionSigningVerified: false }),
);
