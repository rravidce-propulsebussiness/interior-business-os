import { readFileSync } from 'node:fs';
import { file, psql } from './postgres.mjs';

// Reuse the canonical accepted-contract fixture without altering the separate
// milestone and task-note regression transactions.
const fixture = readFileSync(file('tests/execution.sql'), 'utf8');
if (!/rollback;\s*$/i.test(fixture))
  throw new Error('Execution fixture boundary changed');
const suite = readFileSync(file('tests/operations-task-progress.sql'), 'utf8');
if (!/rollback;\s*$/i.test(suite))
  throw new Error('Task-progress regression must roll back its fixture');
console.log(psql([], fixture.replace(/rollback;\s*$/i, '') + '\n' + suite));
