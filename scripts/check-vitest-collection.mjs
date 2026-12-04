// Fails when a workflow `vitest run` step names a test file that the root
// vitest.config.ts does not collect. Vitest intersects CLI filters with the
// `include` list, so such a file is skipped silently and the step still
// passes as long as any other named file runs.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
// Options whose value is the next argument, so it is not read as a filter.
const VALUE_OPTIONS = new Set([
  '-t',
  '--testNamePattern',
  '--reporter',
  '--outputFile',
  '--environment',
  '--pool',
  '--shard',
  '--exclude',
  '--maxWorkers',
  '--testTimeout',
  '--hookTimeout',
  '--bail',
  '--retry',
  '--mode',
]);
// These select another config or project, which this check does not model.
const CONFIG_OPTIONS = new Set([
  '-c',
  '--config',
  '-r',
  '--root',
  '--dir',
  '--project',
]);

/** The `run:` scripts of a GitHub Actions workflow, with their line numbers. */
export function workflowRunScripts(text) {
  const lines = text.split(/\r?\n/);
  const indent = (line) => line.length - line.trimStart().length;
  const scripts = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^(\s*)(-\s+)?run:(?:\s+(.*))?$/.exec(lines[i]);
    if (!match) continue;
    const keyColumn = match[1].length + (match[2]?.length ?? 0);
    const value = (match[3] ?? '').trim();
    const body = [];
    let next = i + 1;
    while (
      next < lines.length &&
      (!lines[next].trim() || indent(lines[next]) > keyColumn)
    )
      body.push(lines[next++]);
    while (body.length && !body.at(-1).trim()) body.pop();
    const header = /^([>|])[0-9]?[+-]?[0-9]?\s*(#.*)?$/.exec(value);
    let script;
    if (header) {
      const contentIndent = Math.min(
        ...body.filter((line) => line.trim()).map(indent),
      );
      const content = body.map((line) => line.slice(contentIndent));
      // Folded scalars join lines with spaces; literal ones keep newlines.
      script =
        header[1] === '>'
          ? content.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ')
          : content.join('\n');
    } else {
      script = [value, ...body.map((line) => line.trim())]
        .filter(Boolean)
        .join(' ');
      const quoted = /^(['"])(.*)\1$/s.exec(script);
      if (quoted)
        script =
          quoted[1] === "'" ? quoted[2].replaceAll("''", "'") : quoted[2];
    }
    scripts.push({ line: i + 1, script });
    i = next - 1;
  }
  return scripts;
}

/** Splits a shell script into simple commands, each a list of words. */
export function shellCommands(script) {
  const commands = [[]];
  let word = '';
  let inWord = false;
  let quote = null;
  const endWord = () => {
    if (inWord) commands.at(-1).push(word);
    word = '';
    inWord = false;
  };
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    if (quote) {
      if (c === quote) quote = null;
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === '\\') {
      if (script[i + 1] !== '\n') {
        word += script[i + 1] ?? '';
        inWord = true;
      }
      i++;
    } else if (c === '#' && !inWord) {
      while (i + 1 < script.length && script[i + 1] !== '\n') i++;
    } else if (c === ' ' || c === '\t') {
      endWord();
    } else if ('\n;&|'.includes(c)) {
      endWord();
      if (commands.at(-1).length) commands.push([]);
    } else {
      word += c;
      inWord = true;
    }
  }
  endWord();
  return commands.filter((command) => command.length);
}

/** Every vitest invocation in a shell script, with its CLI file filters. */
export function vitestInvocations(script) {
  const invocations = [];
  for (const words of shellCommands(script)) {
    const start = words.findIndex(
      (word) => word === 'vitest' || word.endsWith('/vitest'),
    );
    if (start === -1) continue;
    let rest = words.slice(start + 1);
    if (['related', 'bench', 'init'].includes(rest[0])) continue;
    if (['run', 'watch', 'dev', 'list'].includes(rest[0])) rest = rest.slice(1);
    const filters = [];
    const unsupported = [];
    for (let i = 0; i < rest.length; i++) {
      const word = rest[i];
      if (!word.startsWith('-')) filters.push(word);
      else if (CONFIG_OPTIONS.has(word.split('=')[0])) {
        unsupported.push(word);
        if (!word.includes('=')) i++;
      } else if (VALUE_OPTIONS.has(word)) i++;
    }
    invocations.push({ filters, unsupported });
  }
  return invocations;
}

/** The test files a CLI filter selects, matched the way vitest matches them. */
export function selectedTestFiles(filter, testFiles) {
  const file = /^(.*):\d+$/.exec(filter)?.[1] ?? filter;
  const normalized = posix.normalize(file.replaceAll('\\', '/'));
  const needles = [file, normalized].map((value) => value.toLowerCase());
  return testFiles.filter((path) =>
    needles.some((needle) => path.toLowerCase().includes(needle)),
  );
}

/** Problems for workflow steps whose named test files are not collected. */
export function uncollectedNamedFiles(workflows, testFiles, collected) {
  const problems = [];
  let filterCount = 0;
  for (const { path, text } of workflows) {
    for (const { line, script } of workflowRunScripts(text)) {
      for (const { filters, unsupported } of vitestInvocations(script)) {
        const where = `${path}:${line}`;
        for (const option of unsupported)
          problems.push(
            `${where}: vitest ${option} is not modelled by this check; extend scripts/check-vitest-collection.mjs`,
          );
        for (const filter of filters) {
          filterCount++;
          const selected = selectedTestFiles(filter, testFiles);
          if (!selected.length)
            problems.push(`${where}: "${filter}" matches no test file`);
          for (const file of selected)
            if (!collected.has(file))
              problems.push(
                `${where}: ${file} is named but not collected by the vitest.config.ts include list`,
              );
        }
      }
    }
  }
  return { problems, filterCount };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const workflowDir = join(root, '.github', 'workflows');
  const workflows = readdirSync(workflowDir)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => ({
      path: `.github/workflows/${name}`,
      text: readFileSync(join(workflowDir, name), 'utf8'),
    }));
  const testFiles = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter((path) => TEST_FILE.test(path));
  const vitestPackage = createRequire(import.meta.url).resolve(
    'vitest/package.json',
  );
  const vitestBin = join(
    dirname(vitestPackage),
    JSON.parse(readFileSync(vitestPackage, 'utf8')).bin.vitest,
  );
  const listed = execFileSync(
    process.execPath,
    [vitestBin, 'list', '--filesOnly', '--json'],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const collected = new Set(
    JSON.parse(listed).map(({ file }) =>
      relative(root, file).replaceAll('\\', '/'),
    ),
  );
  const { problems, filterCount } = uncollectedNamedFiles(
    workflows,
    testFiles,
    collected,
  );
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error(
      `\n${problems.length} problem(s). Add each file to the include list in vitest.config.ts, or remove it from the workflow step.`,
    );
    process.exit(1);
  }
  console.log(
    `Checked ${filterCount} vitest file filters in ${workflows.length} workflows: every named test file is collected.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
