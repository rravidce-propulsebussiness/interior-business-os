import test from 'node:test';
import assert from 'node:assert/strict';
import {
  selectedTestFiles,
  shellCommands,
  uncollectedNamedFiles,
  vitestInvocations,
  workflowRunScripts,
} from './check-vitest-collection.mjs';

const workflow = `jobs:
  verify:
    steps:
      - run: pnpm install --frozen-lockfile
      - run: pnpm db:verify && pnpm exec vitest run packages/a/src/db.test.ts
        env:
          TEST_DATABASE_URL: postgresql://postgres@127.0.0.1:5432/test
      - name: Folded list
        run: >-
          pnpm exec vitest run
          apps/web/src/one.test.ts
          apps/web/src/two.test.ts
      - name: Literal script
        run: |
          echo "vitest run not-a-filter.test.ts"
          pnpm exec prettier --check vitest.config.ts
          npx vitest run apps/web/src/boq- # every BOQ suite
`;

test('reads plain, folded and literal run scripts with their lines', () => {
  assert.deepEqual(workflowRunScripts(workflow), [
    { line: 4, script: 'pnpm install --frozen-lockfile' },
    {
      line: 5,
      script:
        'pnpm db:verify && pnpm exec vitest run packages/a/src/db.test.ts',
    },
    {
      line: 9,
      script:
        'pnpm exec vitest run apps/web/src/one.test.ts apps/web/src/two.test.ts',
    },
    {
      line: 14,
      script:
        'echo "vitest run not-a-filter.test.ts"\n' +
        'pnpm exec prettier --check vitest.config.ts\n' +
        'npx vitest run apps/web/src/boq- # every BOQ suite',
    },
  ]);
});

test('splits shell commands on operators and keeps quoted words whole', () => {
  assert.deepEqual(shellCommands("a 'b c' && d \\\n e; f | g # h\ni"), [
    ['a', 'b c'],
    ['d', 'e'],
    ['f'],
    ['g'],
    ['i'],
  ]);
});

test('finds vitest filters but not quoted text, options or config files', () => {
  const scripts = workflowRunScripts(workflow).map(({ script }) => script);
  assert.deepEqual(scripts.map(vitestInvocations), [
    [],
    [{ filters: ['packages/a/src/db.test.ts'], unsupported: [] }],
    [
      {
        filters: ['apps/web/src/one.test.ts', 'apps/web/src/two.test.ts'],
        unsupported: [],
      },
    ],
    [{ filters: ['apps/web/src/boq-'], unsupported: [] }],
  ]);
  assert.deepEqual(
    vitestInvocations(
      'vitest run -t "saves a quote" --reporter dot a.test.ts --config x.ts',
    ),
    [{ filters: ['a.test.ts'], unsupported: ['--config'] }],
  );
  assert.deepEqual(vitestInvocations('vitest related src/a.ts'), []);
});

test('selects test files like vitest: case-insensitive substrings', () => {
  const files = [
    'apps/web/src/boq-labour.test.ts',
    'apps/web/src/boq-wizard.test.tsx',
    'apps/web/src/quote.test.ts',
  ];
  assert.deepEqual(
    selectedTestFiles('apps/web/src/boq-', files),
    files.slice(0, 2),
  );
  assert.deepEqual(
    selectedTestFiles('./apps/web/src/Quote.test.ts:12', files),
    ['apps/web/src/quote.test.ts'],
  );
  assert.deepEqual(selectedTestFiles('apps/web/src/gone.test.ts', files), []);
});

test('reports named files the include list skips and filters that match nothing', () => {
  const { problems, filterCount } = uncollectedNamedFiles(
    [{ path: '.github/workflows/ci.yml', text: workflow }],
    [
      'packages/a/src/db.test.ts',
      'apps/web/src/one.test.ts',
      'apps/web/src/two.test.ts',
      'apps/web/src/boq-labour.test.ts',
    ],
    new Set([
      'packages/a/src/db.test.ts',
      'apps/web/src/one.test.ts',
      'apps/web/src/boq-labour.test.ts',
    ]),
  );
  assert.equal(filterCount, 4);
  assert.deepEqual(problems, [
    '.github/workflows/ci.yml:9: apps/web/src/two.test.ts is named but not collected by the vitest.config.ts include list',
  ]);
  const stale = uncollectedNamedFiles(
    [{ path: 'w.yml', text: '      - run: vitest run gone.test.ts\n' }],
    [],
    new Set(),
  );
  assert.deepEqual(stale.problems, [
    'w.yml:1: "gone.test.ts" matches no test file',
  ]);
});
