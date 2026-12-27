# Universal daily reports: canonical writer and scoped admission

The report boundary reuses the retained report rules, authenticated database
client, immutable receipts, local outbox and synchronization worker. The new
report admission and versioned delivery wrappers have passed disposable local
PostgreSQL tests. Production remains disabled; no hosted tenant has been
enrolled and no hosted migration is applied by this source change.

The shared React Native editor and existing encrypted workspace are now
integrated, with actual SQLite/controller and synthetic HTTP evidence. Rendered
browser, hosted acceptance and device verification remain separate release
requirements. Persisted drafts are not a durable offline authorization lease.

## Existing rules and writer

`packages/core/src/project-daily-report.ts` contains the retained raw-field
validation, PostgreSQL-compatible worker-count rules, aggregate input budget,
static submission validation and server date-window validation. The existing
Next.js report import paths re-export these rules. Reliable business rules and
the canonical report transaction are retained.

Cookie-authenticated server actions use the shared
`project-site-report-executor.ts`; the universal v2 wrappers retain the same
canonical receipt validation. The canonical RPCs remain:

| Operation                                         | Canonical RPC                      |
| ------------------------------------------------- | ---------------------------------- |
| Commit an original report                         | `project_site_report_commit`       |
| Recover that actor's exact original outcome       | `project_site_report_receipt_read` |
| Observe the current report source and date policy | `project_site_report_context`      |

The retained migration owns project read access, manager/site-engineer report
permissions, execution-phase generation, date limits, project/receipt locking
and canonical report creation. There is no generic table writer or second
synchronization engine.

## Fixed HTTP boundaries

| Endpoint                                             | Meaning                                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /api/universal/project-site-report/admission`   | Finite command or receipt-recovery child of the exact installed project read parent |
| `POST /api/universal/project-site-report/v2/commit`  | Current report admission rechecked around the canonical writer in one transaction   |
| `POST /api/universal/project-site-report/v2/receipt` | Read-only current admission plus exact historical receipt lookup                    |

Every route requires the existing universal staging switch and reviewed
organization list, plus both report-specific settings:

```dotenv
BUSINESS_OS_UNIVERSAL_SITE_REPORT_ENABLED=true
BUSINESS_OS_UNIVERSAL_SITE_REPORT_ORGANIZATION_IDS=<reviewed-test-organization-ids>
```

Production and unreviewed organizations are refused. Request-local verified
bearer authentication supplies the actor using the existing authenticated
Supabase client and RLS. Browser cookies and privileged database clients do not
select the actor. Responses are private/no-store. Existing origin checks,
strict query/body validation, bounded input and sanitized failures are retained.
The exact reviewed organization is rechecked across asynchronous boundaries.

Admission observes the provider, organization context and SQL authority twice.
A changed identity, enrollment, report target, policy or parent lifetime prevents
release of the original proof. Delivery rechecks provider/organization identity
after SQL; withholding an uncertain response does not imply database rollback.

## Independent finite report authority

Migration `20261227004500_universal_project_site_report_admission.sql` adds the
initially empty private table
`private.universal_staging_project_site_report_scopes`. It has forced RLS,
restrictive denial and revoked client access. Enabled status, command-enabled
status, reviewed-until time and a 1–300 second lease are independent of the
existing project read enrollment. Updating the report enrollment rotates its
generation. The existing guarded test-data reset inventory includes this table;
adding it does not execute a reset.

The server reuses the existing exact-project **read** observation by requesting
its `receipt-recovery` purpose. It never requires or borrows the gate command
switch, gate-submit permission or a gate draft/write capability. The actual SQL
fixture proves a site engineer receives report command authority while gate
commands and gate submit are disabled. Both the read enrollment and separate
report enrollment must be valid.

The report child binds the current actor/organization, exact project and
incarnation, read fingerprint and authorization epoch, independent report
review generation, purpose and capability. Its expiry cannot exceed the parent,
report review deadline or configured lease. Command expiry is additionally
bounded by the next canonical server date-policy boundary.

| Requirement                                          | Command child                                        | Receipt-recovery child                                      |
| ---------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------- |
| Current exact project read authority                 | Required                                             | Required                                                    |
| Enabled independent report review                    | Required                                             | Required                                                    |
| Report commands enabled                              | Required                                             | Not required                                                |
| Current report submit permission and execution stage | Required                                             | Not required                                                |
| Current report target and date policy                | Included                                             | Both null                                                   |
| Local capability                                     | Exact eight report draft fields and command creation | Receipt read only                                           |
| Original report generation/date                      | Must satisfy the current writer                      | May be historical; exact original identity remains required |

The commit wrapper retains project-before-receipt locking, validates current
correlation, calls the existing writer and re-observes authority before return.
A post-writer authorization change raises an error in the same transaction and
rolls back its report, receipt and event. The receipt wrapper is `STABLE` and
read-only; it invokes no command writer or current report-date admission.

## Exact originals and uncertain outcomes

All eight raw strings are preserved, including whitespace, signed/zero-padded
worker counts, empty tomorrow-worker counts, Unicode and line breaks. The HTTP
original retains its serialized body unchanged. A canonical receipt must match
organization, project, submission, original report generation and all eight raw
strings. SQL stores JSONB, so its receipt proves exact decoded values rather
than JSON property order or insignificant lexical whitespace.

The versioned envelope adds current origin/incarnation and purpose-specific
admission correlation around that same original. Correlation never edits an
already submitted body. Historical receipt recovery uses a fresh read-only
child for the current project incarnation; it does not require the historical
report generation or date to equal a fresh command policy.

Missing receipts, timeouts, provider failures, malformed results and authority
loss remain unknown. Recovery calls only the fixed receipt route. A null
receipt never proves non-commit and never authorizes automatic redispatch.
Cache refresh failure cannot negate a verified canonical receipt.

## Client ownership and composition

`ProjectSiteReportAdmissionTransport` accepts only the authentic installed
project read parent held by the existing transport's private runtime registry.
A reconstructed object or copied JSON cannot become that parent. The small
read-proof accessor validates its original session epoch, owner, lifecycle and
lifetime without issuing a gate child or performing another projection write.

The report child retains the original installed parent's deadline even when a
fresh server observation carries a later deadline. Parent retirement, account
change, background transition, clock rollback or child expiry ends the child.
A new report review generation retires previous report children. Purpose and
request identity remain scoped; stale overlapping responses cannot revive them.

`ProjectSiteReportV2Transport` uses `RetainedCommandHttpTransport`, the existing
HTTP lifecycle also used by the retained gate v1 adapter. The codec adds paired
live-child assertion/retirement hooks. It snapshots the original, correlation
and callback methods before token work, watches exact child retirement, and
performs first-attempt-only dispatch. The existing `SyncWorker` owns durable
claiming and recovery. Gate v2 is unchanged, and all retained gate transport
regressions remain required.

The shared editor/store implementation composes disjoint gate/report delegates
under one project authority, registry and worker. It binds raw drafts and
submitted-original pointers atomically to this report child; a context response
or unrelated permission cannot substitute for admission. Existing fixture site
diaries remain planning records and are not relabeled as canonical reports.

`VerifiedProjectSiteReport` uses the same native form components and local draft
hook online and offline. It supports raw autosave and failed-input recovery,
bounded draft discovery, immutable capture, never-sent cancellation, explicit
delivery and separately admitted receipt checks. Its queued, sending/unknown and
confirmed states retain their different meanings. A gate and report queued
concurrently share one worker; the second original stays queued until the
existing bounded scheduler can deliver it. Neither the scheduler nor a receipt
check automatically replays an uncertain original.

## Verification

The database types were generated from an actually applied PostgreSQL 17.12
catalog and add exactly the three public admission/commit-v2/receipt-v2 RPCs.
The existing daily-report harness creates its own fresh disposable loopback
database, applies all migrations and seeds, checks generated types, runs its
retained report SQL/concurrency cases, and finally exercises the new wrappers.

```sh
ALLOW_TEST_DATABASE_RESET=yes TEST_DATABASE_URL=<disposable-loopback-database> \
  node packages/database/scripts/test-project-daily-report.mjs
```

The initial local run passed: 65 retained SQL report assertions, 13 retained
grouped Node/generated-type/concurrency checks and nine new grouped admission/v2
checks, plus four canonical fixture setup notices. The new checks cover forced
RLS and separate enrollment, report-only permission, exact raw/idempotent
receipts, historical recovery, review rotation/expiry, actual server date-window
aging, post-writer rollback, lock-wait revocation and concurrent same-original
submissions. No provider or production connection was used.

The final combined source also tests the role-precedence migration through this
wrapper: an organization manager with no legacy site role first receives a
report admission and canonical receipt; an explicit construction watchman
assignment then blocks admission and the stale commit while preserving exact
read-only receipt recovery. This combined PostgreSQL 17.12 run passed with
399 migrations and 92 markers: 65 retained SQL assertions, 13 retained grouped
checks, ten new admission/v2 groups and four fixture notices. Every guarded
migration/helper input remained unchanged during execution. The initial staged
tree was `bb79afe072cf4691b87d8f52cc334f6f35b911e5`, based on c591; the exact
manifest and log hashes are recorded in `v3/acceptance-evidence.json`.

The combined root source also passed 602 Node queue/storage/platform cases,
744 universal cases in 39 files and 1,960 canonical/API cases in 73 files, plus
universal runtime/test, core and database strict types. Focused controller
coverage includes 23 retained gate and 22 report cases using actual SQLite and
HTTP adapters, including both busy-worker directions. These counts overlap.

The focused runs exercise the retained report schema, data, delivery, channel,
model, session, rendering and cancellation regressions. API tests execute actual
`Request`, response and route control flow with only provider/cache dependencies
mocked. Transport tests retain all existing gate cases and exercise exact report
values, historical recovery, child/account retirement, bounded requests and
responses, configuration guards and uncertain outcomes. The real SQLite reopen
case now uses the same v2 report transport as the shared application. Exact final
counts and checkpoint identities are recorded in the integration evidence.

The unpublished v1 report HTTP endpoints and their context/delivery adapters had
no real caller and were removed before integration. Relevant boundary,
retirement and durable-outbox cases were moved to admission/v2. The portable raw
original/receipt codec remains shared internal validation; it does not expose
another HTTP delivery path or grant local authority.

The existing source workflow discovers core tests, universal auth tests and
all universal API tests. The default database verifier now includes the retained
daily-report harness; its optional nested canonical mode uses a recursion guard
without skipping the ordinary required run.

## Remaining acceptance

These local results do not establish hosted tenant enrollment, end-to-end
provider authentication, mobile OS behavior, complete module parity or a
production release. The seven new rendered report cases remain required in CI
but were not executable locally: the official browser download returned 403,
and the separately verified Debian Chromium could not create a required socket.
Persistent drafts do not constitute a persistent offline authorization lease
across process restart, background retirement or expired permission.

Required follow-up includes isolated hosted bearer/RLS acceptance, real Android
and iOS lifecycle/recovery tests, physical devices, bounded cold-start/offline
measurements and release gates. The canonical report has eight textual fields;
attachment cloud upload/resume/restoration is a separate incomplete workflow,
not a capability implied by report submission. Existing report and rollback
implementations stay until their universal replacement is verified.
