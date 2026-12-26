import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { auditAgainst, inventory } from './audit-refs.mjs';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'v3-refs-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Synthetic fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  function commit(file, content, message) {
    writeFileSync(join(cwd, file), content);
    git('add', file);
    git('commit', '-m', message);
    return git('rev-parse', 'HEAD');
  }
  const base = commit('base.txt', 'base\n', 'base');
  const main = commit('same.txt', 'same\n', 'main equivalent');
  git('checkout', '-b', 'equivalent', base);
  const equivalent = commit('same.txt', 'same\n', 'other message');
  git('checkout', '-b', 'unique', base);
  const unique = commit('unique.txt', 'unique\n', 'unique');
  git('update-ref', 'refs/remotes/origin/main', main);
  git('update-ref', 'refs/remotes/origin/business-os-v3', main);
  git('update-ref', 'refs/remotes/origin/equivalent', equivalent);
  git('update-ref', 'refs/remotes/origin/unique', unique);
  git('update-ref', 'refs/remotes/origin/old', base);
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  return { cwd, base, main, equivalent, unique };
}

test('ancestor is contained, cherry-picked equivalent is not unique, and real changes are held', (t) => {
  const { cwd, base, main, equivalent, unique } = fixture(t);
  assert.equal(auditAgainst(base, main, cwd).status, 'contained');
  const same = auditAgainst(equivalent, main, cwd);
  assert.equal(same.status, 'patch-equivalent-candidate');
  assert.equal(same.equivalentPatches, 1);
  assert.deepEqual(auditAgainst(unique, main, cwd).uniquePatches, [unique]);
});

test('inventory enumerates all remote refs except symbolic HEAD, never authorizes deletion', (t) => {
  const { cwd, main } = fixture(t);
  const result = inventory(cwd);
  assert.equal(result.main, main);
  assert.equal(result.branches.length, 5);
  assert.ok(
    result.branches.every((branch) => branch.disposition.startsWith('hold-')),
  );
});
