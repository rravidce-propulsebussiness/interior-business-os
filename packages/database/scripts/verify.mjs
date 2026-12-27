import { readdirSync } from 'node:fs';
import { psql, file, ensureTooling } from './postgres.mjs';
import './check-preserved-migrations.mjs';
import { assertMigrationFilenames } from './check-migration-filenames.mjs';
ensureTooling();
const migrations = readdirSync(file('supabase/migrations'))
  .filter((name) => name.endsWith('.sql'))
  .sort();
assertMigrationFilenames(migrations);
// Race fixtures need the same fresh schema/seeds, not a nested copy of every regression.
// The default db:verify command still executes the full canonical assertion suite.
const initializeOnly = process.argv.includes('--initialize-only');
const assertionFile = (name) => {
  if (!initializeOnly) console.log(psql(['-f', file(`tests/${name}.sql`)]));
};
if (process.env.ALLOW_TEST_DATABASE_RESET !== 'yes')
  throw new Error(
    'Set ALLOW_TEST_DATABASE_RESET=yes for a NEW disposable test database. This script never drops schemas.',
  );
if (
  psql([
    '-Atc',
    "select count(*) from pg_tables where schemaname in ('public','auth')",
  ]) !== '0'
)
  throw new Error(
    'Refusing to initialize a nonempty database. Create a new disposable database.',
  );
psql(['-f', file('tests/bootstrap.sql')]);
for (const migration of migrations) {
  psql(['-f', file(`supabase/migrations/${migration}`)]);
  console.log(`Applied ${migration}`);
}
psql(['-f', file('supabase/seed.sql')]);
psql(['-f', file('supabase/seed.sql')]);
console.log('Development catalog seed is repeatable.');
assertionFile('workspace-realtime');
assertionFile('isolation');
assertionFile('company-applications');
assertionFile('self-service-companies');
assertionFile('propulse-company-sync');
assertionFile('employee-invitations');
assertionFile('employee-invite-codes');
// This file creates the documented demo organization required by later seeds.
// Its fixture setup must run even when nested regression execution is omitted.
console.log(psql(['-f', file('tests/development-seed.sql')]));
psql(['-f', file('supabase/seed-catalog.sql')]);
psql(['-f', file('supabase/seed-catalog.sql')]);
assertionFile('marketplace');
assertionFile('platform-companies');
assertionFile('platform-users');
assertionFile('platform-owner-onboarding');
assertionFile('gst-billing');
console.log('Interior catalog seed is repeatable.');
assertionFile('catalog');
psql(['-f', file('supabase/seed-commercial.sql')]);
psql(['-f', file('supabase/seed-commercial.sql')]);
console.log('Commercial demo seed is repeatable.');
assertionFile('client-portal-active-project');
assertionFile('project-delivery');
assertionFile('project-manager');
assertionFile('project-agreement');
assertionFile('project-advance-waiver');
assertionFile('owner-admin-all-rounder');
assertionFile('project-site-role-precedence');
assertionFile('project-media-storage-budget');
assertionFile('stage-guidance-flow-and-guides');
assertionFile('project-site-media-discard');
assertionFile('project-qc-media-integrity');
assertionFile('project-material-marketplace-total');
assertionFile('construction-project-workflows');
assertionFile('construction-stage-record-links');
assertionFile('quote-project-timeline');
assertionFile('quotation-studio-defaults');
assertionFile('quotation-owner-access');
assertionFile('quotation-signing-preflight');
assertionFile('construction-pricing-rpc-transactions');
assertionFile('construction-package-design');
assertionFile('construction-package-specific-owners');
assertionFile('quotations');
psql(['-f', file('supabase/seed-crm.sql')]);
psql(['-f', file('supabase/seed-crm.sql')]);
console.log('CRM demo seed is repeatable.');
assertionFile('crm-starter-defaults');
assertionFile('crm');
psql(['-f', file('supabase/seed-finance.sql')]);
psql(['-f', file('supabase/seed-finance.sql')]);
console.log('Finance demo configuration seed is repeatable.');
assertionFile('finance');
psql(['-f', file('supabase/seed-execution.sql')]);
psql(['-f', file('supabase/seed-execution.sql')]);
console.log('Execution demo masters are repeatable.');
assertionFile('execution');
if (!initializeOnly) await import('./test-operations.mjs');
psql(['-f', file('supabase/seed-operations.sql')]);
psql(['-f', file('supabase/seed-operations.sql')]);
console.log('Operations starter configuration is repeatable.');

if (!initializeOnly) {
  await import('./test-website.mjs');
  await import('./test-brochure.mjs');
  await import('./test-automation.mjs');
  await import('./test-reporting.mjs');
  // Exercises actual company data deletion in an isolated transaction,
  // ending with ROLLBACK so demo fixtures are retained for later checks.
  assertionFile('test-data-reset');
  assertionFile('crm-history-retention');
  assertionFile('interior-cutlist-and-lead-delete');
  assertionFile('client-payment-proof-approval');
  assertionFile('deployment');
  assertionFile('whatsapp-read-permissions');
  assertionFile('whatsapp-call-conversations');
  assertionFile('whatsapp-incoming-content');
  assertionFile('meta-lead-ads');
  assertionFile('single-project-flow');
  // The retained inspection race suite creates a second isolated local
  // database. Its own --canonical entry point suppresses this nested import
  // while the ordinary verifier executes it exactly once.
  if (process.env.OPERATION_INSPECTION_HARNESS_RUNNING !== '1')
    await import('./test-operation-inspections.mjs');
  if (process.env.OPERATION_STOCK_HARNESS_RUNNING !== '1')
    await import('./test-operation-stock.mjs');
  if (process.env.OPERATION_SNAG_HARNESS_RUNNING !== '1')
    await import('./test-operation-snags.mjs');
  if (process.env.OPERATION_WORK_ORDER_HARNESS_RUNNING !== '1')
    await import('./test-operation-work-orders.mjs');
  if (process.env.OPERATION_ADMIN_HARNESS_RUNNING !== '1')
    await import('./test-operation-admin.mjs');
  // This proof creates its own fresh loopback database. Its nested verifier
  // uses --initialize-only, so the real RLS/MVCC suite executes exactly once.
  await import('./test-universal-lead-snapshot.mjs');
  // Independent read-v2 authority, bounded deltas and real competing writers.
  await import('./test-universal-lead-read-v2.mjs');
  // The fixed edit wrapper reuses crm_save and proves exact receipts, unknown
  // recovery, authorization waits and transaction rollback in its own new DB.
  await import('./test-universal-lead-edit.mjs');
  await import('./test-universal-lead-edit-admission.mjs');
  // Exact-project site admission, current-incarnation gateway and transient
  // reviewed picker use a fresh disposable DB; nested initialization skips it.
  await import('./test-universal-project-gate-admission.mjs');
  // Reuse the retained report race harness for the report-specific admission
  // wrappers. Its optional --canonical mode must not recursively import itself.
  if (process.env.PROJECT_DAILY_REPORT_HARNESS_RUNNING !== '1')
    await import('./test-project-daily-report.mjs');
  // New-lead creation has a distinct canonical payload, generated identity and
  // receipt lifetime. Its fresh local harness retains the initialization guard.
  await import('./test-universal-lead-create.mjs');
} else {
  console.log(
    'Fresh schema/seed initialization only; no regression PASS is claimed.',
  );
}
