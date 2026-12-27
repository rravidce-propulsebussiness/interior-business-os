import { readFileSync } from 'node:fs';
import { file, psql } from './postgres.mjs';

// Reuse the canonical accepted-contract fixture in its disposable transaction.
// Do not alter the independent milestone/Operations regression suite.
const fixture = readFileSync(file('tests/execution.sql'), 'utf8');
if (!/rollback;\s*$/i.test(fixture))
  throw new Error('Execution fixture boundary changed');
const suite = readFileSync(file('tests/operations-task-note.sql'), 'utf8');
if (!/rollback;\s*$/i.test(suite))
  throw new Error('Task-note regression must roll back its fixture');
console.log(psql([], fixture.replace(/rollback;\s*$/i, '') + '\n' + suite));
