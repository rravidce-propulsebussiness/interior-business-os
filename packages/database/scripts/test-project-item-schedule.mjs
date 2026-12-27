import { file, psql } from './postgres.mjs';

// The independent suite includes the existing accepted-quotation fixture and
// canonical timeline setup inside its own disposable, rolled-back transaction.
console.log(psql(['-f', file('tests/project-item-schedule.sql')]));
