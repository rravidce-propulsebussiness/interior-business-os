# Local-first Android migration

## Compose migration on PR #748 — 25 December 2026

The native Android requirement supersedes the earlier shared-renderer plan.
Signed-in local-first debug builds open Compose from the launcher. The Native
button reopens it after sign-in. Release navigation is unchanged. This ports
the scoped reader and lead queue from the native dashboard work into #748.

Compose renders the dashboard, CRM search and history, lead and project edits, project
and quotation lists and summaries, invoice and expense registers, employees,
BOQ and interior lists, saved report names, quotation packages, marketplace and order lists. Operations
includes project selection, paged registers and record summaries. Navigation
checks the route
against both the renderer and the existing encrypted module reader. Unsupported
links cannot open web content inside this flow. Back exits to the launcher.

Editing outside lead and project details, complete project and quotation workflows,
operation commands, settings, messaging integration, sign-in, parity and device
validation remain open. No production migration or signing is claimed.
Five JVM route and expiry tests passed locally against the Kotlin policy.
All eight existing Node lease tests passed. Android CI is tracked separately.

## Slow local navigation — 25 December 2026

PR #748 retains the existing shared React/Kotlin runtime, without adopting
separate native-screen experiments. On a normal return to a previously mounted
and still-authorized destination, a slow local read no longer immediately
restarts the document after three seconds. The current screen remains mounted
while the same read has another twelve seconds to finish. A timeout leaves the
current authorized route available for retry; it does not display the target
from an old grant. Packaged bridge replies carry a request ID to distinguish
delayed same-URL responses. Explicit denial, first-time routes, history
traversal, resume, and retained-source review retain their existing recovery
rules. The new unit and packaged-browser regression cases require exact-source
CI, and device timings, signed upgrades and release gates remain open.


This branch is a development build. Keep the published Original and Stable channels unchanged.

## Notification preferences — 24 December 2026

The bundled Notifications card opens the existing preferences form inside
Settings when the active user has notification management access. The module
snapshot carries only that member's configuration and version. Local edits
use an encrypted, owner-bound draft with generation and concurrent-copy
checks. The phone keeps incomplete timezone input until explicit submission.

Saving online requires Sync and current permission. A lost response triggers
a read of the current configuration and version. Reconnecting does not
submit a draft. A changed server version with different settings holds the
phone copy for review. The canonical database writer checks the expected
version again at the conflicting row, including concurrent first saves.
Deploy the database migration before enabling the new client path.

## Interrupted site saves — 24 December 2026

The background receipt scan now includes interrupted curing plans, rounds
and work-item material requests in sending or review.
It uses the saved submission ID for a read-only check. Only a matching
receipt for an unchanged, accessible row can resolve it. This path never
submits a command. A round receipt alone cannot verify photo delivery, so
the phone also requires the original SHA-256 digest. The server reads the
confirmed gate in the actor's current project, checks plan and time, and
compares the authorized media bytes with that digest. Missing or different
images, older replies and files without a digest stay in review. Test process death and account
changes on a phone before release.

## Curing and work-item material preparation — 24 December 2026

Bundled curing plans, round remarks and work-item material lines use the
existing encrypted phone editor. The forms restore unfinished values before
editing. A selected round photo is staged separately and verified on reopen.
Explicit submission converts the same draft UUID into a pending site command.
The command keeps the original receipt protocol. Draft changes do not send
network requests. Conflicting copies, changed work titles, changed storage
generations and unresolved submissions block replacement.

A local Node adapter ran four simulated phone-store cases covering reopen,
single-row submission, concurrent editors, work indices, retained photo bytes
and generation changes. Strict TypeScript passed for the storage module.
Packaged and native integration results must be verified on this commit.
The project has one open plan draft at a time. An unresolved same-target entry
requires review. A fully interrupted photo import still requires re-selection.
Physical process termination and delivery against a deployed backend remain
release checks.

## Curing and work-item material delivery — 24 December 2026

Both foreground and background senders now use the saved site queue UUID for the curing and material receipt endpoints. Acknowledgment requires the project, submission, operation and saved record identity. Material requests also require a matching stage, work index and distinct returned IDs for every line. After a transport interruption without an attachment, the sender can perform one read-only receipt lookup. It does not resend the mutation. A curing photo needs direct confirmation because the round receipt alone cannot establish file delivery. Unconfirmed entries remain available for review.

The local editor suite passed 136 cases, including a lost plan reply, missing or duplicate material IDs, mismatched targets and retained photos. These changes cover delivery from the existing queue. Independent raw form recovery, reconciliation after process death and device validation remain open. Deploy the receipt migration and compatible API before any production phone rollout.

The [live Chromium check](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51581856591) on 89bdbb6 passed the homepage, login, health endpoint and unauthenticated calling validation. The earlier HTTP 403 did not recur in that run.

## Encrypted attachment recovery — 24 December 2026

On a compatible bridge, reselecting the same site, bill or chat file reuses a scoped storage address derived from the storage generation, business context and SHA-256. Operation IDs remain separate. A matching first chunk allows the bridge to report a saved offset. Android verifies the complete encrypted staging contents before accepting a new reference. Visible rows can share identical bytes within that scope. Collection retains them while another row still refers to them. Same-name, same-size files with different contents remain distinct. Earlier bridges and existing attachments without a digest retain their previous format.

Local editor tests passed 133 cases, including interrupted staging, damaged bytes, distinct projects and duplicate saves. This recovers local staging after reselecting the source file. It does not resume a partial server upload or confirm provider delivery. Device process termination, storage pressure, signed migration and release checks remain required.

## CI repairs, curing/material receipts and production status — 24 December 2026

Commit `4af0dc2` fixed the three CI failures on `93776960`:

- Restored the single linear Kotlin merge chain across `CutlistLocalDrafts`, `OperationAdminSources`, `OperationWorkOrderCommands`, and `OperationSnagCommands` (fixing `CutlistLocalDraftsTest` and restoring Snag–Request merge guards).
- Isolated unrelated `operation-work-order-*` and `operation-admin-actions` imports in seven operations render/route Vitest suites (`111/111` tests passing locally).
- Added `20261224012000_operation_trigger_key_projection.sql` so `public.inspection_templates` epoch-invalidation triggers read only `organization_id` and `id` instead of converting and sorting full TOASTed rows as `jsonb`. Both `test-operation-admin.mjs` and `test-operation-inspections.mjs` passed locally on PostgreSQL 18.4, and `Android APKs | android`, `Android hybrid check | sync`, `Emulator encrypted storage and in-place upgrades`, `Business app typecheck and build`, `local-chromium`, `BOQ cost integrity`, WhatsApp suites, and ERP permission checks passed on `4af0dc2`.

Commits `da9e940` and `9b1d8a2` added the server-side Priority 6 idempotent receipt foundation and fixed two reachable defects:

- Added `20261224013000_project_curing_and_material_request_receipts.sql` (`private.project_curing_receipts`, `private.project_work_item_material_receipts`, commit and read-only receipt RPCs, forced RLS, complete-once immutability triggers, project feed dependencies, and `test_reset_targets()` registration), regenerated `database.types.ts` (`+42/-0` lines), and passed `test-project-curing-material-receipts.mjs` on PostgreSQL 18.4 including competing concurrent material-request serialization.
- Wired distinct editor kinds (`project-curing`, `project-curing-receipt`, `project-material-request`, `project-material-request-receipt`) across `/api/mobile/editor/route.ts` and `site.ts`, with optional `submissionId` support in `curing-actions.ts` and `work-item-actions.ts` and `83/83` passing delivery/protocol tests.
- Fixed `CuringPlanForm` sending `ends_on = today + 10 years` against PostgreSQL's 120-day CHECK constraint, and normalized email case during deduplication in `ClientAccess`.
- Added per-attempt `submissionId` reuse across retries (reset on edit, add/remove line, or confirmed save) in `RoundForm`, `CuringPlanForm`, and `MaterialRequestSheet`.

### Module coverage status (verified against `api/mobile/modules/route.ts` and `ANDROID-LOCAL-FIRST-BLOCKERS.md`)

| Module                                                | Bundled local view & offline store                                                                    | Retained/idempotent writes & recovery                                                                                                                                                         | Open gaps                                                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Dashboard                                             | Yes (7-day offline lease)                                                                             | Read-only summary                                                                                                                                                                             | Incremental feed beyond project workspaces                                                                        |
| Leads & CRM                                           | Yes (`leads`, `lead-workspaces`, 7-day lease)                                                         | Lead edits, inline controls, quotation links                                                                                                                                                  | Incremental change feed                                                                                           |
| Quotations, Packages, Rates & Rate Card               | Yes (`quotations` directory v1, `quotation-workspaces`, `packages`, `rates`, `ratecard`, 7-day lease) | Local authoring, drafts, revisions, studio                                                                                                                                                    | Incremental change feed                                                                                           |
| Construction BOQ & Interior Cutlist                   | Yes (`boq`, `cutlist`, 7-day lease)                                                                   | Local cutlist drafts & unit controls                                                                                                                                                          | Full normalized local DB                                                                                          |
| Projects & Sites                                      | Yes (`projects`, `sites`, `project-workspaces`, 7-day lease)                                          | Gate, daily report, schedule, stage field, QC, lifecycle, material transitions, procurement, ordering authority, direct cash; server-side curing/material receipt RPCs + idempotent web retry | Native Kotlin `ProjectCuring*`/`ProjectMaterialRequest*`, Priority 5 agreement/role/waiver/legacy payment linking |
| Operations                                            | Yes (registers + scoped workspaces)                                                                   | Requests, handovers, execution plans, structure, inspections, stock, snags, work orders/measurements, 5 administration editors                                                                | Scalable owner journal (>250 originals / 6 MiB)                                                                   |
| Finance (Invoices, Payments, Expenses, GST, Salaries) | Yes (`finance`, `payments`, `expenses`, `gst`, `salaries`, 24-hour lease)                             | Billing drafts & finance commands                                                                                                                                                             | Incremental feeds, offline-authoritative approval rules stay server-side                                          |
| WhatsApp & Contacts                                   | Yes (`whatsapp`, native `ChatHistory`, `PhoneBook`, `ContactDrafts`)                                  | Persistent outbox, native notifications, calls (`fix/android-37-system-permissions` already merged in branch)                                                                                 | Physical handset call/lock-screen/network-transition validation                                                   |
| Reports & Documents                                   | Yes (`reports`, saved snapshots, `SavedMedia`)                                                        | Offline exports/downloads                                                                                                                                                                     | Quota cleanup & physical-device low-storage validation                                                            |
| Marketplace & Orders                                  | Yes (`marketplace`, `orders`, 7-day lease on catalog)                                                 | Marketplace request retained workflow                                                                                                                                                         | Remaining catalog/order incremental feeds                                                                         |
| Settings, Company, Team & Permissions                 | Yes (`settings`, `employees`, 24-hour lease)                                                          | 6 Company Settings editors retained                                                                                                                                                           | Priority 4 team membership, role/permission & publication admins                                                  |

### Release gates still open

- Physical Android device matrix (calls, notifications, lock-screen ringing, force-stop/relaunch, interrupted media, low storage, process death, retained-data upgrade from released app, real device performance benchmarks).
- Authorized existing production release keystore signing and signed APK/AAB verification (debug/unsigned artifacts do not satisfy release readiness).
- Remaining Priority 4/5/6 native flows, incremental module feeds beyond `project-workspaces`, scalable owner-journal capacity, and full normalized local domain database.

## Work orders, administration and retained Unicode — 24 December 2026

All eight work-order/measurement actions and five Operations administration
actions now have shared retained preparation, canonical receipts and explicit
recovery. Work-order verification preserves private cost authority, cumulative
measurement rounding and exact child/parent version effects. Administration
retains owner-bound originals across menu changes, with independent read recovery
and explicit clearing of optional text or an unused location's project.

The complete isolated work-order and administration database contracts pass,
including competing sessions and canonical rollback checks. The combined changed
web suites pass 29 files / 597 tests. The combined actual packaged forms pass all
eight work-order and five administration scenarios both online and offline, with
the original per-navigation timeouts unchanged. Generated types match the live
combined catalog, app typechecking passes, and production plus test Kotlin
compilation passes. The focused native run passed 48 suites / 246 tests with no
failures, errors or skips. Cumulative CI remains a separate gate; these checks
are not signed-release evidence.
See [work-order evidence and limits](ANDROID-LOCAL-FIRST-WORK-ORDERS.md) and
[administration evidence and limits](ANDROID-LOCAL-FIRST-ADMINISTRATION.md).

Raw storage budgets now consistently count UTF-16 units, while new canonical
field/material/cash submissions match the existing PostgreSQL code-point rules.
Historical originals use shape-only readers and keep their exact values even
when today's submission rules differ. Dispatch still requires current canonical
validation. See [Unicode behavior and verification](ANDROID-LOCAL-FIRST-UNICODE.md).

Repeated project invalidations now avoid rewriting an unchanged pending entry.
The isolated 6,001-invalidation regression produces two physical pending-row
mutations while preserving creation promotion, immediate constraints and rollback.
The published coalescing checkpoint `3c2c450b` passed all seven PR workflows.
Its [Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51545409900)
passed 544 files / 7,827 tests, 42 browser scenarios and eight recovery scenarios;
93 configured browser cases were skipped. The dependency audit also passed.
That CI does not cover the later work-order, administration or Unicode source.

## Client project sharing — 24 December 2026

The shared project drawer now supports connected grants, revocation and
restoration in the Android bundle. It checks the native Sync and connectivity
state, requires the current user and company, and posts the selected customer,
project, email and decision to the authenticated client access route.
The route checks the current project projection and invokes the website's
existing permission writer. Only a matching successful response updates
the displayed list. A timeout or a mismatched response requires a fresh review.
The request ID correlates the reply and does not provide a durable receipt.
No grant is automatically queued or replayed.

Three isolated transport tests passed locally. The browser fixture exercises
blocked submissions, stale responses, grants and revocations with synthetic
records. It still needs packaged verification. The email stays in the mounted
form on failure. Recovery of that unsent email after process death and a live
device refresh of the permission list remain unverified.

## Large inspection fixture and teardown — 24 December 2026

At `2bfadf37`, six workflows passed. [Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51524335410)
stopped in database verification. The last successful inspection assertion
preceded the busy-database error by 125 seconds. Cleanup hid the original
failure. The near-limit fixture now has a 270-second statement deadline
and a 300-second client deadline. Other queries keep their previous limits.

Only the newly created local inspection database can be force-dropped.
Cleanup reports a secondary failure without replacing the original exception.
Five simulated lifecycle checks passed locally, including rejection of a
different database name. PostgreSQL verification on this revision is required.
The retained padding, byte limits and competing transaction assertions remain
unchanged.

## Retained snag preparation and closure

All seven snag actions now share retained raw forms, independent creation
identities, exact physical-record review and original canonical receipts.
Assignment preserves individually available references and narrowly scoped
kept-reference proofs. Creation verifies its private approved-handover Boolean
without exposing handover records. Transitions preserve the existing state,
permission and evidence rules.

Dedicated project sources, explicit source review, permanent creation
cancellation, record restart and typed/provable legacy recovery are integrated
with the existing website and Android runtime. Snag changes interlock with plan
readiness and handover approval, and refresh construction readiness after exact
acknowledgement. Cumulative transaction, native and packaged-runtime verification
is tracked in [snag behavior, verification and limits](ANDROID-LOCAL-FIRST-SNAGS.md).
The later work-order and administration implementations have their own evidence
above. Other [production blockers](ANDROID-LOCAL-FIRST-BLOCKERS.md) remain open.

## Retained stock movements

All ten inventory actions now have dedicated shared forms, independent saved
preparations, selected-source review and exact original receipts. Transfer,
adjustment, count and reversal also support the canonical nullable company
scope. Known zero balances remain distinct from never-observed lot/location
pairs. Counts preserve zero-difference observations, and reversals retain their
complete physical movement set and original document labels.

The existing canonical writer remains authoritative. Its private effect
verification records only the current transaction's bounded row changes, including
private cost/count and linked-request effects. Stock balance pages retain their
independent read permission and existing 25-row pagination. Inline site usage
shares the dedicated forms while preserving each selected row and any saved
fields that require the full workspace. Cancellation closes a preparation;
another movement uses a new identity. Typed, staged legacy and original global
`cmd_stock` records remain distinct recovery paths.

See [stock behavior, verification and limits](ANDROID-LOCAL-FIRST-STOCK.md)
and the [remaining production blockers](ANDROID-LOCAL-FIRST-BLOCKERS.md).

## Retained formal inspection continuation

Formal inspection create/save/approve and predecessor-based reinspection now use
dedicated shared forms with independent raw preparations, selected-source review,
canonical frozen checklists and exact original receipts. Approval requires an
explicit decision and verifies the frozen document before confirmation. Native
never-dispatched cancellation and typed/provable legacy recovery preserve each
original. Inspection, plan and handover readiness changes have separate interlocks
and scoped refresh acknowledgments. Cumulative application tests, real PostgreSQL
transactions and native interoperability pass locally; the dedicated packaged
scenario passes online and offline. The repaired inspection commit `9681dd09`
subsequently passed all seven hosted workflows, including 6,929 Foundation tests,
42 browser scenarios and eight account-recovery scenarios. Its browser
configuration skipped 93 scenarios. Physical-device and existing production
signer gates remain; the later stock source requires its own CI.
See
[inspection behavior, verification and limits](ANDROID-LOCAL-FIRST-INSPECTIONS.md)
and the [remaining production blockers](ANDROID-LOCAL-FIRST-BLOCKERS.md).

## Retained work packages, milestones, tasks and dependencies

Work-package, milestone and task creation/configuration, plus exact predecessor
addition/removal, now use the same retained forms on the website and bundled
Android runtime. Independent preparations preserve unfinished raw values;
immutable submissions bind the current project, plan, physical record and
reference evidence. Canonical writes and original receipts commit together.
Selected-source review, never-dispatched cancellation and typed/provable legacy
history preserve each original separately. Existing progress, plan approval and
handover rules remain independent. Hosted project searches now enforce the
database's 100-character limit across all six creation entry points.

See [structure behavior, evidence and limits](ANDROID-LOCAL-FIRST-STRUCTURE.md)
and the [remaining production blockers](ANDROID-LOCAL-FIRST-BLOCKERS.md).

## Retained execution plan continuation

Plan create/revise/refresh/approve/status now preserve raw preparation, complete
physical review, independent plan/revision versions and exact canonical receipts.
Contract-specific creation, selected-source review, cancellation, saved history
and typed/legacy protected originals use independent current project authority.
The combined local run passed 6,200 tests with 34 configured integration skips;
the separate canonical database run passed 36 behavior groups and 74 real
competing-session cases. All three production builds and the full packaged
online/offline suite passed. Published plan commit `6893db5f` subsequently passed
its complete [push Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51433220431),
including 6,234 tests, 42 browser scenarios and eight recovery scenarios, plus
the six other PR workflows. Its duplicate PR Foundation run was cancelled at the
30-minute job boundary during the recovery fixture build. The verification job
now allows 45 minutes and retains every existing gate. Structure changes require
their own exact-source CI; physical-device and production-signer gates remain.
See [plan behavior, evidence and limits](ANDROID-LOCAL-FIRST-PLANS.md).

## Retained physical handover continuation

Handover create/save/approve now retain plan-specific preparation, frozen
checklists, blank-date behavior, exact canonical handover/plan receipts and
explicit recovery. Scoped project read authority is independent of the limited
project chooser. Typed and provable older originals remain distinct, with
unknown global legacy provenance held. See the
[handover behavior, evidence and limits](ANDROID-LOCAL-FIRST-HANDOVERS.md).

Published handover commit `66df6cf` passed all seven required workflows.
Foundation passed 5,941 unit/integration tests across 452 files, 42 browser
scenarios and eight recovery scenarios. Native tests, complete application
build/lint, unsigned APK/bundle checks, packaged online/offline checks and
isolated emulator storage/upgrades passed. The dependency audit passed.
Production signing and signed-release verification were skipped by the PR
workflow. Later execution-plan CI evidence is recorded above; physical-device
and production-signer gates remain open.

## Retained material issue request continuation

Create, submit, approve, reject and cancel now have independent raw preparations,
complete total-quantity approval, canonical immutable receipts, explicit source
review, saved history and native proven-unsent cancellation. Typed protected
originals and provable legacy creation evidence remain distinct. Current request
read authority is independent of the limited project chooser and broader screens.
See [retained request behavior, evidence and limits](ANDROID-LOCAL-FIRST-REQUESTS.md).

Material request commit `d7f4900` passed all seven required CI workflows:
5,717 Foundation unit/integration tests across 437 files, 42 browser scenarios,
eight recovery scenarios, native tests/build/lint, unsigned packaging and
isolated emulator storage/upgrade. The dependency audit also passed. Production
signing and signed release verification were skipped. The newer handover CI
result is recorded above; physical-device and production-signer gates remain.

## Protected originals across workspace changes

The same-owner recovery reader now discovers earlier indexed Settings, material
transition and procurement originals under the active workspace's current read
authority. It shows exact raw values, immutable submission identity and status,
image metadata and paged history. Opening or browsing an original does not queue
or send it. Explicit receipt review uses the typed read-only server lookup;
only a matching original outcome atomically updates the old source and queue.
It never drains unrelated work, creates a replacement command or copies an old
permission grant into the current workspace. Lost or late replies preserve the
original; account/access changes close the visible reader.

The renderer channel pins owner, bridge and current generation for its lifetime.
Native code independently verifies current menu/read grants, owner lineage,
source and queue snapshots, immutable command identity and receipt proof before
and after network access. Earlier queued or uncertain originals interlock new
submissions, dispatch and restarts in the same domain; saving unfinished raw
preparation remains separate. Old cancellation, image migration and requeueing
are not authorized by the reader. The sharing drawer requires actual authorized
sharing data. Generic bundled preparation accurately shows review-only text.

Discovery depends on known owner lineage and native source indexes. Unindexed
legacy provenance is not reconstructed. The interlock scans at most 64 earlier
menu generations; excessive, malformed or incomplete evidence holds a new
submission until the recovery evidence can be confirmed. The original reader
checkpoint covered three typed families. The current implementation covers nine:
Settings, material transition, procurement, material request, handover, execution
plan, structure, formal inspection and stock, plus their specifically supported legacy identities. Complete
unbounded recovery, the normalized domain journal and remaining feeds are still
unfinished.

Local verification passed 5,446 unit tests with 31 configured skips. The native
harness passed 349 pure functional cases (28 new and 321 prior), compiling 35
production files and 27 test/fixture files. Three additional Android SQLite
scenarios compiled but were not executed locally. The complete packaged
application suite passed online and offline, including the protected reader,
recovery, Settings, procurement, material, field/QC/Daily, project, quotations,
operations and WhatsApp scenarios. Full format, lint and TypeScript checks and
all three production application builds passed. Client-bundle checks covered
126 browser JavaScript files and 216 shared/provider source files. The complete
credential scan passed across 8,020 source and build artifact text files.
Exact-source CI, executed Android storage tests, physical-device validation and
the existing production-signer upgrade gates still apply.

The cumulative browser run exposed an obsolete generic Submit expectation and
an asynchronous history assertion that counted before the second page rendered.
The scenarios now wait for actual visible state and verify no generic mutation,
exact preserved originals and all five history records. Final cumulative results
are recorded separately from those earlier failed attempts.

## Retained ordering authority and direct supplier cash — 23 December 2026

This continuation builds on the retained Settings/material checkpoint
[`024249d`](https://github.com/rravidce-propulsebussiness/interior-business-os/commit/024249d15f318f6ff0f969b37696ed8a44562df3).
It preserves upstream changes through `f1e9760`, including the typed handover
source/command boundary, quotation revision guidance, India-day concurrency
fixture and exact Settings deep-link regression. Its own cumulative source,
Android storage and device gates remain required.

Ordering delegation and homeowner direct supplier cash now share a dedicated
retained native lifecycle and the existing shared Team/Procurement forms. Raw
member choices, supplier, amount, date, reference and note survive unfinished
input, navigation, storage failures and lost acknowledgments. Raw draft storage
is independent of submission-time member and date policy. Original commands and
submission identities stay immutable after queueing; unknown outcomes use
read-only original receipt lookup instead of replay.

The six canonical context/commit/receipt RPCs recheck the current project,
organization, actor, complete eligible team, unpaid material and linked supplier
state under the same lock ordering as existing writers. The canonical mutation
and original receipt commit together. Accepted no-op delegation and authority
ABA changes invalidate old sources. Cash records only the existing homeowner's
direct supplier-payment evidence; it creates no company Finance payment,
receipt, invoice or payment request. An already paid material rejects another
command identity. Original receipt lookup remains possible with current project
read access after write access changes or the source material disappears.

The shared UI exposes exact source review, explicit archive/restart, original
saved history and cancellation only when native storage proves no dispatch.
Cancellation retries keep the same request identity after a lost reply. Generic
legacy permission/cash rows remain readable and cannot enter a new generic
submission or discard path. Refreshing one cash record preserves neighboring
forms' original sources and checks every independent authority boundary.

Local evidence includes 80 new schema/action/source tests, 54 retained-client
cases, 38 new pure native cases and all 283 earlier native regressions. The
complete migration chain, generated types and canonical SQL assertions passed,
followed by 24 procurement behavioral/concurrency groups, including 15 verified
lock races across 30 competing PostgreSQL sessions. Both actual bundled
procurement browser modes passed with synthetic native transport. Three new
Android storage cases compile but were not executed locally. These results do
not substitute for exact-source CI, an Android storage run, physical-device
validation or a production-signed upgrade.

The combined unit run passed 5,383 tests in 417 files, with 31 configured skips;
the subsequently incorporated handover/mobile-form changes passed 28 focused
cases. The corrected Settings route test also passed a pure JVM invocation.
The full packaged application suite passed in both online and offline modes,
including the preserved quotation revision guidance. Full format, lint and
TypeScript checks passed, as did all three production application builds.
The browser-bundle check inspected 126 JavaScript files and 216 shared/provider
source files; the credential scan inspected 8,011 source and build artifacts.
Both checks passed without exposing configured secrets.

The lint configuration now excludes generated Gradle build outputs while still
checking the shared Android runtime sources, allowing lint after a local bundle
build without analyzing generated minified JavaScript.

CI on published checkpoint `024249d` passed the calling, broadcast, BOQ and
business-build workflows. Its isolated emulator storage/in-place-upgrade job
also passed, including force-stop and offline restart. Three cumulative gates
stopped on specific issues: Foundation on closure-view formatting, APK checks
on the obsolete Settings route assertion (794 of 795 JVM cases passed), and
packaged browser checks on the quotation revision guidance. This continuation
incorporates all three corrections; their earlier failed runs are not represented
as release passes. New cumulative CI is still required.

## Retained Settings and material checkpoint — 23 December 2026

This checkpoint incorporates remote head `5135f87f08151a2a7f813bb62a06fbe2e6b1780e`,
including the newer offline-acknowledgment and workflow-recovery fixes below.
At its earlier inspected parent `deaa585cf9db0b35f798044354778adbe5b5815d`,
six of seven required PR workflows passed, including the packaged browser,
isolated emulator, native build/lint and unsigned APK checks. Its
[Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51400656895)
stopped on three React hook lint errors in the legacy construction-payment
settings editor. This checkpoint fixes those errors without suppressing the
rules. These parent results do not validate the changed source below.

- **Company Settings:** company details, branding, billing defaults, invoice
  templates, construction workflow defaults and draft branding now use retained
  raw preparation, versioned canonical writes and exact original receipts.
  Native source metadata selects and verifies the full current settings body.
  Original image bytes, interrupted upload preparation and lost acknowledgments
  remain recoverable. Dedicated saved/history/cancellation controls prevent a
  generic queue action from modifying an immutable Settings command. Earlier
  workflow preparation remains readable without being silently resubmitted.
- **Material commands:** approval/rejection, outside ordering, estimated
  delivery, receipt of materials and order amounts share retained raw forms,
  atomic canonical mutations, exact receipts, explicit source review and
  never-dispatched cancellation. The hosted delivery path now uses the same
  atomic writer, so a details failure cannot leave a separately committed
  material status. Validation rejects invalid raw values before dispatch;
  uncertain outcomes require receipt review and never imply safe replay.
- **Original update discovery:** the updater follows bounded, validated GitHub
  release pagination and chooses the highest eligible release only after the
  complete bounded feed is read. Incomplete pages, inconsistent metadata or
  unsafe pagination fail closed. Package, certificate, digest and version
  checks remain in place.

Local verification includes the full canonical migration assertions plus
independent material and Settings receipt/concurrency suites in disposable
PostgreSQL databases. The retained native integration harness executed 283
functional tests; the updater harness executed 21 tests. The Settings browser
scenario passed online and offline using the actual packaged React bundle and
synthetic native transport. It covers unfinished raw text, original image
resume, full storage, lost save/queue replies, receipt recovery, explicit
restart and cancellation after a lost reply. Local Android SQLite scenarios
were compiled but were not executed on an Android device.

All changed source still requires its own cumulative CI, Android storage and
physical-device release checks. Ordering delegation and direct supplier cash
records are the next separate retained-command batch. The remaining action
inventory, normalized domain storage, other module feeds and production-signer
upgrade/performance gates remain open. PR #747 is already an ancestor; no
notification changes need to be duplicated. Keep PR #748 draft and both
production channels unchanged until the final gates pass.

## Earlier generic procurement review — 23 December 2026

The review screen binds submission to the displayed key, kind, label and
input. The local transaction rejects duplicate keys and changed values before
moving an order amount or permission draft to pending. Existing native
connectivity, capability and server authorization checks still apply.

An isolated Node harness exercised both operations with disconnected storage,
missing review, duplicate keys, changed input and an unchanged submission.
All ten cases passed using a simulated store. This does not prove physical
delivery or a canonical server receipt. The release selector and gate suites
passed 19 Node tests and two synthetic Python packaging tests. Nine local
lease and quotation routing tests also passed.

## Offline form acknowledgments — 23 December 2026

The shared patch and command helpers now block online fallback when the
runtime reports offline mode but the bridge is missing. Null, thrown,
rejected and malformed replies leave the save unconfirmed. A confirmed local
patch no longer promises automatic synchronization while Sync is off.

A local Node smoke check exercised both helpers for online mode, absent
storage, four uncertain outcomes and successful queueing. These checks do
not prove native receipt recovery after process death. See the
[action matrix](ANDROID-LOCAL-FIRST-COVERAGE.md#action-coverage)
for the separate module gaps.

## Workflow draft recovery — 23 December 2026

At `deaa585c`, six workflows passed. [Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51400656895)
stopped at three React lint errors in construction payment defaults.
Following the access lifecycle fix in `e1baaa5d`, queued phone writes now
recheck edit access inside the storage callback. A restore validates the
complete revision set before applying any industry. A changed or missing
known draft blocks editing and leaves stored rows untouched.

Five workflow draft cases passed locally through Node's test runner with
an assertion adapter, including access revocation and atomic recovery.
Full Vitest, packaged Android, physical upgrades and production signing
remain separate gates. This change does not publish company settings.

## Field/feed cumulative CI follow-up — 23 December 2026

At `4caccb076b5bae0c1542aca5bd08749b509e0cb3`, six of seven required
workflows passed, including Android hybrid, APK build/lint and unsigned
packaging. Production signing was skipped. [Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51373863899)
passed database verification, generated types and builds, then stopped when
the marketplace delivery suite imported the unrelated server-only inspection
photo verifier (379 test files passed, one failed to load). The audit and
recovery steps after the failed check were skipped.

Commit `ab494623a882b1161a8ba9cc7692905631b0e5f8` isolates that dependency
in the marketplace test and asserts that no supplier request invokes it.
The production server-only guard and canonical receipt assertions remain
unchanged. The corrected source requires its own complete CI result.

Git ancestry confirms PR #747 head
`4f36b072ff9715da557d8afd73411c2f4cad7ded` is already included in this
branch. Handset notification, permission and call validation remain open.
The [remaining action inventory](ANDROID-LOCAL-FIRST-BLOCKERS.md), physical
upgrade/performance checks and production signer gates are not cleared by
these results. Keep PR #748 draft and both production channels unchanged.

## Continuation on 23 December 2026

The inspected baseline is `99b568c500d34ea081258e7e0a7150779f82e80e` on
PR #748. The first continuation checkpoint,
`d66c40f70762eca531ae9f1b0ab706c6f5d8c19f`, passed all seven required workflows.
Its [Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51342333271)
passed 2,772 tests in 288 files with isolated PostgreSQL, followed by 42 browser
passes (93 configured skips) and eight recovery passes. Its
[Android hybrid run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51342333197)
passed packaged online/offline scenarios and all six isolated emulator upgrade
stages. Its [APK run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51342333251)
passed native JVM checks, assembly, lint and unsigned channel verification.
Later changes below require their own cumulative CI; earlier green artifacts
do not verify a later source tree. Production remains blocked by the unfinished
module and device gates below.

- **Lead classification:** the shared Service category control can queue an
  exact-lead, exact-version change from its saved detail. Native admission checks
  current directory membership, the independent detail grant, view/manage rights,
  lifecycle and enabled service choices. The queue keeps one request per lead.
  Pending or uncertain work remains visible and does not change the displayed
  authoritative category. Delivery uses the existing tenant-scoped CRM action,
  rejects inactive industries and requires acknowledgement of the exact lead ID.
  Lost responses retain the existing delivery-review hold; they are not replayed.
- **Cutlist settings:** the bundled settings form waits for its saved phone draft
  before allowing edits. A pinned writer and source comparison protect another
  editor's changes. Valid settings are retained as an unsubmitted draft; read and
  storage failures remain visible, and restoration never updates company settings.
  Native creation and defaults writes require explicit `canCreate` and `canEdit`
  grants respectively, in the current company. Older snapshots need a refresh.
  Denied pending rows remain stored, and background delivery checks those grants.
- **Storage and media:** document retirement now leaves a durable SQLite tombstone
  before removing legacy files, so a failed transaction preserves the old copy
  and an interrupted retirement cannot reimport stale data. Media downloads check
  Sync consent, owner and session before dispatch and after the response. A late
  response from an older session cannot retire the current owner's cache.
- **Original release publication:** all seven latest successful PR workflows and
  their required jobs, including the emulator rehearsal, must match the tested
  commit and selected APK run. Missing, skipped, failed, stale, incomplete or
  changing evidence blocks publication. The workflow rechecks this evidence and
  the current main source immediately before publishing signed bytes.

The baseline local Vitest run passed 2,624 tests in 242 files; 21 integration
checks in 19 files were skipped without a local PostgreSQL test service. The
baseline Business App TypeScript check passed. The focused lead command/action
run passed 41 tests across three files. Native JVM, emulator and packaged browser
results come from the cumulative CI above: this workspace has no Android
SDK/device, and the pinned Chromium download is blocked by the network service.
No handset performance, live provider calls, signed customer upgrade or
production deployment is claimed.

The cumulative checkpoint `cf0b1789b775203f07123572f64628abde914913` subsequently
passed all seven workflows. Its
[Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51346799540)
passed 2,916 tests in 310 files, including the real certification/reopen race.
Its [Hybrid run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51346799552)
passed packaged browser and isolated emulator checks, and its
[APK run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51346799717)
passed native compilation, JVM, lint and unsigned packaging gates. The prior
`d610822` APK job passed after retrying an HTTP 429 dependency-download failure.
These artifacts remain development evidence, not production-signed releases.

At `4207beb8243960167620adb17af5e93fc8b934c7`, packaged browser and emulator
checks passed. Foundation passed 3,191 tests and identified one stale source
assertion that still required unconditional QC-photo deletion. The assertion
now requires the explicit uncommitted/rejected guard and rejects unconditional
cleanup. All 42 focused milestone, QC and evidence-retention tests passed locally
after the correction. All seven workflows then passed at
`637abc682b2ebb9c63b6128b7900106438e791a8`. Its
[Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51356294370)
passed 3,253 tests in 323 files, 42 browser tests with 93 configured skips, eight
recovery tests and the dependency audit.
[Android hybrid](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51356294204)
and [Android APKs](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51356294624)
passed the packaged screens, isolated emulator upgrades, native JVM, assembly,
lint and unsigned signing-input gates. The supplier and QC additions after that
checkpoint require their own cumulative validation.

The supplier and QC checkpoint `4977faed28790673872957965708c9abbaece0c6`
passed six of seven workflows. Its
[Android hybrid run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51362829229)
passed the cumulative packaged online/offline screens and isolated emulator
upgrades. Its
[Android APK run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51362829556)
passed native JVM/storage tests, build, lint and unsigned packaging; production
signing steps were skipped. Its
[Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51362829192)
passed formatting, database verification and the generated-type gate, then
stopped on three unused bindings in the packaged QC test fixture. The fixture
repair removes those bindings without changing assertions. The complete
Foundation test/build/browser sequence did not run at that head. Daily reports
and this repair require their own cumulative result.

The Daily checkpoint `f5d746c1705b738ea1b7cbded9757f03daa7d73c` passed six
of seven workflows. [Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51367243678)
passed 4,298 tests in 362 files, 42 browser tests with 93 configured skips,
eight recovery cases and database/type/build gates. Hybrid passed packaged and
emulator checks. [APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51367243929)
stopped on one Daily JSON object-key-order assertion (633/634 native tests passed).
Its repair preserves exact raw strings and array order while comparing object
structure. Later packaging/signing steps were skipped. The repair and Field/feed
batch require their own cumulative run.

The Field/feed repair `4caccb076b5bae0c1542aca5bd08749b509e0cb3` passed
six workflows, including [Hybrid](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51373863992)
and [APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51373864053).
Native build/tests/lint and configured unsigned packaging passed; production
signing was skipped by the PR workflow. [Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51373863899)
passed 4,688 tests in 379 files, then reported one supplier-delivery suite that
could not load an unrelated server-only inspection service. Its harness now
isolates that service, supplies the authenticated actor and asserts that supplier
requests never invoke inspection verification. All 29 supplier cases pass.
This repair and the material continuation require their own cumulative CI.

The current reachable action gaps are tracked in
[ANDROID-LOCAL-FIRST-BLOCKERS.md](ANDROID-LOCAL-FIRST-BLOCKERS.md). A retained
directory or a truthful unsupported-action message does not complete an editor.

### Retained material decisions and delivery

The shared Procurement material cards now provide an exact retained command for
approval, rejection, outside ordering, delivery estimates, confirming materials
received and recording an order amount. Each form saves all seven raw fields,
including unfinished dates, decimal text, whitespace and values belonging to an
unselected action. Opening, restoring or changing the form does not create a
canonical order, record received stock or settle cash.

An explicit queue action binds the complete original material state, source
generation/version and raw values to one submission UUID. Native admission and
delivery require the independent material grant and exact current source; generic
editor paths cannot rewrite, rearm, send or discard these marked commands.
The server transaction invokes the existing material, delivery and amount writers,
validates their resulting state and stores the exact original receipt atomically.
Invalid optional detail or receipt failure rolls back the state transition. The
legacy website delivery and approval controls use these same atomic boundaries.

The delivery-date policy follows the server's India day and remains separate from
immutable source identity. A day change keeps old text editable but holds an
out-of-window delivery submission. Original receipt lookup remains valid for
older command dates and never retries the write. Unrelated amount actions do not
reinterpret a retained delivery date. Current-source changes require explicit
review, followed by an acknowledged fresh draft or an archived unsent copy; saved
commands remain available when the current material disappears.

The packaged online/offline test exercises unfinished amount/date restoration,
delayed A-to-B-to-A persistence, full storage, lost save and queue replies, policy
changes, immutable original receipts after removal, and explicit current-source
restart/archive. Root protocol, loader-coherence, review and dispatch tests pass
190 cases. The native gate passes 30 new pure cases plus 183 existing regressions;
new Android SQLite/storage cases require cumulative CI. The frozen revision passes
full TypeScript, repository formatting, source lint and the complete packaged
screen suite online and offline. Its 308 changed functional cases plus the 29
supplier-harness cases pass. All 368 migration files match the isolated canonical
and generated-type gate; the Material runner passes 38 checks, including eight
actual competing-session scenarios. Exact-source cumulative CI remains required.
Ordering delegation and supplier cash settlement remain distinct open workflows.

### Further workflow and recovery fixes

The next continuation retains the same React/Kotlin architecture and canonical
server writers. Its changes require their own cumulative validation:

- A newly queued cutlist creation is immutable. Later panels and unfinished unit
  controls belong to a separate encrypted draft bound to that exact original
  request. The draft is committed before the editor enables its controls. Native
  admission and ordinary history cleanup preserve both rows; an older client
  cannot silently drop the child or rearm a sending or uncertain creation.
  Continuing in the synchronized project is an explicit operation, requiring its
  actual receipt, current project/version, matching original document, current
  edit rights and no competing draft. Promotion preserves the same draft and raw
  controls and does not submit a server mutation. Cross-menu recovery cannot split
  the paired source; those copies remain retained for review.
- The project timeline renders the saved quotation execution order, including
  intermediate quality checks, with original work/check indices. Early QC still
  requires the matching passed check and an authorized reviewer or owner. Legacy
  unordered stages retain their final-stage QC gate. Stage-wide material requests
  with a null activity index no longer appear as requests for work item zero.
- Authorized project managers can reach the existing legacy stage-payment link
  control and signed-agreement upload from the shared project workspace. Existing
  immutable quotation links, contracts, recorded signatures and server financial
  rules remain authoritative. Rendering these controls creates no payment,
  agreement or other server record. These UI repairs do not supply missing native
  adapters for authoritative project actions.
- A signed agreement whose advance proforma was not created has an explicit retry
  through the existing writer. It requires current signed scope, the matching
  contract and quotation revision, the verified owner, project management and all
  invoice create/manage/issue grants. It retains the quoted percentage and does
  not create a receipt or mark an advance paid.
- Media caching, WhatsApp attachment checkpoints and billing range downloads pin
  the initiating session, owner and menu through responses and queued cache writes.
  An old response cannot invalidate a newer session's partial download merely
  because it returned a range error or failed validation. These checks retain
  the existing encrypted media formats and Sync consent requirements.
- The ordinary Vitest configuration includes all business-app test files, replacing
  the filename allow-list that omitted existing module suites. Historical source
  assertions are updated for the current shared components without removing SQL,
  authorization, payment, confirmation or isolation checks. Newly exposed workflow
  defects above receive behavioral or rendered-component regression cases.
- The Android upgrade rehearsal additionally creates an encrypted draft, forces a
  failed retirement transaction, then leaves an authenticated legacy backup after
  a successful retirement. Codes 39 and the hosted recovery code 40 must retain
  the committed absence and a separate pending draft, and reject the older editor
  generation. The workflow requires this evidence marker at every verification
  stage. This remains a synthetic isolated-package rehearsal with a debug signer.

### Retained construction stage commands

The shared Start, Pause, Resume, Submit for QC, Reopen and Site Preparation
Complete controls now open a dedicated retained phone command. Selecting an
action saves an unfinished choice; it does not submit it or change the stage.
Explicit **Queue saved stage command** binds the original project, stage,
generation, agreement context, committed revision and action to one submission
UUID. The native worker owns dispatch and read-only receipt recovery. Generic
phone saves cannot create, change, rearm or discard either marked commands or
unmarked copies of this operation, including in hosted recovery mode.

The source projection follows the canonical role-filtered construction inventory
and checks its exact visible titles and execution states against the rich
workspace. A watchman's hidden stage inventory does not manufacture write
capability or prevent independently authorized historical receipt lookup.
Native source indexes keep current membership and the independent project lease;
they do not decode unrelated project bodies to authorize a command. Transfer
inventories beyond the 12,000 reusable-row window preserve the complete incoming
stage collection rather than truncating it.

The additive lifecycle wrapper invokes the existing construction writers inside
the same project lock used by source invalidation. Stage generation and committed
revision checks detect delete/reinsert, status changes that later return to their
old value, changed agreement scope and changed prerequisites. A canonical result
must match the exact next revision and expected status before its immutable
actor/submission receipt commits. A rollback commits neither receipt nor source
revision. Current certificates still require the existing formal corrective
workflow; queued actions cannot certify work or record payment.

Lost save, queue or transport acknowledgements retain the original choice and
disable implicit replay. **Check original server receipt** requests a bounded
native lookup and remains safe when the existing background job has already
passed its receipt scan. A valid historical receipt acknowledges only that
original command. Explicit review refreshes the lifecycle source while preserving
neighboring mounted forms, including failed-write input. Starting another command
archives the acknowledged or eligible unsent earlier copy and opens a blank action
selection; it never queues the new choice automatically.

The packaged stage scenario runs the actual shared React controls online and
offline through storage denial, capability denial, document reload, repeated
taps, lost replies, immutable pending work, receipt review, source changes,
explicit blank restart and preservation of a neighboring planning tail. Local
Chromium and isolated PostgreSQL tooling are now available for these checks;
Android application/SQLite cases and the cumulative release build still require
their exact-commit CI gates and physical-device acceptance.

### Explicit cancellation before stage dispatch

Phone saves can inspect an original retained stage command even when its stage
has been removed or its write grant has changed. A separate native channel
requires current project read access, the original owner/menu/generation and an
exact source/queue relationship. Cancellation is offered only when both retained
records prove the command was never claimed or dispatched. Sending, attempted,
malformed or uncertain commands remain held for their original server receipt.

The explicit cancellation atomically archives the full original source and queue
bytes, records a terminal cancellation and removes only the matching active slot
and queue row. It neither contacts the server nor changes stage status. A lost
reply retries the same cancellation UUID and proof token; a verified archive can
answer that retry without cancelling newer work. Later stage acknowledgments do
not invalidate the earlier archive. An encrypted locator inventory keeps these
copies discoverable in Phone saves after restart, including deleted stages, and
every history read rechecks current project access.

Local verification passed 119 focused TypeScript checks, full Business App
typechecking, targeted lint and formatting, eleven pure native cancellation
checks and the packaged Phone saves scenario online and offline. The packaged
scenario covers an attempted-command refusal, a removed-stage unsent command,
lost cancellation acknowledgment, exact retry and history access after restart.
The cumulative native and packaged Android gates also passed at `637abc6`,
including the storage/bridge regressions. These checks do not establish a signed
customer upgrade or physical-device recovery.

### Retained project supplier requests

Approved project materials now use the shared supplier controls with an encrypted
phone draft in the bundled app, regardless of connectivity. Opening the control
does not select or save an offer. Each saved selection retains the original
material quantity and unit plus the exact product, seller, currency, price,
minimum quantity and source versions. A bounded authorized source projection is
checked before and after the rich project loader; mismatched display values or
incomplete inventories deny the write capability. Native sources are indexed
and bounded to 250 materials and 100 offers. Mixed currencies and self-supplier
offers fail closed.

Explicit queueing uses one stable submission ID and the existing canonical order
writer. The database transaction checks current project and purchase authority,
locks all quoted dependencies, and returns the original exact order receipt.
Repeated or uncertain delivery cannot create another order. Supplier acceptance,
payment and physical receipt remain separate server decisions. A later supplier
rejection can make the material eligible again, but does not rewrite the earlier
quote or receipt. Starting another request archives that copy and opens an empty
selection against the newly reviewed source. Changed unsent terms also require
explicit archival restart; they cannot silently replace the retained price.

Phone saves exposes retained requests and original receipts even when the
material is no longer an eligible source, provided current project read access
still exists. A separate native cancellation operation accepts only a proven
never-dispatched request. It atomically archives source and queue, preserves the
original quote and stable cancellation identity, and does not contact a supplier.
Attempted, claimed or uncertain requests remain available for receipt review.

Focused local verification passed 118 backend tests, 186 shared UI/channel tests
and 92 root loader/protocol/review tests. The full canonical PostgreSQL suite and
nine real concurrent-session scenarios passed. Twenty-nine new pure native tests
and 34 existing lifecycle/cancellation regressions passed; three new Android
storage/bridge tests compile and await cumulative CI. The actual packaged supplier
controls passed online and offline through storage failure, lost save/queue
replies, original receipt recovery with a removed source, later supplier rejection
and explicit new-price selection. A frozen Marketplace checkout also passed full
Business App typechecking and the complete packaged shared-screen suite in both
network states. These results do not prove production signing,
physical upgrades, or completion of unrelated procurement and stock actions.

### Retained on-site QC findings and photographs

The bundled inspection controls now retain an independent encrypted draft for
each exact project, stage and check item. The shared form begins without a
result, photograph or on-site confirmation. Raw remarks, including unfinished or
invalid text, remain saved separately from the canonical command. Queueing waits
for the last raw write; reversing an edit while an earlier save is pending cannot
submit that earlier value. Field-check identity, performer, decision eligibility,
source generation/version, current project role and photograph inventory are
rechecked before delivery. Passing still requires the canonical passed field
check, ordered-stage rules and a permitted reviewer; certified work continues
through its formal existing workflow.

Photographs have their own encrypted chunk lifetime. A partial import retains its
original filename, upload UUID, descriptor and committed offset. After reopening,
explicitly selecting the same file resumes only its remaining chunks. The complete
size and SHA are verified before queueing and before previewing retained uploaded
bytes. Existing-photo links explicitly open the current project photograph;
saved metadata alone does not establish that the current URL still contains the
original bytes. Generic draft cleanup cannot delete QC attachment records.

Each submission freezes the exact finding and evidence under one UUID. An
uncertain or attempted command can check only its original receipt; it cannot
re-upload the photograph or repeat the mutation. An accepted receipt preserves
the actual review and photo IDs and the original values, even if the current
source later disappears. Starting another finding requires explicit current-source
review and returns a blank form. Proven never-dispatched findings can be archived
with their full original attachment and a stable cancellation ID. Saved findings
and cancellation archives remain discoverable under current project read access.

R2 evidence now requires server-verified byte metadata bound to the actor,
submission, upload or media generation and descriptor. Only the server's scoped
service client can record that verification. Missing verification credentials
refuse an R2 upload before PUT. Uncertain PUT, verification or canonical outcomes
retain the object for recovery. Database-backed media uses its recorded bytes.
The migration also permits a complete bounded R2 descriptor with empty inline
bytes, fixing the existing R2 registration constraint while preserving the
inline-byte limits and project/photo foreign keys.

The receipt wrappers serialize fresh submissions before acquiring the project's
foreign-key lock. This repairs a distinct-submission lock-upgrade race while
preserving exact original receipt recovery and canonical authorization. Native
multipart delivery checks current owner, session, Sync consent and source
permission at every chunk, including after the local chunk read.

Local verification passed 251 shared UI/channel/evidence tests and 154 focused
loader, API and source-review tests. The actual packaged QC form passed online
and offline with storage failure, lost save and queue replies, rapid edit
reversal, removed sources, explicit blank restart and interrupted original-photo
import. The full canonical database suite, official generated-type check, 60 QC
transactional assertions and 18 competing-session assertions passed. Native
compilation and 97 pure regressions passed, including 34 QC cases and 63 existing
supplier/stage/index/cancellation cases. The mixed 17,850-row inventory preserves
all 2,000 QC sources and 1,500 photo descriptors; indexed selection does not read
unrelated bodies. The three new Android storage/generation cases subsequently
passed in the APK workflow at `4977faed28790673872957965708c9abbaece0c6`.
These checks do not establish handset recovery,
production signing or completion of unrelated inspection-register operations.

### Retained daily progress reports

The shared Site reports form now saves all eight original fields independently
of submission. Dates and worker counts remain raw text in the bundled editor,
so an incomplete date, leading zeroes or invalid count survives navigation and
storage failures. The website retains its existing date and numeric controls.
New phone reports use the current server date and zero current workers, with no
inferred tomorrow worker count. The canonical writer still enforces current
manager/site-engineer authority, the execution phase, its seven-day lookback and
one-day forward window, field limits and the 16,000-byte input bound.

Reports are independent append operations. An explicit **Start another daily
report** can retain a pending, uncertain or acknowledged original and open a new
blank report while disconnected. Each queued report keeps its own submission
UUID, exact source generation, all eight raw strings and original receipt. A
second report does not overwrite or rearm the first. Receipt checks for an older
entry address its original UUID and token and cannot replace the current raw
form. A verified acknowledgment updates only that original entry. Receipt lookup
remains available under current project read access after its date has aged out
or execution/write permission has changed.

The reporting source generation changes when canonical site state changes phase
or is deleted/recreated. Other reports, manager reviews and unrelated project
updates do not retarget an unfinished report. The server date policy is separate
from immutable submission identity. A date-window change keeps raw fields for
correction; a changed reporting phase requires explicit archival restart. Native
admission and delivery retain the current project, owner, storage and Sync checks.
Only independently proven append-only reports can avoid another daily report's
uncertain-delivery hold; legacy or dependent site writes retain their holds.

New bundled reports cannot enter the old generic report command path. Earlier
commands remain retained without invented receipts or silent conversion. The
legacy website path now requires the canonical report ID/action acknowledgment,
and a cache-refresh error after acceptance no longer reports the save as failed.
Queued reports do not increase the displayed authoritative report count or imply
manager approval, construction progress or financial acceptance.

Local verification passed 101 backend schema/data/delivery tests, 190 shared
UI/channel/rendering and existing regression tests, and 111 loader/API/review
tests. Canonical database and generated-type verification passed, including 65
transactional assertions and 12 real competing-session scenarios. The packaged
form passed online and offline through invalid raw inputs, full storage, lost
save/queue replies, a pending edit reversal, two queued reports before either
acknowledgment, an unchanged third draft during older receipt recovery, an aged
date window and explicit blank restart after a phase change. Actual native
compilation passed for all thirteen changed/integrating production classes and
five test classes. All 128 pure native tests passed: 31 Daily cases plus 97
existing QC, supplier, stage/index and cancellation cases. Four new Android
SQLite/generation tests compile and still require execution in cumulative CI.
Physical-device behavior, production signing and exact-source CI results remain
required for this checkpoint.

### Retained field work, activities and checks

The shared timeline now retains each original work/activity/check identity,
including nine raw form fields, unfinished measurements and selected evidence.
Kinds remain distinct at the same stage/index. Immutable UUID commands use the
canonical work/checklist writers with their existing role, order and certification
guards. Exact original receipts recover lost replies without replay. Changed
sources require review; explicit restart preserves original history before using
current source values. Partial photo imports retain their identity and bytes.
Only actions that consume a photo require its completed upload. Legacy bundled
work/checklist drafts remain visible and held without silent conversion.

Actual packaged controls passed online and offline through unfinished measurement
recovery, raw whitespace/leading-zero values, A-to-B-to-A pending edits, full
storage, lost save/queue replies, receipt lookup after source disappearance,
acknowledged restart and same-file interrupted photo recovery. Queuing fabricated
no canonical progress and issued no browser HTTP mutation. The dedicated
API/loader/review run passed 216 tests in five files; Field and neighboring suites
passed 281 tests in fourteen files. Counts overlap and must not be added. Database
verification passed 44 transactional assertions and eleven real-session races.
Business type generation, TypeScript and owned-source lint passed before capture.
New Field and feed Android storage tests compile but require cumulative CI
execution. Device recovery, final-source gates and production signing remain open.

### Persistent project change feed and complete projections

Project refresh now has a bounded database journal with explicit source generations
and commit-ordered revisions. Deferred collectors lock affected heads in stable
order and assign revisions with canonical writes, including deletes. A late
transaction cannot disappear behind an earlier sequence high-water mark. Direct
project, tenant and global dependencies invalidate the projection. Generations,
expired journal windows and incompatible checkpoints require complete snapshots.

Opaque checkpoints bind actor, company, exact project/module, projection generation,
committed source, authority and content version. Unchanged refreshes recheck current
membership/project access, identity, company and navigation context. Relevant time
boundaries invalidate the projection, including curing, midnight, Daily report
windows and expiring access. Missing signing configuration falls back to complete
authorized reads without invented checkpoints. Strict reads reject failures,
malformed results and incomplete/truncated inventories; tasks are fully paginated
with exact counts. Audited permission denials have explicit panel explanations.
A changed-only probe cannot advance a checkpoint. Complete projections require a
second source/authority check before a checkpoint is issued.

Native SQLite application commits checkpoints, records and authority atomically.
Compare-and-swap also binds the prior lease/checkpoint, so stale refreshes,
renewals and denials cannot overwrite or retire newer projections. Unchanged
renewal reads only the header; full resets reuse no old inventory. Failed sealing
or revoked access rolls back the transaction. Retirement persists a tombstone
before legacy cleanup. New transactional Android tests still require exact-source
CI. Other module feeds and the complete normalized domain database and mutation
journal remain production blockers; the present store has encrypted indexed bodies.

### Committed QC evidence and download destinations

A successful QC finding or media registration now remains successful if cache
refresh fails. Lost or malformed transport acknowledgements retain evidence;
cleanup is allowed only when an explicit database refusal or pre-command failure
establishes that the finding did not commit. Reused photos are never treated as
new temporary uploads, and a malformed discard acknowledgement cannot authorize
deletion of the cloud object. The project-scoped QC photo foreign key prevents
deleting referenced media. Historical missing references are retained and
reported for evidence recovery; they are not erased or relabeled during migration.

Document-provider failures also retain the incomplete destination for explicit
user review. An older export cannot delete a URI that a newer chooser selection
may be using. This complements the existing owner/session checks around provider
open, write, close and cache checkpoints. These evidence and stage changes require
their own cumulative CI and the physical signing and upgrade gates. Retained
supplier requests and QC-form adapters are described in their sections above.

## Running the validation build

### Local-first APK for handset testing

The Android APKs workflow now explicitly enables the bundled workspace for
configured debug builds and retains the isolated local-first validation mode
when Firebase is unavailable. The `business-os-native-local-first-test`
artifact contains the APK and source/package/runtime/version/signing-certificate
and SHA-256 evidence. The workflow verifies the packaged marker, application
identity and bundled assets before uploading it. Its test-only version code
increases with the workflow run number; neither production package nor release
feed changes. A debug certificate can differ between runners. Do not uninstall
or clear an existing test installation to resolve a signing mismatch; an
in-place or in-app test upgrade requires the same authorized test signing key.
Production upgrade evidence and all existing release gates remain mandatory.

Use the repository's Node and pnpm versions and install dependencies from the lockfile. Gradle runs the frontend bundler before packaging Android assets. From the repository root run the following checks.

```sh
pnpm install --frozen-lockfile
node apps/android-app/runtime/build.mjs
pnpm exec playwright install chromium
node apps/android-app/runtime/check.mjs
node apps/android-app/runtime/check-workspace.mjs
node --test apps/android-app/tests/*.mjs
pnpm exec vitest run
cd apps/android-app
gradle -PbusinessOsCompileOnly=true :hybrid:testDebugUnitTest :hybrid:assembleDebug
```

The compile-only application has a distinct package and no production Firebase registration. For integration testing, point the build at an isolated HTTPS deployment of this branch using the businessOsOrigin Gradle property. Use a test company and a user with quotation creation permission. Enable Sync, allow an authorized workspace refresh, then long-press an empty dashboard area and select **Create quotation on device**. Repeat with Sync disabled and with airplane mode. Never test against live customer phone numbers.

The Android route reads a Keystore-encrypted snapshot and serves bundled React and CSS. The website and device use the same quotation form, lead classification, package selector, SFT calculations and field validation. Only the device route forces local saves. The existing native document worker submits eligible operations. A local draft PDF uses Android printing. Official issuance and the combined creation of a new custom quotation still require their hosted workflows.

## Scope and runtime

Review date 22 December 2026. Draft PR #748 already includes the ancestry of #747 through 4f36b07. No duplicate permission patch is needed. The earlier checkpoint feac325 was followed by four commits through 7fa7d4d. That head already included record transfer and storage, extended grants, pricing draft recovery, APK verification and additional local routes. This work builds on that implementation.

The APK serves the shared React views and CSS on the signed-in origin. Kotlin validates routes, company, menu, workspace identity and the target record before handing data to the WebView. Unknown paths or parameters can still use hosted navigation. WhatsApp keeps a separate document for the native call lifecycle. The shared app keeps five mounted views, or eight on devices reporting at least 6 GB. A return to a cached URL checks the encrypted version and grant before reusing React state. Up to 40 scoped scroll positions and explicitly supported Settings and Projects filters survive eviction in encrypted storage. Restoring preferences requires the same content version. Other arbitrary form state is not persisted by this mechanism.

### Shared project workspace

Project root, overview, milestones, timeline, procurement, designs, documents, payments, labour and team routes now use `ProjectWorkspaceView`, the same header, tabs and panels rendered by the website. Client sharing uses the same serializable view and permission-checked loader. Formatting functions no longer import server data loaders into the packaged bundle. Checks and execution keep the existing `sites` renderer and its cache format; this change does not claim a completed local implementation of every linked project command.

The authenticated module API serves one `project-workspaces:<UUID>` resource at a time. Background reads call the existing project loader in an explicit read-only mode, so loading a saved timeline cannot initialize stages or bind payment records. Each project has its own version, encrypted indexed detail, permission header and 24-hour grant. A projects-directory grant is a separate seven-day membership boundary and does not authorize financial data, photos or edits by itself. Sync rotates through at most 12 projects per pass from the existing directory of up to 250 authorized projects, with a persistent cursor. Directory reconciliation immediately retires removed project caches while preserving pending operations and staged files.

Canonical path checks reject encoded aliases, repeated slashes and unsupported extra segments. Payment routes require the current project payment permission, including the unchanged-version path and activity resume. A supported project whose grant is unavailable shows a local verification screen instead of falling through to older saved HTML. On resume, the mounted workspace asks the native bridge for its current version and permission data; an unchanged result preserves React form state, scroll and history. Ordinary data freshness cannot extend authorization.

Bundled project header edits use the current authorized project record and version for the five supported fields: name, site address, city, region and notes. Older recent-record descriptors cannot override revoked management permission or a changed record version. These edits remain pending until the existing authenticated server operation acknowledges them. Project creation, removal, approval, contract activation and direct financial commands still need their own local adapters or authoritative online workflows.

Existing project work-date saves now require the canonical `project_stage_item_schedule_save` response to contain `saved: true` and exactly the next schedule version. Missing, malformed or mismatched receipts remain unconfirmed. A cache-refresh failure after a valid receipt no longer obscures a committed save. The original date and note inputs, role checks and canonical planning transaction remain in place. Thirty-three focused behavioral tests passed locally and in Foundation CI at `a0401a59b4e9e4cae683808a0eccd3660b07bb86`, where all seven workflows passed. The persistent raw schedule adapter below is a later checkpoint requiring its own verification.

### Saved project item schedules

The shared project date editor retains its existing dates, note and quick-date controls. The bundled app now opens an independent encrypted raw draft for the selected canonical item only when the user opens that editor. Rendering closed items performs no draft bridge reads. Closing an editor, returning to a retained project Activity or receiving newer project props does not replace its original binding or entered text. Missing source metadata, changed permission and a changed source hold that form for review.

The additive, read-only `project_stage_item_schedule_context` RPC returns the current project scope, a complete source inventory and the existing database planning capability. The first grant covers canonical work and check items at indices 0 through 49, matching the existing writer's eligible domain. Only an absent joined schedule row produces version zero, null dates and an empty note. Existing rows retain their exact version, dates and note, including the maximum PostgreSQL integer version as read-only data. Malformed canonical titles or source rows fail the read; titles are not silently relabelled or trimmed.

The mobile loader reads that projection before and after the existing read-only project load. Changed sources or planning capability reject the response. It verifies the complete work/check keyset and exact titles against the displayed stages, then replaces eligible stale rich-plan rows with the authoritative saved values. This avoids presenting a failed schedule read as an unscheduled item. Other historical plan rows remain data and do not authorize a new target. The full inventory is bounded to 11,999 sources, reserving one native record for project detail; an oversized inventory fails instead of being truncated. The API's separate fresh organization-membership check still runs before any module grant is returned.

Schedule sources are normalized separately from the commercial project detail. The native reader obtains the selected source index and its storage stamp together. Raw saves and claims do not need to decode the full project body; opening or explicitly restarting a saved item reads its own source body when needed. Older incomplete indexes rebuild from their exact source row once before reuse. The independent 24-hour project grant, current seven-day project-directory membership, owner, company, menu and exact current source remain required.

Explicit Save derives one fixed `schedule` command from the pinned raw fields. Its immutable target includes project, stage, kind, index, canonical title and the original version. A stable submission UUID and protected native marker bind the queue row to its raw draft. Generic writes cannot create a replacement typed row, convert an unrelated legacy row or rearm uncertain or completed evidence. Existing pending legacy schedules retain their drain path. Same-item pending work, uncertain project work, legacy holds and newer durable acknowledgements prevent competing submission. Queuing does not change the displayed saved version, close the form or imply server acceptance.

Foreground and background delivery share the durable claim path. Acceptance requires the exact operation, project, stage, kind, index and the canonical committed next version. Bare success, a mismatched receipt, transport loss or an interrupted claim holds the original copy for review. The confirmed version remains in the raw source after ordinary done-row cleanup. A successful transition adds refresh hints for the project directory and that project's detail without extending their authorization leases.

**Review saved dates** is an explicit item-level inspection. It cannot discard a failed write or a local tail that has not been durably saved. It refreshes only the selected editor's binding after reviewing the current descriptor; it does not remount the whole Project Activity or reset another inline form. During this targeted review the rich project body remains mounted, so removing another source cannot discard that item's failed-write text. Only the schedule source metadata and verified lease/version change, after checking the unchanged non-schedule authorization descriptor. A schedule grant loss holds the editors; a broader authority change follows the existing access-lock path. The retained-body marker requires a full descriptor on later ordinary navigation instead of treating the older body as newly fetched data. An acknowledged old copy or an eligible never-submitted older copy can be archived and replaced with the exact current saved dates and note through one storage transaction. Uncertain submissions remain held. Archive-and-start creates no queue entry or network job, and a missing native capability keeps the original copy visible.

The initial focused server, source-coherence, loader and receipt suites passed 120 tests across four files. The phone-helper suite passed 80 tests, including 12 new schedule cases, and strict helper/test TypeScript checking. The shared source, form, review and authority policy suite passed 65 cases. Twenty-seven additional native cases cover source, draft, queue, generation and project-refresh hints. The independent PostgreSQL integration exercises source completeness, exact absence, immutable planning history, stale version/title rejection and current role, project, membership and entitlement gates. At `43c3ecfe2efb910b8722ac964bdf75c42a237f74`, the packaged inline draft, recovery and item-isolation scenarios passed online and offline, alongside the emulator, native JVM, APK and application type/build gates. Foundation stopped on a test-import lint error, repaired in `9e779e524dd0bac20cb18301ec4687f1f5593da8`. That repair's APK run was blocked by HTTP 429 while downloading Robolectric; later checkpoints passed JVM and packaging again. The independent schedule SQL suite passed completely at `ad62ba3cc4ac2f31fae6536ba84535431783403a`, after the inactive-project fixture used the schema's actual `inactive` status. That head still had the separate receipt-fixture failure described below. Broader execution changes, task creation, dependency changes, daily reports, approvals and physical-device verification remain separate work.

### Schedule receipt recovery

New protected phone schedule submissions send their original stable UUID to the additive `project_stage_item_schedule_commit` RPC. The database stores the originating actor, organization, exact canonical request and original committed next-version receipt in the same transaction as the unchanged planning writer. Concurrent identical submissions share that receipt and create one planning history entry. Reusing the key for a different project, target, base version or entered value is rejected. A failed transaction leaves no accepted receipt or placeholder. Later independent edits do not change the original receipt.

The separate `project_stage_item_schedule_receipt_read` RPC requires the originating actor and current project read access, then compares the full original request. It never invokes the writer, inserts a claim or waits on an uncommitted claim. A missing receipt is unknown. Write permission may have changed, or the source item may no longer exist, without making a real historical receipt belong to a different request. A revoked project read grant or inactive project prevents the lookup. The private receipt table denies direct authenticated reads and writes.

The HTTP endpoint uses distinct `project-schedule` and `project-schedule-receipt` kinds, both carrying the original submission UUID and frozen input. An older endpoint rejects these unknown kinds before dispatch. A receipt lookup is never represented by an optional flag on the legacy `site` kind, since an older parser could ignore that flag and execute a write. A missing RPC or unavailable endpoint does not fall back to the legacy writer.

Only a successful new durable claim records receipt support in both the protected queue marker and its raw source. Previously uncertain rows without that recorded support remain held; the app cannot retrospectively attribute a legacy save. During existing Sync-on passes, foreground and native senders may check at most four eligible uncertain rows with a one-minute cooldown. Lookup uses a separate read timeout and creates no retry job or mutation. Missing, rejected, malformed and wrong-version results preserve the source and queue bytes unchanged.

Preparation binds the original source, epoch, queue row and current owner/menu generation to ciphertext stamps for both the project directory and its independent 24-hour detail grant. The narrow header reader does not decode unrelated project records. Only the exact seven-field acceptance receipt can atomically acknowledge the original source and queue under unchanged stamps and current read authority. The original raw dates, note, target and submission ID remain retained. Confirmation releases that uncertain hold and adds refresh hints; it does not adopt a newer form binding, restart the editor or submit another command. Explicit review and archive-and-start retain their existing role.

The focused server/action, delivery and wire-protocol suites, with operation and quotation regressions, passed 214 tests across six files locally. The phone-helper suite passed 92 cases and strict TypeScript checking. Twelve new native cases cover reconciliation, current read grants, all four ciphertext-stamp races, rollback, bounded selection, zero unrelated body reads and the actual outer bridge's Sync-off rejection; the existing generation test also covers both receipt actions. The independent SQL harness checks 30 behavior markers, while a separate generated local database exercises four concurrent-session outcomes. The new packaged lost-response and receipt-lookup scenario passed online and offline at `ab24189108f4789edd7f590818ca9d7554998f1f` and `ad62ba3cc4ac2f31fae6536ba84535431783403a`, alongside JVM, emulator and unsigned APK checks. The latter head also passed real PostgreSQL concurrency testing. Its normal receipt suite stopped at a test assertion that attempted to call a private helper while authenticated. The one-line correction in `970e43ad2070aaf123fe678b8031bfa1ab5fd02f` checks the existing public capability context instead, preserving the receipt and rejected-write assertions. All seven workflows passed at that exact repair. Foundation passed 2,393 tests across 243 files, including both normal and concurrent receipt integrations and the independent source schedule suite, followed by 42 browser tests with 93 configured skips and eight recovery tests. These results precede the Gate additions below.

### Saved gate and curing register entries

The existing **Curing, Security & Gate Register** on the project Labour tab now has a saved phone form for its five canonical entry kinds: labour, curing, material delivery, security round and visitor. The shared drawer retains the website fields and layout. It opens the independent native source only when explicitly opened; closed drawers do not read a draft. Unfinished kind, description and notes remain separate from a command and survive drawer closure, retained-Activity navigation and a new document. Only a previously pinned raw save may finish after navigation away from the Labour route.

The narrow `project_site_gate_context` RPC returns the organization, project and complete current submission capability. It uses the existing site access, manager/watchman and execution-stage rules. The mobile loader reads this capability before and after its existing read-only project load. A changed or malformed result fails the projection; permission denial produces an explicitly incomplete, nonwritable capability. Gate review also checks the broader schedule and project authority descriptor before replacing only the selected Gate editor's binding. It never discards another form's unsaved text or remounts the whole project body.

Raw strings are preserved exactly, including padding and incomplete values. Submission follows the unchanged writer's literal-space trimming and Unicode code-point rules: the canonical description has 3–1,500 code points and notes have at most 3,000. Both native and API admission check the exact 16,000-byte canonical JSONB input limit. Raw text is bounded to 16,000 UTF-16 units per field, and malformed Unicode cannot replace an earlier durable copy. NUL can remain in an unfinished raw source but cannot submit. These checks neither truncate nor rewrite the saved text.

Explicit Submit atomically binds one fixed `gate_add` command to the raw source, epoch, stable submission UUID, queue row and current directory/detail ciphertext stamps. A durable claim precedes transport. Generic row updates cannot introduce, retarget, rearm or discard that protected entry. Existing legacy Gate rows retain their drain path; ambiguous site work continues to hold dependent submission. The local queued state does not imply acceptance or clear the entered fields.

The additive `project_site_gate_commit` RPC wraps the unchanged canonical site writer. A private immutable receipt binds the originating actor, organization, project, kind and exact original description and notes to the submission UUID. Identical concurrent calls produce one gate row, audit entry and original receipt. A reused UUID with different input is rejected, and transaction failure rolls back both the write and receipt claim. The separate `project_site_gate_receipt_read` RPC requires the originating actor and current project read scope. It returns only an exact historical match and never executes the writer, creates a claim or waits for an uncommitted claim.

Transport uses the distinct `project-gate` and `project-gate-receipt` kinds with the original frozen input and UUID. An older endpoint rejects them; unavailable wrappers do not fall back to the legacy writer. Only newly claimed rows record receipt support. The native reconciler accepts exactly the five-field acknowledgement containing the original project and submission IDs, `gate_add`, literal success and the server entry UUID. A missing or malformed result preserves the original source and queue. Gate and schedule lookups share the existing four-candidate pass and one-minute cooldown; they do not each get a separate budget or create mutation retry jobs.

After exact acknowledgement, explicit **Start another entry** archives the complete original source and receipt before creating the fixed blank labour form. It requires current permission and unchanged source, queue and grant stamps. A missing capability, failed local tail or uncertain command keeps the original visible. Earlier saved entries are read-only and paged; reaching the 128-copy per-source archive limit preserves all earlier copies. Generic cross-menu row recovery cannot move a protected Gate row alone and strand its independent source and history.

The initial Gate checkpoint supports one active entry per project until acknowledgement. The extension below adds independently retained submitted sources for repeated offline entries. Aggregate archive quota, complete cross-menu recovery, other curing workflows, broader site commands and physical-device validation remain open. A curing register entry is not a scheduled curing-round completion.

The final focused server, API, context and project-loader run passed 251 tests across eight files, including schedule regressions and the Gate Unicode and exact byte-boundary cases. Shared form and policy tests passed 115 cases, including 50 new Gate cases. The phone-helper suite passed 107 cases, including 15 new Gate cases, with strict TypeScript checks. Seventeen new native cases cover lifecycle, receipt, authority, generation, byte-boundary and atomicity behavior; the cumulative native JVM, compilation, lint and unsigned APK gates passed at `6e1aeee4517ecd90302efa0a1d72dc3bf57111f1`. The independent Gate SQL harness contains 48 required behavior markers and four real-concurrency outcomes. Hosted concurrency passed, and the ordinary SQL suite reached its final reset check, where the synthetic customer lacked the existing required TEST ONLY marker. The fixture now first verifies that unmarked history cannot be reset and that its receipts remain intact, then marks only the disposable fixture and exercises the original confirmed reset. Two browser fixture corrections wait for React validation/submission transitions to settle before checking or simulating transport. The combined test-only correction is `cc3f0655ca0deb1b64b7e46e2bba8630cd7c03c2`; full verification remains pending. The concurrent native-draft mode and Finance filtering changes are preserved. A transport smoke test separately executes the actual shared helper through lost response, lookup miss, exact receipt and explicit restart.

### Repeated offline gate entries

The Gate editor now distinguishes an active unfinished entry from earlier submitted entries. Explicit **Write next entry** retains the original submitted source under its original submission UUID, adds an immutable reference to the project’s retained-entry index and seeds one new unfinished labour entry. These changes commit together with the original queue and current authorization stamps. Opening the next form creates no command, confirms no earlier entry and performs no delivery. The earlier acknowledged **Start another entry** action remains available for a confirmed current copy.

The retained index and each submitted source use separate encrypted SQLite documents. The index stores identity and immutable raw fingerprints, not live delivery status. Claims and receipt checks resolve their source through the exact original UUID, epoch and raw input. Existing single-slot Gate data remains readable; its fallback proof also captures the absent child document, so moving that source while a request is in flight invalidates the older proof safely. A later read-only lookup can check the same original receipt. Submitted child proofs do not bind an unrelated active raw form, and acknowledging an earlier child does not overwrite or rebind that form.

A stable `draftId` identifies the active source across raw saves. The explicit next-entry request has its own stable UUID. Losing its acknowledgement leaves the old values visible and offers **Check next entry** with that same request. A retry may return the same untouched new seed; if another binding has already edited it, the retry fails without clearing that newer text. Missing capabilities, changed scope, an unsaved local tail or an unconfirmed source switch keep the original copy visible.

Raw text preservation and submission have separate native capabilities. Raw SAVE checks the active source and current project grants without depending on unrelated queue changes. A new entry can therefore retain unfinished text while an older entry’s delivery is uncertain. New Submit and command claims still check current capability and the project’s pending evidence. An observed submission hold remains latched in the mounted editor until explicit **Review saved entry**; a later raw-save or history reply cannot silently renew it. A confirmed raw save that discovers a submission hold keeps the fields editable. A failed raw save or an actually attempted submission with an unconfirmed acknowledgement retains the existing stronger hold.

Multiple verified protected pending Gate entries can queue independently and dispatch sequentially. A pending entry temporarily blocked by an earlier sending or uncertain operation remains pending with its source and queue bytes unchanged; it does not acquire a claim, receipt-support marker or retry job. Foreground delivery excludes that held candidate for the rest of its bounded pass. Existing sending or review entries are never rearmed by this rule. Legacy ambiguity, malformed source relationships and current authority denial continue to hold delivery.

Earlier saved entries are read-only and show Pending confirmation, Sending, Delivery needs confirmation or Acknowledged entry. Only an exact receipt adds the server entry ID. History reads cannot replace the active form’s token, values or submission admission. The retained-entry index and the older archive inventory share the 128-copy project limit; the existing global queue limit also applies. Capacity failure preserves every original copy. This is a per-project retention bound, not a complete aggregate history-storage policy.

The focused shared policy run passed 131 cases, including 66 Gate and 65 schedule cases, with strict policy/test TypeScript and changed-file parsing, syntax and formatting checks. An actual-helper transport smoke covers independent A/B submissions, a new C draft during uncertainty, lost next/submission acknowledgements, exact retry identity, rejection after newer draft edits, original receipt reconciliation, status-aware history and explicit submission review. The phone-helper suite passed 115 cases, including eight new multi-entry cases, with strict TypeScript, unused-symbol and exact-optional-property checks. Thirteen new native retention, transition and CAS cases are authored, and the existing Gate/generation cases are expanded. The new packaged scenarios and native cases require hosted execution on the combined extension checkpoint. The concurrent Finance register and native-mode helper also passed their ten focused tests locally; these are separate suites, not one aggregate test count.

### Lead detail and activity history

The website and packaged app now share `LeadDetailView`, including the profile, stage and assignment controls, follow-up scheduling, linked quotations, customer fields and history. The server wrapper uses the same loader and preserves the existing website page behavior. The phone API returns one authorized `lead-workspaces:<UUID>` resource with its detail separated from the activity collection. Complete history transfer is bounded to 5,000 activities, reads at most four pages concurrently and rejects incomplete, duplicate, cross-scope or changing-total results. It never treats a truncated history as complete.

The native reader loads the requested 25 activities and the single detail record through encrypted indexes. It verifies the exact lead, company, permission mask and page count. A complete current lead-directory membership is required in addition to the independent 24-hour detail grant. The background cursor rotates through at most 12 leads per pass; a large first synchronization therefore takes multiple passes. Removed leads lose detail access immediately after directory reconciliation. The native edit bridge accepts only the four supported fields—name, phone, location and notes—and rechecks the current management permission and record version before queueing. An old recent-record descriptor cannot authorize these edits.

The existing contact log, priority, follow-up and appointment queues remain pending operations. Full-view browser scenarios passed online and offline at `96d78709f7d30d01eb035284921c12b18c720ef2`, covering history pages, Back navigation with an unsent edit, typed edit/activity commands and permission changes. Lead deletion, imports, bulk operations, category changes, attachments and every linked quotation action are not completed by this detail-view migration.

### Quotation directory and saved editors

The quotation directory now loads a complete authorized inventory of up to 5,000 raw revisions, with bounded concurrency and checks for missing, duplicate, foreign or changing results. It groups revisions into quotation roots before pagination. The website and packaged app use the same projection and existing `QuotationDirectory` presentation: 25 distinct quotation roots per page, literal quotation-number prefix search, and the Shared filter. Shared uses each root's latest issued revision, including when a newer draft exists. Canonical customer IDs and the server's Final, manually pinned Final, eligibility and sharing results remain authoritative. Missing sharing or Final metadata keeps the existing unavailable indication; it is not inferred from the current page.

Android negotiates `format=quotation-directory-v1` on its `quotations` module requests. Requests without that format retain the earlier `{ organization, props }` response for installed APKs. The new complete directory stores one encrypted row per root, with encrypted search and revision-membership indexes. A page reads only its matching row bodies. Empty valid pages remain navigable no-results views. Earlier incomplete snapshots require refresh before the new directory renders. The new Shared view uses the same seven-day directory grant; the legacy separate `shared` module keeps its original 24-hour limit.

Saved studio routes use independent `quotation-workspaces:<revision UUID>` resources and the website's shared `QuotationStudioView`, with the same construction selector, terms, payment schedule, interior editor and contract-handoff presentation. The loader reads the exact revision and complete item inventory, rechecks its version, status and permissions, and performs no initialization or mutation. Non-construction inline preview uses the existing official renderer with that same authorized item snapshot. Its sandboxed `srcDoc` cannot fall back to a hosted frame in the packaged app; the workspace CSP allows only `about:` frames. This does not make official issuance, server exports or every editor action available offline.

The current directory must contain the saved revision as a latest active or issued candidate, and its independent 24-hour detail grant must match the owner, company, quotation root and permission mask. The native unchanged-version path, resume check and editor bridge enforce that boundary. Removed candidates lose local access while pending work remains encrypted. Foreground synchronization prioritizes the open record and its parent membership before continuing the rotating background cursor; quotation prefetch processes at most 12 candidates per pass. Historical superseded/cancelled revision navigation, revision creation, Final changes, issuing and removal still require separate adapters or authoritative online workflows.

Saved SFT measurement drafts are bound to the exact revision and version and stay in `draft` until explicit Save. Current edit and pricing capability is required to change them; a readable older draft cannot silently overwrite a newer revision. A confirmed foreground SFT acknowledgement can record the exact next version before its cached detail grant refreshes. That transition requires the same sending row, target and identity; changing an in-flight measurement still requires rejection.

Terms, payment schedules, custom construction selections and unfinished interior inputs have independent encrypted section drafts for the current owner, menu generation and saved revision. Each mounted section retains its own token across Activity hide/show, and only its acknowledged writes advance that token. Saving one section preserves the others. Capability loss or a changed revision holds the earlier values for review. Custom pricing requires the pricing capability. An unfinished interior form retains the existing edit-only draft behavior and records the pricing capability so its later loss is detectable; this does not authorize an interior price mutation.

Explicit Terms or Payments Save atomically converts that section into a typed `conditions` queue row with a stable submission ID. Custom Quote Save, interior item Save and company-package Save use the same lifecycle with the fixed `custom-brand`, `interior-line` and `interior-package` commands. Native code derives each command from the pinned saved form; browser callers cannot submit an independent replacement payload. The original inputs, including the inactive interior form branch, remain in the section document. Native and foreground delivery share the durable claim and matching acknowledgement lifecycle; generic row updates cannot replace or discard pending section evidence. An interrupted or ambiguous delivery stays in review and is not replayed. Every quotation command shares the same-revision interlocks with SFT and other sections.

The API verifies the current owner and request origin, then invokes the existing authoritative website conditions or pricing action with the originally captured revision version. Terms and Payments retain their section-specific merge and 300,000-character payload limit. Custom Quote submits only selected company rate IDs and area; the server rereads company pricing and replaces the existing aggregate line where applicable. Interior items retain the canonical decimal area calculation; company packages require active matching industry, currency and pricing-basis quantities. A receipt must contain the exact target revision UUID and exactly the submitted version plus one. The existing `save_line` transaction locks and checks that revision, increments it once and returns its UUID; a later revision read is not used to identify this save. Missing, mismatched or lost receipts remain unconfirmed. The legacy `cmd_quote` path remains compatible for earlier phone flows, while other command fields retain their previous bounds. Saving one section never advances another draft's original version.

The saved studio and its independent native grant now carry identical `quotationActions` booleans. Custom brand submission requires editable construction data, rate override, company pricing access and INR. Manual interior submission requires editable non-construction data and rate override, including other supported industries and currencies; it does not require pricing-read access. Company-package submission additionally requires pricing access. Older cached snapshots without this action mask remain readable and can preserve unfinished inputs, but cannot authorize the new submissions until refreshed. Native submit and dispatch recheck the current action mask and every selected reference without dropping removed or mismatched selections. Queuing does not clear a form, increment its displayed server version, or label a cached total as verified.

After a confirmed section save and a fresh current revision read, the user can explicitly start from the current quotation. One transaction archives the complete acknowledged slot and seeds only that section from the current server form. Earlier copies are available for read-only review, in bounded pages. The 128-copy limit does not delete history. Pending, sending, uncertain or stale unsubmitted sections cannot use this restart action. This applies to custom and interior authoring as well as Terms and Payments. Section drafts from a previous menu generation remain stored, but cross-generation section migration and explicit reconciliation of stale unsubmitted siblings are not included in this flow.

Acknowledged quotation changes write a scoped refresh hint for their directory and exact revision. A subsequent authorized refresh bypasses the ordinary two-minute data cooldown for those targets. Clearing a completed hint compares its token, so an older read cannot consume a later acknowledgement. Hints neither renew nor remove an offline grant. The foreground passes the actual open route separately from the hosted dashboard request used to maintain its session binding. The Terms/Payments, independent raw-form restoration, retained Activity hold, confirmed restart and history scenarios passed in both browser network states at `9897a8c4bd223013372db13921e19b7ee007679f`. The custom/interior authoring checkpoint subsequently passed all seven workflows at `5093ae1a7ede5f790c34662097eec36bd188bf13`, as recorded below. Browser and unit fixtures do not establish handset or production readiness.

### Saved operations milestone progress

The actual `project_milestones` register now has a bundled command at `/dashboard/operations/command/milestone_progress?id=<UUID>`, optionally with the exact project ID. The website and Android render the same `OperationCommandView` and `OperationForm`; unrelated execution commands retain their existing behavior. This action is separate from quotation-derived construction stages, their inspection clearances and project timeline state.

Each `operation-workspaces:milestone_progress:<UUID>` module carries an independent 24-hour form grant. The read-only loader uses the canonical scoped register RPC, preserves the raw source ID, organization, project, version and status, checks the target again and reads current membership. The encrypted parent register must also be complete and current, with the same ID/project/version/status. When an older register index lacks typed version/status metadata, the first changed manifest rebuilds that metadata once from the retained encrypted row; later reconciliations reuse the index without reading those business bodies. A directory entry alone cannot authorize submission. Completed or cancelled milestones can be opened for viewing, but cannot receive another progress command. Native routing rejects duplicate or unknown query parameters and encoded aliases; background refresh prioritizes the parent register and open target, then rotates through bounded active candidates.

Unfinished status, percentage and reason strings are stored independently of submitted commands. Explicit Save derives one fixed `operation` payload from that exact saved form and atomically writes the original draft and queue row under the same owner. Incomplete input remains a draft. A durable claim precedes network I/O. Current action permission, target version, pending same-target commands and older global `Edits` entries are checked again before delivery. The bundled route cannot enqueue a replacement legacy milestone command or generic operation row. Existing older queues remain readable and are not migrated or replayed by this change.

The editor endpoint reuses the existing website action and canonical `operations_task` transaction. The server checks project access and final state, requires blocked reasons, and refuses completion while milestone tasks remain unfinished. Only the matching target/entity and exactly the next committed version acknowledge the command; a later record read is not used as its receipt. Lost or malformed responses remain held with their original inputs. After acknowledgement and refresh, an explicit start-from-current action archives the confirmed copy before creating a new unfinished update. History is bounded and does not delete older copies to make room. No step silently rebases stale unsubmitted text or turns pending work into final business state. Milestone and quotation sections can finish only a pinned raw save after same-document navigation, while fresh source grants and tokens still apply. Editor replies follow the same document epoch, owner, menu and workspace lease across an in-app route change; they cannot transfer to a new document or identity.

The focused local server/module/repository run passed 110 tests across seven files. At `dd0eaa408b53f7cc0fc3071f4b443775285f37a7`, the native JVM/build/lint gates and packaged register-to-form scenarios passed, including immediate-navigation draft saving and restoration in both network states. The database gate passed the canonical exact receipt, single version increment, stale replay and final-state assertions. Six of seven workflows passed; Foundation stopped at one reserved test-variable lint error before its full application suite. The isolated rename at `7388bfb7a0dddcebe32cf4fa1a622e1498d8371a` subsequently passed all seven workflows, including 1,896 tests in 226 files, 42 main browser tests (93 configured skips) and eight recovery tests. This addition does not complete milestone creation/removal, other execution commands, construction-stage approvals, QC, daily reports or physical-device validation.

### Saved task site notes

The second fixed saved operation is `site_note` for an existing `project_tasks` record. It uses `/dashboard/operations/command/site_note?id=<UUID>` and its own `operation-workspaces:site_note:<UUID>` grant. The parent task register must be complete, current and match the exact target/project/version/status. Task-only staff can enter through their existing Task Register navigation without gaining execution-plan access. The fixed forms return to their actual parent register.

The new authenticated `operations_task_note_read` RPC returns only the allowed task identity, organization, project, plan ID, version, status, title and a `can_submit` boolean. It checks current task view access and project membership without requiring `execution.view`. The parent plan's wider row is not returned. Note eligibility requires current task manage access and a parent plan outside completed, cancelled or handed-over states. A done or cancelled task can still receive a note while its plan remains open. The loader reads this projection twice, checks current membership and includes submit permission in the independent form grant. This changes the module version when parent eligibility changes even if the task version stays the same.

The saved note retains its original whitespace and unfinished input separately from a fixed command. Explicit submit requires nonempty trimmed content and the canonical input's byte limit, without truncating the retained draft. Delivery uses the existing `operations_task` note transaction, its target row lock and expected version, current project access and parent-plan check. Only the matching task UUID, `project_tasks` entity and exactly the next version acknowledge the note. Missing or lost receipts stay held. This action uses the shared draft, claim, review and acknowledged-history lifecycle; it does not enable arbitrary operation names or turn task status into a milestone final-state rule.

The focused server/module/repository run passed 182 tests across nine files, including the existing milestone checks, restricted register navigation, changing parent eligibility, exact note receipt handling and original-text preservation. The phone helper passed 53 tests and strict TypeScript checks; fixed form codecs passed 22 tests, including the existing milestone cases. Fifteen additional native cases cover task grants, action/entity binding, same-version plan closure, index upgrade, legacy interlocks, exact receipts and transactional rollback. The packaged task-note scenarios passed in both network states at `c6eef164c502107e194235d297a8012ead173938`. CI then required two TypeScript test assertions to narrow their register result and an older synthetic task fixture to supply valid task metadata. The fixture retains its exact one-business-record-read assertion. These isolated corrections are `78c870c0be630ae6dfa4a9fc7769c174fbcc98b7` and `73d54c9d338ae2adb031efbbc6fa7574f99e2c3c`. All seven workflows passed at the corrected `73d54c9d338ae2adb031efbbc6fa7574f99e2c3c` checkpoint. Foundation passed 1,990 tests in 230 files, including the independent real PostgreSQL task-note integration, 42 browser scenarios with 93 configured skips and eight recovery scenarios. Native JVM, assembly, lint, packaged online/offline screens and the isolated emulator upgrade rehearsal also passed. Task creation, dependency changes, deletion, broader execution commands and physical-device checks remain separate work.

### Saved task status and progress

The existing compact task editor is shared between the website detail and `/dashboard/operations/command/task_progress?id=<UUID>`. Its fields remain status, percentage and reason. The number input accepts the existing six-decimal server precision, including an unchanged saved value such as `25.125000`. Connected forms reinitialize from the refreshed record/version; a native mounted editor retains its original binding and entered text when the source or grant changes.

The authenticated `operations_task_progress_read` RPC returns only task identity, organization, project, plan ID, version, status, title, current percentage and two eligibility booleans. It requires current task view and project access without execution-plan view access. `can_submit` requires task manage permission, an open parent plan and a nonfinal task. `completion_allowed` requires every predecessor to be done; a cancelled predecessor still blocks completion. No predecessor records or broader plan data are returned. The loader reads the projection twice, rechecks current membership and hashes the completion gate into `permissions.complete`. This gate can change without incrementing the target task version. It blocks completion without blocking otherwise valid partial progress.

Task notes and progress share one complete typed task membership inventory, with distinct form grants, raw sources, tokens and cursors. Their immutable commands consume the same task version. Pending or uncertain sibling work holds another submission; durable sibling acknowledgements continue to hold an older draft after a done queue row is cleaned up or its source starts a new draft. Source and sibling snapshot stamps participate in the existing CAS transaction. No draft is silently rebased to a sibling's acknowledged version.

Explicit Save derives the fixed `task_progress` command from retained strings, keeping leading-zero percentages and original reason whitespace. It checks the existing task bounds, blocked reason and canonical byte limit. The existing `operations_task` transaction remains authoritative for done/100 normalization, predecessor completion, final-state restrictions and its exact next-version receipt. Both the old inline website `siteCommand(kind:task)` and the typed adapter use the same checked commit helper. Queuing never changes the displayed task status or percentage. New bundled legacy task enqueues cannot bypass the typed form; older queues retain their existing drain behavior. A completed or cancelled task is read-only for progress even though it may remain eligible for a site note under an open plan.

Local verification passed 265 server/module/core/repository tests across eleven files, 59 phone-helper tests, and 41 fixed-form codec tests across three files. The core command code and tests, and the phone helper and tests, passed strict TypeScript checking. Fourteen additional native cases cover completion gates, shared task membership, sibling acknowledgements after cleanup, exact receipts and sibling CAS rollback. The new packaged scenario includes unchanged six-decimal submission, pending and stale sibling notes, same-version completion revocation, final and unbound forms, and explicit confirmed restart across three deliberate documents. The initial checkpoint `2abb6db4ad8b1417eece3ccb713058dfef166d70` exposed an older unsupported-route assertion and a successful form-action reset that changed the visible status after the exact raw command had been queued. The isolated repair `ce60c60ccae26681c3086fc91fd85f87f8385bf4` uses an explicit prevented submit handler and a genuinely unsupported route fixture. All seven workflows then passed. Foundation passed 2,099 tests in 234 files, including the independent real PostgreSQL task-progress and task-note integrations, 42 browser tests with 93 configured skips and eight recovery tests. Hybrid passed the original status/percentage/queue assertions in both network states and the isolated emulator upgrades. Native JVM, assembly, lint and unsigned channel checks passed. The explicit stale-unsent recovery described below is a later change and is not covered by this checkpoint.

### Explicit recovery of stale unsent operation drafts

The three saved operation forms now have a separate archive-and-start action for an older draft that has never been submitted. A real saved slot must exist with no submission property at all, its version must be strictly older than the currently mounted and authorized record, and the owner, menu generation, action, entity, record and project must still match. Current submit rights, register membership and the independent form lease remain required. A same-target queue entry, unresolved sibling action, older global edit or acknowledged version newer than the current record holds the copy instead.

Starting fresh uses the exact current authorized module's initial form. One existing SQLite editor transaction preserves the complete original raw slot in immutable history and replaces the active slot with that seed and a new epoch. Source, sibling, queue, module and archive stamps must still match, and access and legacy holds are rechecked at commit. The action creates no queue row or delivery job. Capacity limits and insufficient storage deny the change while preserving the original copy. A retry requires the same request, reviewed token, seed, context, epoch and retained archive; it cannot impersonate an acknowledged restart or succeed after another edit or submission.

Earlier saved copies distinguish **Unsent saved copy** from **Acknowledged copy**. Existing archives without a status label remain compatible only when their original committed receipt proves the acknowledged next version. Missing native `canStartFresh` capability disables the new action. The outer editor bridge also treats `startFresh` as a mutation requiring the exact workspace generation before loading policy or storage. The existing acknowledged-copy restart remains a separate action.

A mounted form continues to retain its original scope and token when newer record metadata arrives. **Review current version** requires its visible raw values to equal the durable saved copy, with no failed write, pending save or submission. It requests a fresh native descriptor and deliberately remounts only that operation Activity after an unchanged authorized descriptor is confirmed. Other retained Activities keep their instance keys and raw text. If an authorized descriptor changed during review, only the active props and lease update; the old mounted binding stays held and the user must review again. A denial retains the existing authorization-lock behavior. There is no document reload, history navigation, automatic remount on metadata change, automatic rebase or automatic submission. The older unsent form stays visible until native confirms the archive-and-start transaction.

Local helper verification passed 68 tests and strict TypeScript checks. Thirteen new native cases cover fresh-start eligibility, archive preservation, retries, transaction races and the actual outer-bridge generation denial. The focused shared-form run passed 61 tests across four files: eight milestone, fourteen site-note, nineteen task-progress and twenty new recovery-policy cases. All seven workflows passed on the combined checkpoint `a0401a59b4e9e4cae683808a0eccd3660b07bb86`, including native JVM, full type/build/lint, unsigned channel checks and packaged online/offline scenarios. Foundation passed 2,161 tests in 236 files, both independent task-note/progress PostgreSQL suites, 42 browser tests with 93 configured skips and eight recovery tests. The packaged recovery scenario verified a changed descriptor without remount, a second explicit review, a retained same-module alias and another failed-write tail, and old text held until archive acknowledgement. The isolated emulator upgrade rehearsal passed three installation stages with two tests each. This checkpoint preserves the concurrent inbox, update-download, low-space import, cutlist export and conversation-upgrade changes. Cross-menu raw operation recovery and a global archive quota remain separate work.

## Authorization and recovery

Sync is off until the installation, user and company choose it. GET /api/mobile/sync can identify the session before consent. A device needs a successful authorized sync before the first local visit. Turning Sync off stops refresh and upload. It does not renew or discard existing grants. Online authentication, provider communication, signing, financial approval and official issuance remain separate boundaries.

| Scope                                                                                                                         | Maximum time since successful verification | At 24 hours | At 48 hours | At 7 days |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------- | ----------- | --------- |
| Dashboard, Leads, Projects directory, BOQ, Cutlist, Quotations and creation options with explicit extended grants             | 7 days                                     | Allowed     | Allowed     | Locked    |
| Read-only construction rates, BOQ rate card, package library and marketplace catalog with explicit extended grants            | 7 days                                     | Allowed     | Allowed     | Locked    |
| WhatsApp including line grants, finance, orders, settings, reports, site data, registers, shared quotations and other modules | 24 hours                                   | Locked      | Locked      | Locked    |
| Older responses without an explicit extended grant                                                                            | 24 hours                                   | Locked      | Locked      | Locked    |

Expiry is exclusive. A negative age, a missing verified identity or an expired grant blocks access. Timers and visibility checks lock open bundled views. The foreground activity also notifies the bundled runtime on an authenticated module denial, changed identity or menu, and WhatsApp line removal. On resume it rechecks the saved grant against the native workspace. A disconnected handset cannot observe a remote revocation until it reconnects or the local grant expires. A read cannot extend the grant. Reconnect with the original identity and enable Sync for reauthorization. Expiry is separate from data age and pending work. The device cannot discover a remote revocation while disconnected. Clock manipulation, immediate revocation of an already mounted screen, WebView cookie expiry and recovery across menu fingerprint changes need device verification. The policy does not grant an independent seven-day Supabase session. Existing hybrid routes and native edit bridges still need a complete independent expiry audit.

SQLite schema 2 stores encrypted document manifests and encrypted rows indexed by family, hashed parent and revision. Legacy imports authenticate before copying, then compare committed bytes before removing the source. A v1 snapshot gains row indexing on the next save. Failed transactional replacements roll back. Corruption stops access instead of deleting the database. AtomicFile attachment readers recognize a recoverable backup after an interrupted write and do not adopt an uncommitted `.new` file. The schema does not yet represent every entity relationship. Large or non-object arrays can stay inside a document.

Module deltas now retain unchanged encrypted row references and their directory indexes. A transaction writes the changed bodies, replacement ordering and authorization envelope together. The previous version, scope, module and verification time must still match; an access change, missing retained row or failed write rejects the transaction. Legacy inline collections and oversized rows retain the existing full-reader migration path. This avoids decrypting a complete lead or register collection for a small update, but does not turn the backend into an append-only change feed.

Native editor entry points check the current route and each stored operation's authorization separately. A seven-day quotation grant cannot authorize expired finance work. Expired rows remain encrypted and are preserved when the visible subset is edited. Record-queue reads and writes also require the verified workspace grant. Staged editor attachments are retained until explicitly removed from a saved operation or acknowledged by its server workflow; age alone no longer authorizes deletion. The 256 MiB staging limit can require completing or explicitly removing pending work before adding files.

Saved project photos additionally require current directory membership, the matching project grant and the exact media ID in that project's authorized site data. Saved business documents use their corresponding current grants and record membership where the server response provides it. Permission to view payments cannot authorize recording a payment or reading a payment-proof attachment. Unknown or expired access denies the read without deleting the encrypted bytes.

Encrypted editor-lineage metadata records older menu fingerprints for the same owner and company. **Earlier phone saves** now offers explicit inspection and restoration for supported historical operations whose current target and action capability can be verified. A generation token prevents a stale WebView from saving into a different menu generation, even if the two queues happen to have the same numeric version. Historical reads do not retire legacy files.

Recovery archives the original serialized row and atomically commits the source queue change, target review copy, attachment index and owner-scoped ledger. Ciphertext compare-and-swap stamps cover all participating documents. Attachment chunks are authenticated using the source key, copied to a separate target location and read back before the queue can reference them. Missing chunks, a conflicting target copy, storage failure or a changed grant prevents commitment and retains the original. Repeating a recovery request checks the actual target and the particular held copy rather than relying on the operation key alone.

Every restored operation is held for review, including identical intents found in the target queue. Both native and JavaScript senders exclude holds, and generic editor writes cannot alter or delete them. Explicit continuation is bound to the recovery handle the user reviewed. Previously sending, claimed or uncertain operations cannot resume automatically. A stale server version can remain readable under fresh exact-target access, but it produces a conflict hold with no Resume action. Continuation requires the current version before and during the transaction. This is preservation and comparison, not an automatic field merge or a new server exactly-once guarantee.

Supported recovery contracts cover quotation creation, selected saved measurement changes, BOQs, cutlists/defaults, scoped lead assignment/stage/project-conversion commands and selected project evidence actions. Finance, billing, proof, messaging/media, generic records, workflows and unknown commands remain encrypted and concealed when their current action or target cannot be proven. Generations missing from the lineage are not discovered by this workflow. Original attachment copies are retained, so recovery can require additional storage. Global menu-independent `Edits` is not moved or regenerated.

Top-level quotation contact drafts have a separate explicit recovery flow. A mounted form keeps its own owner/menu-bound contact token; only its confirmed writes advance that token. Restoring an earlier contact archives both the original and any replaced current contact in the existing ciphertext-stamp transaction, then rotates the token and reopens the local studio without stale lead or hash hints. An old form cannot reacquire the new token and overwrite recovered text on autosave or page hide. Inspection and restoration require current quotation capability and exact lead access where applicable. Restoration creates no document row, pending command, job or network submission. The form must be explicitly completed and saved as a new quotation. Native transaction and packaged UI verification remain separate test gates.

The Android module POST checks authorization on each call. A version probe precedes a changed-record request. An unchanged response renews only the encrypted envelope after a version, identity and timestamp comparison. Changed records use a bounded inventory of 12,000 versions, ordered batches and removed positions. This still requires server view recomputation and is not an append-only Supabase change feed. Removals are scoped to a view, not durable global tombstones. Existing versioned edits, document claims and message IDs remain in their respective queues. Ambiguous sends require review. A queued reply cannot be represented as accepted, delivered or read.

Before returning or renewing a module grant, the API performs a fresh organization-membership read and compares the user, company, membership, roles, grants and entitlements with the context used to load the data. This check does not reuse the request-cached `activeOrganization` result. A permission change denies the response; an authorization-service or database failure remains a temporary service error. A temporary lead query failure does not retire a valid saved grant as though the record had been removed.

Saved threads use encrypted contact and message positions and 40-message windows anchored to a message ID. Old manifests may require full decoding until rewritten. Background merging and searching the inbox can still decode full histories. Chat downloads are limited to 16 MiB and support encrypted partial recovery after a caught network interruption, range validation and SHA-256 comparison with the updated endpoint. An earlier server may omit the digest. Explicit cleanup requires a backed copy. Editor files use separate 192 KiB encrypted parts with a 256 MiB staging budget. Verified part writes precede cursor advancement. Identical retries are accepted. Full resumable network upload, cross-file deduplication, automatic quota management and durable offline PDF storage remain open.

## Workflow coverage

This is a conservative implementation inventory. The expanded [module and action coverage matrix](ANDROID-LOCAL-FIRST-COVERAGE.md) includes route and mutation evidence. No row establishes release readiness. Local means a bundled route for the stated subset. Queue means a native pending action still requiring server acceptance. Web means a hosted path or an incomplete local implementation. A dash means no verified local coverage for that capability. Permissions indicate the intended server gate and still require role and tenant tests. Recovery and sync entries describe the mechanism, without claiming a device pass.

| Module                                                  | View                                         | Create                             | Edit                                      | Delete                                  | Search                  | Filter                              | Files                                 | Calculation                             | Permission                                                 | Offline recovery                                                 | Sync                       |
| ------------------------------------------------------- | -------------------------------------------- | ---------------------------------- | ----------------------------------------- | --------------------------------------- | ----------------------- | ----------------------------------- | ------------------------------------- | --------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------- |
| Dashboard                                               | Local                                        | —                                  | —                                         | —                                       | Web                     | Web                                 | —                                     | Server metrics                          | Menu                                                       | Scroll                                                           | View delta                 |
| Leads                                                   | Directory, detail and schedules              | Queue subset                       | Four fields, category and queued outcomes | Web                                     | Local                   | Dates, due, list, board and history | Web                                   | Shared classification                   | CRM and record grant                                       | History and pending edits                                        | Per-lead delta and queues  |
| Site Execution                                          | Shared view                                  | Web                                | Web                                       | Web                                     | Project names           | Project picker                      | Web                                   | Server metrics                          | execution.view                                             | Cached                                                           | Record updates             |
| Execution registers (26)                                | Lists and details                            | Web                                | Web                                       | Web                                     | —                       | Project where supported             | Web                                   | —                                       | Per entity                                                 | Cached                                                           | Record updates             |
| Operations milestone progress                           | Shared command form                          | —                                  | Typed queue                               | —                                       | —                       | Exact record                        | —                                     | Server progress rules                   | Independent record grant                                   | Raw draft and saved-copy history                                 | Exact commit receipt       |
| Task site notes                                         | Shared command form                          | Typed append queue                 | —                                         | —                                       | —                       | Exact task                          | —                                     | Server plan gate                        | Independent task grant                                     | Raw draft and saved-copy history                                 | Exact commit receipt       |
| Task status and progress                                | Shared compact editor                        | —                                  | Typed queue                               | —                                       | —                       | Exact task                          | —                                     | Canonical task and predecessor rules    | Independent task and completion grant                      | Raw draft, sibling holds and recovery                            | Exact commit receipt       |
| Customers                                               | Projects aliases                             | Web                                | Web                                       | Web                                     | Project names           | Customer ID                         | Web                                   | —                                       | Projects and CRM                                           | Filter                                                           | Projects delta             |
| Quotations                                              | Directory and saved studio                   | Draft                              | SFT, sections and pricing queue           | Web                                     | Number prefix           | Shared and page                     | Draft print and preview               | Shared SFT and floors                   | Exact revision and action                                  | Contact and independent form drafts                              | Revision delta and queues  |
| Issued quotation revisions                              | Saved issued studio                          | Draft request queue                | After server refresh                      | Web                                     | Number prefix           | Issued source                       | Official PDF online                   | Shared pricing                          | View, create and exact version                             | Pending or review                                                | Server clone and refresh   |
| Won lead project linking                                | Saved lead and quote                         | Project link queue                 | Web                                       | Web                                     | Lead directory          | Won lifecycle                       | Web                                   | Server timeline                         | Lead conversion and project access                         | Hold by lead, retain source                                      | Confirmed project ID       |
| Other project creation                                  | Web                                          | Web                                | Web                                       | Web                                     | —                       | —                                   | Official PDF online                   | Server validation                       | Commercial                                                 | —                                                                | Server                     |
| Construction packages                                   | Local                                        | Web                                | Web                                       | Web                                     | Local                   | Library                             | Web                                   | Shared rates                            | Menu and catalog                                           | Tab, filters and scroll                                          | View delta                 |
| BOQ and construction rates                              | Local                                        | Web                                | Web                                       | Web                                     | Partial                 | Categories                          | —                                     | Shared rates                            | Cost and pricing                                           | Scroll                                                           | View delta                 |
| Construction BOQ                                        | Local                                        | Queue                              | Queue                                     | Web                                     | Register                | Project and document                | Web                                   | Shared floor and labour totals          | Estimate and cost                                          | Draft after setup                                                | Document queue             |
| RCC and steel                                           | BOQ                                          | BOQ                                | BOQ                                       | —                                       | —                       | Floor                               | Web                                   | Shared concrete and steel               | BOQ                                                        | BOQ draft                                                        | BOQ queue                  |
| Interior BOQ                                            | Local                                        | Queue                              | Queue subset                              | Web                                     | Partial                 | Project                             | Web                                   | Shared                                  | Lead and project                                           | Editor queue                                                     | Documents                  |
| Cutlist                                                 | Local                                        | Queue                              | Queue subset                              | Web                                     | —                       | Tool routes                         | Web                                   | Shared                                  | Project                                                    | Editor queue                                                     | Documents                  |
| Board layouts and labels                                | Local                                        | —                                  | Partial                                   | —                                       | —                       | Project                             | Web                                   | Shared layout                           | Project                                                    | Project data                                                     | Cutlist                    |
| Hardware and materials                                  | Hardware and rates                           | Web                                | Cutlist subset                            | Web                                     | Rates                   | Project                             | Web                                   | Shared                                  | Project and catalog                                        | Cutlist                                                          | View delta                 |
| Projects                                                | Directory and shared detail                  | Web                                | Header queue                              | Web                                     | Local                   | Status and customer                 | Authorized saved photos               | Server progress                         | Project membership and role                                | Search, filter and edits                                         | Per-project delta          |
| Project milestones                                      | Shared timeline and registers                | Web                                | Queue subset                              | Web                                     | —                       | Project and page                    | Staged evidence subset                | Shared timeline                         | Milestone and site role                                    | Pending edits                                                    | Per-project delta          |
| Project item planned dates                              | Shared inline editor                         | Typed plan queue                   | Typed plan queue                          | —                                       | —                       | Canonical work or check item        | —                                     | Existing baseline and date rules        | Complete project planning sources                          | Raw draft and item-level recovery                                | Exact commit receipt       |
| Gate and curing register entries                        | Shared Labour drawer                         | Typed append queue                 | —                                         | —                                       | —                       | Exact project                       | —                                     | Existing site execution rules           | Current manager or watchman capability                     | Raw entries and retained submissions                             | Exact original receipt     |
| Work packages, milestone setup and task setup           | Shared registers, details and retained forms | Independent local preparations     | Retained configuration                    | Proven-unsent command cancellation only | Directory subsets       | Exact project and plan              | —                                     | Shared canonical fields                 | Independent entity/project, execution and reference grants | Raw preparation, original source, receipts and history           | Typed original receipt     |
| Task dependencies                                       | Shared task sources and exact graph          | Retained predecessor addition      | —                                         | Exact predecessor removal               | —                       | Exact task and plan                 | —                                     | Canonical graph/cycle rules             | Current task and execution authority                       | Immutable command, exact edge receipt and cancellation history   | Typed original receipt     |
| Physical handovers                                      | Shared plan-specific forms                   | Retained creation                  | Retained checklist and approval           | Proven-unsent command cancellation only | —                       | Project and plan                    | Frozen checklist evidence             | Shared readiness rules                  | Independent current handover authority                     | Raw checklist, exact handover/plan receipt and history           | Typed original receipt     |
| Formal inspections                                      | Shared retained create/save/approve forms    | Independent creation/reinspection  | Raw ordered results and notes             | Proven-unsent command cancellation      | Project directory       | Exact project/record/predecessor    | —                                     | Frozen checklist and document           | Independent read and action-specific proofs                | Typed originals, exact receipts and legacy history               | Typed original receipt     |
| Quality checks                                          | Shared checks and retained inspection form   | Exact finding queue                | Raw unsent finding                        | Proven unsent cancellation              | —                       | Exact project/stage/item            | Retained chunks and verified evidence | Canonical field and ordered-stage rules | Current reviewer, project and photo grants                 | Raw finding, original receipt and cancellation history           | Typed original receipt     |
| Daily progress                                          | Shared reports and eight-field editor        | Independent retained report queues | Raw unsent fields                         | Proven unsent cancellation              | —                       | Exact project and work date         | Separate work-photo upload            | Canonical worker counts and date window | Current manager/site-engineer and execution phase          | Multiple offline reports, original receipts and retained history | Typed original receipt     |
| Finance                                                 | Local tabs                                   | Web                                | Web                                       | Web                                     | Local                   | Tab, date range                     | Web                                   | Shared totals                           | Invoice                                                    | Scroll                                                           | View delta                 |
| Finance salary ledger                                   | Saved month                                  | Web                                | Web                                       | Web                                     | —                       | Saved month only                    | —                                     | Shared ledger totals                    | Invoice and payment view                                   | Encrypted records                                                | Row delta                  |
| Invoices                                                | Register and saved detail                    | Phone draft                        | Draft only                                | Web                                     | Local                   | Date range                          | Web                                   | Shared totals                           | Invoice                                                    | Draft revision and files                                         | Approval online            |
| Payments                                                | Receipt history                              | Receipt draft                      | Draft only                                | Web                                     | —                       | Contract and page                   | Proof review online                   | Recorded receipts only                  | Invoice and payment                                        | Contract drafts                                                  | Read delta, posting online |
| Expenses                                                | Register and saved detail                    | Phone draft                        | Draft only                                | Web                                     | Local                   | Date range                          | Staged supplier bill                  | Shared totals                           | Billing                                                    | Draft revision and files                                         | Approval online            |
| GST                                                     | Saved register                               | —                                  | —                                         | —                                       | —                       | Up to 12 saved months               | Draft CSV                             | Shared totals                           | Billing                                                    | Scroll                                                           | Read delta                 |
| WhatsApp                                                | Inbox and threads                            | Queued text                        | Web                                       | Web                                     | Local                   | Assigned line                       | Partial media                         | —                                       | Line grant                                                 | History, outbox and receipts                                     | Native and provider        |
| Contacts                                                | Inbox subset                                 | Web                                | Web                                       | Web                                     | Local                   | Line                                | —                                     | —                                       | Line grant                                                 | Encrypted rows                                                   | Chat sync                  |
| Documents                                               | Saved downloads and chat files               | Draft print                        | Web                                       | Backed copy only                        | —                       | —                                   | Encrypted range recovery              | Web                                     | Record, scope and line                                     | Verified chat checkpoints                                        | Partial                    |
| Reports                                                 | Overview + recent saves                      | —                                  | —                                         | —                                       | Web                     | Dates and project                   | CSV and print                         | Shared overview                         | Menu + snapshot grant                                      | Scroll                                                           | View delta                 |
| Settings                                                | Categories and three detail tabs             | Web                                | Hybrid subsets                            | Web                                     | Local                   | Local                               | Web                                   | —                                       | Organization                                               | Search                                                           | View delta                 |
| Marketplace                                             | Catalog                                      | Order online                       | Web                                       | Web                                     | Local                   | Industry                            | Web                                   | Shared prices                           | Purchase                                                   | Scroll                                                           | View delta                 |
| Project supplier requests                               | Shared material controls                     | Retained request queue             | Unsent quote and explicit refreshed terms | Unsent queue cancellation               | Current eligible offers | Exact material                      | —                                     | Exact currency and quoted total         | Current project and purchase authority                     | Raw quote, immutable receipt and cancellation history            | Typed original receipt     |
| Purchases                                               | Latest 100 and detail                        | Web                                | Web                                       | Web                                     | Product, seller, ID     | Status and page                     | —                                     | Shared amounts                          | Purchase                                                   | Filter and scroll                                                | View delta                 |
| Salary, Team and Employees                              | Staff and restricted payroll                 | Attendance draft                   | Draft only                                | Web                                     | Employee                | Sync month                          | Proof status                          | Server                                  | Team and payment grants                                    | Dated drafts                                                     | Explicit attendance queue  |
| Procurement, stock, designs, agreements and site labour | Shared project panels                        | Hybrid subsets                     | Hybrid subsets                            | Web                                     | Web                     | Project                             | Staged subsets                        | Shared summaries                        | ERP and site                                               | Pending drafts                                                   | Per-project delta          |
| Meta ads, automations and Website Studio                | Web                                          | Web                                | Web                                       | Web                                     | Web                     | Web                                 | Provider                              | Server                                  | Provider and menu                                          | —                                                                | Server                     |

Lead, operations and receipt readers fetch at most four pages concurrently and reject incomplete, duplicate or oversized results above the 5,000 row limit per collection. It does not infer deletion from a truncated page. Reports and checks use project_site_read for the authorized project index in groups of four (the general index selects up to 250 projects). The Site Execution dashboard reads up to 250 authorized options. Each project carries summary values, a preview of work packages, tasks and materials, and recent activity. The browser and Android share the same component. The 16 execution registers use permission-checked searches and field-limited details. The retained milestone-progress, task-note, task-progress, execution-plan, physical-handover, structure/dependency and formal inspection forms have the saved lifecycles described above; stock and other closure actions remain separate unfinished work. The shared per-project workspace now includes the full header, timeline and permitted photo gallery through the read-only loader described above. Quotation search, Shared selection and 25-root pagination use the complete inventory described above. Android requests a complete lead directory using X-Device-Directory. Older lead snapshots only serve the first page. Encrypted manifest indexes support 25-row lead pages, priority, stage, source, branch, lifecycle, text search and ordering. Dates and follow-up queues still use hosted routes. Project register details, project site records and payment pages select matching encrypted rows before decoding. The encrypted index itself is decoded on lookup. This does not replace the need for a database change feed. Unsupported actions must not be treated as completed locally.

## Measurements and test boundaries

- The original schedule-receipt checkpoint `ab24189108f4789edd7f590818ca9d7554998f1f` passed six of seven workflows. Foundation identified the new private receipt table missing from the guarded test-reset allowlist. The additive allowlist and reset-fixture repair is `c89d1ca095a02437cdf6d767fb4b981081feaac7`; the next test-only repair, `ad62ba3cc4ac2f31fae6536ba84535431783403a`, replaced two invalid `completed` project statuses with the schema's `inactive` value. At `ad62`, [Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51133953994) passed migrations, generated types, seed/catalog checks, compilation, lint and 2,392 tests across 242 files. One receipt test failed because its authenticated fixture called a revoked private helper; browser and recovery stages did not run. The independent schedule SQL and real receipt-concurrency tests passed. [Hybrid](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51133953957) passed the actual new receipt scenarios online and offline plus emulator checks. [APKs](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51133954057) passed native JVM, build, lint and unsigned packaging. All six non-Foundation workflows passed. All seven workflows then passed at the public-context fixture repair `970e43ad2070aaf123fe678b8031bfa1ab5fd02f`. Its [Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51135966689) passed 2,393 tests in 243 files, 42 browser scenarios with 93 configured skips and eight recovery tests. [Hybrid](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51135966749) and [Android APKs](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51135967072) also passed. The new Gate implementation is later work and is not covered by these earlier passes.

- The initial raw schedule checkpoint `43c3ecfe2efb910b8722ac964bdf75c42a237f74` completed six of seven workflows successfully. [Hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51128314923) passed the actual packaged schedule scenario online and offline and all three isolated emulator upgrade stages. [APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51128315053) passed native JVM, assembly, lint and unsigned channel checks. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51128314865) passed database migration/type/seed/catalog and application type/build stages, then stopped on the forbidden inline type-import syntax in `mobile-project-workspace.test.ts`. Its full unit, independent schedule SQL, browser and recovery suites did not execute. The following single-file import repair, `9e779e524dd0bac20cb18301ec4687f1f5593da8`, passed ten focused workspace tests locally and its application and Hybrid workflows. Its [APK run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51130376617) failed during Robolectric class initialization because `repo1.maven.org` returned HTTP 429 for the Android test dependency. That run reports 46 initialization failures and cannot count as a JVM pass; packaging was skipped. Its Foundation run later reached the full unit suite and stopped on the invalid project-status fixture corrected at `ad62ba3cc4ac2f31fae6536ba84535431783403a`. Subsequent JVM, packaging and independent schedule SQL passed at that later checkpoint as described above. These earlier commits do not establish a complete green receipt-recovery checkpoint.

- All seven workflows passed at the recovery checkpoint `a0401a59b4e9e4cae683808a0eccd3660b07bb86`. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51122855435) passed 2,161 tests across 236 files, 42 browser tests with 93 configured skips and eight recovery tests. [Hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51122855488) passed the packaged recovery cases in both network states and the three-stage isolated upgrade rehearsal. [APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51122855317) passed JVM, build, lint and unsigned-channel checks; artifact `17574777059` is bound to that commit and is 215,281,792 bytes. The following test-registration-only commit `0371a8af0c7e6ea2db05c6bb6cbf7dca7d587e38` also passed all seven workflows. Its [Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51123246976) includes the two cutlist CSV tests and passed 2,163 tests across 237 files, with the same 42 browser, 93 configured skips and eight recovery results. These checkpoints precede the new raw project-schedule lifecycle and do not establish production signing or a customer-device upgrade.

- All seven task-progress-checkpoint workflows passed at `ce60c60ccae26681c3086fc91fd85f87f8385bf4`. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51092848863) passed 2,099 tests across 234 files, both independent task-progress and task-note PostgreSQL integrations, 42 browser tests with 93 configured skips, eight recovery tests and database/type/seed gates. [Android hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51092848846) passed 35 offline Node checks, five selector checks, 36 mobile API tests, the actual online/offline three-document task-progress scenario and three emulator upgrade stages with two tests each. [Android APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51092848878) passed JVM, assembly, lint and unsigned channel checks; unsigned artifact `17562286941` identifies that exact commit and is 215,202,445 bytes. This checkpoint precedes explicit unsent-draft recovery and the project-schedule receipt repair.

- All seven task-note-checkpoint workflows passed at `73d54c9d338ae2adb031efbbc6fa7574f99e2c3c`. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51088980752) passed 1,990 tests across 230 files, including `operations-task-note.integration.test.ts`, 42 browser tests with 93 configured skips, eight recovery tests and database/type/seed gates. [Android hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51088980763) passed packaged online/offline and emulator jobs. [Android APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51088980627) passed JVM, assembly, lint and unsigned channel checks; unsigned artifact `17560636288` identifies that exact commit and is 215,153,316 bytes. This checkpoint precedes task progress and stale unsent-draft recovery.

- All seven milestone-checkpoint workflows passed at `7388bfb7a0dddcebe32cf4fa1a622e1498d8371a`. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51086501916) passed 1,896 tests across 226 files, 42 browser tests with 93 configured skips, eight recovery tests and the database/type/seed gates. [Android hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51086502045) passed its packaged online/offline and emulator jobs. [Android APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51086502085) passed native JVM, assembly, lint and unsigned channel checks; unsigned artifact `17558603465` identifies that exact commit and is 215,091,659 bytes. This complete checkpoint precedes task-note and task-progress work.

- The milestone checkpoint `dd0eaa408b53f7cc0fc3071f4b443775285f37a7` finished with six successful workflows. [Android hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51084650057) passed 35 offline Node checks, five release-selector checks, 36 mobile tests and the online/offline packaged scenarios, including the three-document milestone flow and immediate-navigation raw-save recovery. Its emulator passed two storage tests at each of three validation-package upgrade stages. [Android APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51084650115) passed native JVM checks, assembly, lint and unsigned channels; unsigned artifact `17559085886` is 215,091,659 bytes and identifies this exact head. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51084650021) passed database verification, types and seed checks, then stopped on the test-local name `module`. Its full unit/browser suite did not run. The following isolated lint fix is `7388bfb7a0dddcebe32cf4fa1a622e1498d8371a`.

- All seven pull-request workflows passed at `5093ae1a7ede5f790c34662097eec36bd188bf13`. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51078648244) passed 1,790 Vitest tests in 221 files, 42 browser scenarios (with 93 configured skips) and eight account-recovery scenarios, including the database and ERP gates. [Android hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51078647899) passed the saved quotation custom/interior/package authoring, independent draft restart, exact acknowledgement and stale-reference scenarios in both network states, alongside the existing project, lead, recovery, contact and WhatsApp checks. Its emulator passed two storage tests at each of three isolated validation upgrade stages. [Android APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51078647883) passed native JVM checks, compilation, lint, release assembly and unsigned channel validation. Artifact `17556203748` is an unsigned rehearsal bundle, not a signed production release. This checkpoint precedes the new milestone command implementation.

- All seven workflows passed at `96d78709f7d30d01eb035284921c12b18c720ef2`. [Foundation CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51053002708) passed 1,548 Vitest tests in 211 files, 42 main browser scenarios, eight account-recovery scenarios and the production dependency audit. [Android hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51053002701) passed 35 offline Node checks, five selector checks, 34 mobile tests, and the shared lead/history and Phone saves recovery scenarios in both network states. Explicit held-row restoration and reviewed continuation did not cause automatic delivery. Its emulator job passed three isolated validation-package upgrade stages with two storage instrumentation tests at each stage. [Android APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51053002724) passed native compilation, JVM tests, lint, release assembly and unsigned channel-artifact validation. These runs precede the quotation directory, saved studio and top-level contact-draft recovery changes. They do not prove physical-device behavior, production signing or an upgrade of an installed customer binary.

- [Android hybrid CI at 9cb0014](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51048658164) passed the packaged shared project sections in both network states, same-document aliases and history, unchanged/changed/denied resume, payment-route denial and the renderer's own payment-permission guard. The emulator job also passed three isolated validation-package installations with two storage tests at each version. [Android APK CI at e411db9](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51047962718) passed native compilation, JVM tests, lint, release assembly and unsigned channel-artifact validation. [Foundation CI at e411db9](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51047962747) passed 1,523 Vitest tests in 209 files, 42 main browser scenarios, eight recovery scenarios and the production dependency audit. These runs precede the new lead-detail and historical-editor recovery changes.

- [Foundation CI at 75a7bf0](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51044094106) passed 1,514 Vitest tests in 207 files, 42 main Playwright scenarios, eight recovery scenarios, database migration/type/seed/catalog checks and the production dependency audit. The acceptance harness still labels unexecuted hosted procedures as blocked. These results precede the shared per-project workspace change and do not validate a production installation.

- Focused local Vitest run on 22 December 2026 passed 151 tests across 11 files, including the existing SFT, construction BOQ, steel, labour and pricing tests and the mobile transfer, module authorization, file, register, site and quotation option suites. Tests used the repository sources with a focused Vitest configuration. Full repository validation runs in GitHub Actions.
- All 21 tests in the local offline and lease suites passed. The Node lease test exercises 24 hours, 48 hours, seven days, legacy grants and clock rollback. The Python channel test uses synthetic Android tool output. Neither test proves physical upgrades.
- A Node 24 synthetic run of recordChanges with 10,000 leads, one updated status and 11 iterations returned one changed body. Raw JSON sizes were 1,377,806 bytes for the view, 49,271 bytes for the delta and 670,014 bytes for the version inventory. Median transformation time was 169 ms in the development executor. An unchanged probe now sends 14 JSON bytes before HTTP framing. A changed probe needs a second request. This measures neither database time nor Android latency.
- [Hybrid workflow at bc65b7b](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51030293131) exercised the shared browser bundle with synthetic records. [Hybrid workflow at 888562e](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51031116963) additionally exercised view eviction and expiry. [Site panel browser check](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51031692419) exercised 17 routes in one document in both network states, the G+1 quotation and a separate synthetic inbox. These browser runs precede the version probe change. Consult checks on the exact release commit.
- At 5,000 synthetic leads and one edit, the Node 24 test measured 335,014 bytes for a full inventory request, 9,604 for the mixed inventory, 5,294 for the extra probe digest array and 24,238 for the delta. The 64-record groups are scoped to the current authenticated result. Stale targets and mismatched summaries require a new reconciliation. Reordering many records can still require a full inventory. This optimization reduces transfer bytes, while the server still materializes the authorized view. These sizes exclude HTTP headers and compression.
- No physical device measurements, live Meta calls, customer messages, production migrations or published artifacts are part of these results.

## Upgrade and rollback rehearsal

Keep the default production configuration unchanged until the gates below pass. With authorized Firebase registration, the existing package selector supports both channels. Build an in-place candidate with businessOsLocalFirst=true and an explicit businessOsVersionCode greater than 37 and the installed code. Set businessOsOriginal=true for Original only. Do not use businessOsCompileOnly for upgrades. The existing 1.0.CODE naming convention stays compatible with installed updater checks. No public 2.0 version or tag has been issued.

For recovery, build the same source with businessOsLocalFirst=false, businessOsRecoveryFrom set to the candidate code, and a strictly higher version code. The same database, keys and queue readers are retained. Rehearse both directions on isolated installations with the correct per-channel signer. Verify saved sessions, pending edits, encrypted files and IDs after each restart. The existing signing process must supply credentials outside Git. Run python3 checks/stable-release.py SIGNED_APK NEW_DIRECTORY original INSTALLED_CODE or the corresponding stable variant inside apps/android-app. The script checks the selected certificate, package, non-debug build, version, alignment, size and installation permission. Recheck the resulting digest independently. Never publish an unsigned bundle, a recovery rehearsal or a validation package.

### Channel build controls

On pull requests with registered Firebase clients, Android APKs builds unsigned workspace and forward recovery variants for Stable, plus Original when the corresponding offline signing channel is present. These are rehearsal artifacts only. At the current base version of 37, they use codes 38 and 39. A packaged marker and four nonempty React assets are checked against the intended channel, code and runtime. After offline signing use the channel verifier above with the installed code. Append the argument recovery for a forward recovery package. The verifier rejects hosted and validation builds in migration mode.

The main-only Stable signing job accepts workspace_mode (hosted by default, workspace or recovery), version_code and installed_code. Workspace and recovery require explicit increasing codes. Original retains its separate offline signer. Nothing is uploaded to a public release by these checks. These flags cannot establish possession of either key or successful updates on a real installation.

The Original publisher now validates the release manifest's mode and installed version before selecting the matching hosted, workspace or recovery artifact. Workspace and recovery releases must pass the existing package, signer, version, alignment and runtime-marker verifier after offline signing. Their checksums are published with the APK. The mode does not waive the physical-device, permission, migration or module-coverage release gates. Both Android pull-request workflows also watch shared application code, packages and dependency/compiler configuration so shared UI changes cannot skip bundle validation.

## Release gates

| Scenario                   | Current evidence                                                                                                                               | Required before release                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh install and upgrade  | Isolated build and package inspection                                                                                                          | Upgrade Original 36 and 37 and Stable 31 independently with their own signers. Verify active drafts, attachment bytes and pending edits.     |
| SQLite migration           | Robolectric tests cover large ciphertext, failed authentication, failed replacement, reopen and cleanup                                        | Exercise Android Keystore, low disk space and process termination during migration on physical devices.                                      |
| Session and scope          | Automated scope, consent and API denial tests                                                                                                  | Sign in, rotate tokens, switch users and organizations, remove employee access, sign out and verify push removal and cached access.          |
| Quotation                  | Chromium with simulated bridge exercises contact restore, G+1 calculation, draft print payload, pending save and reopen in both network states | Verify authorized Android bridge, printed PDF, connection loss during editing, process recovery, concurrent edits and server acknowledgment. |
| Connectivity               | Existing queue and network policy tests                                                                                                        | Test Wi-Fi to mobile transitions, weak signal, interrupted uploads, reconnect retries, duplicate delivery and background scheduling.         |
| Calls and alerts           | Simulated Android notification and registration tests                                                                                          | Exercise locked, idle and killed processes, force-stop, both call directions, routing, Bluetooth, interruptions and consent policy.          |
| Remaining business modules | Existing web and hybrid tests                                                                                                                  | Migrate each primary screen and verify local create, edit, delete, restoration, role changes and pending finance validation.                 |
| Performance                | No handset timings                                                                                                                             | Measure cold start, module changes, saved chat open, save latency and frame timing with representative large datasets.                       |

## Rollback boundary

Before installation, hold this branch out of release and keep the current production endpoints. After migration, a build that only understands legacy files cannot read newer SQLite writes. A rollback build must retain the SQLite reader, encryption key alias and queue semantics, use the matching signer and have a higher version code. Verify this recovery path on test devices before rollout. Never uninstall or clear app storage to recover queued work.

## Device test boundaries

The hybrid pull request workflow has a separate API 34 emulator job. It runs a real Android Keystore import and wrong-identity rejection, checks an encrypted history after reopening SQLite and installs six validation builds with increasing codes over each other using adb install -r. All six use the current source and a debug signer on an isolated package. Hosted validation codes 31 and 36 write synthetic legacy records. Workspace code 37 seeds another legacy record plus the existing SQLite and pending upload fixtures. Code 38 imports all three, including a backup left by an interrupted file replacement. Codes 39 and 40 must read the committed SQLite rows and attachment bytes without reseeding. Code 40 disables workspace routing to exercise the hosted recovery configuration. The validation flag is rejected for registered packages. The pending operation ID and file bytes must survive each update. This is a storage rehearsal only. It cannot establish production channel compatibility or physical performance. The current Chromium fixture set separately opens Payments and GST and asserts page-specific content.

## Site upload recovery

The native worker claims pending site surveys, schedules, gate entries, curing, plans, drawings, material requests, uploads and the existing automatic work actions. Protected schedules and Gate entries use their typed durable claim and exact original-receipt paths; receipt lookup is read-only and never replays an uncertain mutation. Unsupported legacy ambiguous work remains held. It streams authenticated chunks of up to 8 MiB per file as one multipart request. Files stay encrypted at rest. Interrupted or unconfirmed mutations remain in sending or review and hold dependent operations for the same project. Only an explicit successful response releases file references after the local transaction commits. Draft decisions, approval actions and direct payments remain outside automatic replay. Resuming a partial server-side multipart upload still requires backend support.

[Android hybrid CI at 77bd3bd](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51037283418) passed packaged browser checks and the Android 14 validation upgrade rehearsal. Validation uses synthetic inputs, an isolated package and one debug signer. This does not qualify either production signing channel.

## WhatsApp forwarding and history

The shared inbox offers forwarding for saved text through the current account's loaded chats. The picker excludes opted-out numbers and the source chat, and protects an existing recipient draft. Selecting a recipient fills a composer and requires the normal Send action. No source reply ID or attachment is transferred. Forwarding rich media and live provider confirmation remain open.

The native composer store persists text, quoted reply metadata and the selected conversation under the exact owner, company and WhatsApp-line grant. Compare-and-swap versions and operation IDs protect retries. An attempted-send marker is saved before transport; only an explicit sent or queued acknowledgement clears it. An uncertain restart asks for review and never resends automatically. Unsubmitted attachments retain a name/type/size reminder, not their bytes, so the user must reattach or explicitly remove them before sending. Once an attachment is staged into the existing encrypted outbox, its separate retention and upload rules apply.

The Android worker now reads the latest 40 messages when checking an unchanged conversation. New and older history pages still use the existing merge path. Newly queued text must reference a saved number in the encrypted contact index. The outbox checks the active line grant before claiming and again before posting. These checks supplement server authorization.

## Inbox refresh, update retries and migration under storage pressure

The Android inbox replaces cached metadata when a refreshed page arrives. A notification opened before inbox sync can supply a missing name and number without replacing an existing full contact or resetting the page. A late history response must match the saved backfill cursor. These protections do not provide server deletion events or a complete incremental contacts feed.

Original and Stable update downloads retain a private partial file keyed by release code and expected SHA-256. A later update attempt requests the remaining bytes. A full response restarts the download. The installer still requires verification of the whole file, package, signing certificate, build type and version. Android may evict the partial file under storage pressure. A signed in-place update on each channel remains a release gate.

If SQLite has no document and the legacy envelope authenticates, the reader defers import when available space is below twice the encrypted size plus 8 MiB, or if SQLite reports a full disk during import. The original remains readable and the next read retries. Database read or authentication errors never authorize fallback to an older copy. A new write still requires a successful transaction. This does not repair a corrupt database or guarantee operation when even opening SQLite fails.

The cumulative checkpoint at `a0401a59b4e9e4cae683808a0eccd3660b07bb86` passed all seven workflows, including the JVM cases for stale inbox metadata, notification timing, cursor races, interrupted and malformed APK responses, deferred migration, restart and generation precedence. Its [Foundation checks](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51122855435) passed 2,161 tests. Physical-device performance and production signing remain unverified.

## Cutlist export and conversation upgrade rehearsal

Linked factory cutlists use the same placement rows and CSV encoder on the website and Android. The bundled editor requests a user-selected CSV destination and rechecks the active document, company, permission scope and module access before writing. The export leaves encrypted app storage at the user's request. The phone bridge accepts up to two million characters. The two CSV cases for labels, quoting, dimensions and formula-like input also passed in the repository Foundation suite at `0371a8af0c7e6ea2db05c6bb6cbf7dca7d587e38`. Physical picker and print workflows remain unverified.

The validation-package upgrade rehearsal now seeds a separate encrypted queue and a 1,000-message conversation. It checks deferred import, operation IDs, queued and uncertain statuses, quoted replies, line and account isolation, and the exact number of message bodies decrypted for the first window. It emits elapsed storage read time for each installation. This measures a database read on the test target, excluding rendering. It cannot establish customer upgrade compatibility, physical startup or end-to-end chat latency.

## Finance register filtering

The bundled invoice and expense registers reuse the website's UTC month, trailing three-month and trailing twelve-month filters over the last authorized all-dates copy. Invoice search covers client, reference, status and proforma terms. Expense search covers suppliers, bills and accepted marketplace purchases. Date filters apply to documents. Labour remains a current-month figure and marketplace orders retain the website's search-only behavior. Text search never changes the issued or recorded totals. Proformas do not contribute to issued sales.

Eight focused tests passed locally, including year boundaries, hidden drafts in totals, supplier search and proforma exclusion. Strict TypeScript checking passed for the shared filter and its tests. The packaged scenario checks search, period changes and Back in both network states. Source limits still apply, including the existing 100-proforma limit. This change adds no approval, payment or posting authority.

## Reports and draft continuity

Reports now uses the same company-time-zone dates, project status groups and document calculations on the website and in the Android bundle. The overview accepts today, week, month, quarter, year and custom ranges. A selected project narrows the project summary and report links. Company financial cards retain their original scope. A missing selected project blocks that selection. Work queue insights reflect the last sync. Detailed reports, saved snapshot generation and official exports still require server access.

A bundled editor retains its phone draft mode during connected sync intervals. This applies to project gate entries, planning dates, task progress, other supported operations and quotation sections. Connectivity still controls sending and native checks still control access. Local tests passed for eight report cases and two draft-mode cases in addition to the eight Finance tests. The Android Apply button is visible at narrow widths and both finance forms use the same query order.

## File transfers and catalog navigation

Android binds a requested download to the session, owner and menu generation that opened the document picker. It checks that binding before transfer, during copying and at completion. The downloader checks the response length when supplied. A PDF must have a header and final EOF marker before entering the encrypted cache. These checks catch interrupted transfers. They do not authenticate a publisher or fully validate PDF syntax. Explicit downloads over 8 MiB stream to the chosen document provider without adding a second copy to the cache. The existing 64 MiB media cache may evict a previously synchronized file.

Marketplace product searches now use bundled URLs for the industry and search term, including Back and Forward. Results cover the saved catalog only. The server query currently returns up to 100 published items. Price confirmation, availability and purchase requests still require an authorized server operation. The shared project gate form suppresses a duplicate status announcement when both the draft and review controls report the same error.

## GST workpapers

The bundled GST register uses the existing authorized sales and purchase response. It accepts inclusive dates inside the saved interval, normally the first of the month through the sync day. It hides totals and downloads when the request extends beyond available coverage. Official filing, imports and dates outside that interval require server access.

The four summary and item downloads use the website CSV encoder. Android uses its document picker, checks the workspace, page and GST version again, and limits each CSV to two million characters. The destination chosen by the user is outside encrypted app storage. Seven local tests passed for range selection, unavailable versus empty data, date limits and CSV content. Device-provider interaction and production-signed upgrades remain release checks.

## Interior project handoffs and cutlist recovery

The bundled editor recognizes the project shortcut and the new form's source link. Both require creation rights and a matching choice from the saved workspace. The editor uses its own route to prefill the form. After a successful phone save it replaces the creation route with the saved cutlist key. Recovery reads the scoped phone queue and validates the document. A missing draft shows a recovery error and no creation form.

Packaged browser scenarios cover both source formats, Back and Forward, and a missing queue record using synthetic data. These scenarios exercise the JavaScript bridge with a test store. Physical process termination, conflict reconciliation and low-storage recovery still require separate evidence.

## Pending construction BOQs

The native document lookup now checks pending phone creations when the requested ID has no downloaded BOQ. It requires the current owner and menu, a valid BOQ grant, creation permission, one pending row, an eligible project and a matching quotation revision. Editing still needs edit permission. Existing server IDs, held recovery rows and uncertain sends cannot substitute for a missing downloaded record. Opening a BOQ by ID rechecks the data even if its module version is unchanged.

The bundled wizard waits for the phone queue and uses its own route. It blocks creation when the requested project already has pending work instead of selecting a different site. New, detail and edit navigation use the bundled router. Final issuance and reconciliation still require the server.

## Invoice and supplier bill preparation

The Finance and Expenses grants now carry the fields needed to prepare a new sales invoice or supplier bill for authorized invoice creators. The server checks organization membership and creation rights. Stage choices require lead viewing, conversion and project viewing. Only the sales form gets customer choices. The bundled editors reuse the website forms and calculations and save a draft through the scoped phone store. The supplier form keeps its existing 8 MB attachment limit.

The first successful save changes the active route to the draft key. Reopening requires the same document type and an available draft. The forms do not submit to a server action in the bundle. Invoice issuance, supplier posting, accepted marketplace orders, amendments to server documents, payment allocation and approval still require connected workflows.

The GST checkpoint at 4f6074a passed all seven workflows. The cutlist checkpoint at a73a95c passed the packaged browser and upgrade checks. The BOQ lint check caught a displaced legacy navigation annotation at 649ce0e and passed after the correction at 23508c3.

The packaged browser suite at 9b1d703 passed draft creation, reopening and updating one record per form in both network modes. Saved invoice and supplier drafts now carry a revision for stale-write detection. A legacy draft is compared with its original contents until upgraded on save. An older form cannot recreate a discarded draft or overwrite a newer attachment. Local tests passed for 117 phone editor cases and seven GST window cases, including stale edits, discard, legacy upgrade and attachment preservation. The synthetic browser store does not verify real Android provider behavior.

## Interrupted supplier attachment rehearsal

The isolated validation instrumentation now writes one 192 KiB editor attachment chunk at code 37. Code 38 must find it before retrying the same bytes, reject a changed retry and append the tail before storing the supplier draft. Code 39 must read the existing revision and both chunks without seeding. Both later installs also check denied attachment reads. This exercises local encrypted storage and bridge file handling. It does not test cloud uploads, an installed customer package or a production certificate.

[Android 34 emulator job](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51150084552/job/157967987995) at 134d918 passed both instrumentation tests at all three installs. Codes 38 and 39 each verified 196,673 bytes and the saved bill revision. First-window reads of 40 encrypted rows from a 1,000-message history took 154 ms and 142 ms respectively. These are emulator storage readings, excluding conversation rendering and handset startup.

The separate Chromium job timed out waiting for the first quotation selector. Two independent clock reads could produce a synthetic lease one millisecond over the seven-day maximum. The fixture now uses a single issue time, asserts rejection of that overlong grant and checks exclusive expiry. Runtime expiry rules and browser timeouts are unchanged.

## Recent report snapshots

The bundled Reports view can open saved snapshots from the last successful authorized sync. The server checks the active user and company, export permission, allowed report kinds and snapshot access. The first five history entries are eligible for local detail, limited to 256 KiB per snapshot and 768 KiB total before encryption. Unavailable bodies leave the history listing intact. The existing Reports authorization lifetime still applies.

Android shares the website snapshot view and CSV formatter. The system file picker exports CSV and the Android print dialog can save a PDF. Generating new reports, fetching older or oversized snapshots and obtaining the server PDF still require connectivity. Print output depends on the Android print service.

Five focused Vitest tests passed locally. Physical-device file picker, print layout and offline recovery checks remain outstanding.

## Board layout printing

The shared project editor now has a separate board print mode. It reuses the calculated placements and shows the project, board dimensions, actual trim allowance and saw kerf. Verify pagination, diagram legibility and Android print service behavior on physical devices before release. The packaged browser test uses two synthetic pieces with screen and print media.

Commit 6d4b0e4 passed the packaged browser checks for report detail, CSV, print dispatch, missing data and Back navigation. The emulator storage and upgrade job also passed. Neither job verifies a physical printer or the system file picker.

The first board preview run on 0f0abc0 timed out when print media hid the diagram page. The manual BOQ stylesheet applied its visibility rule to the entire workspace. The rule now requires a manual BOQ editor. Browser coverage also checks saved report text in print media.

The [packaged browser and emulator checks](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51230193742) passed at 4f2a7e9. Chromium verified saved report text, two shelf placements, custom 12 mm trim and 4 mm kerf, and exclusion of unrelated tables in print media. Android emulator reads of the first 40 encrypted rows from a 1,000-message history took 168, 190 and 191 ms across the three builds. The draft revision and 196,673 attachment bytes survived through code 39. These measurements exclude physical-device startup, conversation rendering and production-channel upgrades.

## Read-only reference access

The authenticated module POST can issue seven-day grants for rates, ratecard, packages and marketplace. Android independently limits each grant. Existing snapshots keep their original deadline until a successful authorized sync. These views cannot change prices, manage packages or place orders. The access window also limits how quickly an offline handset can discover a permission change. An online denial invalidates the local module. An earlier deadline on renewal locks the mounted view even when the content version stays the same. Saved report changes also invalidate an open report so a removed snapshot cannot remain on screen.

The construction rates loader now checks the requesting user as well as the organization. The local mobile module suite passed 26 tests, including scope mismatches, concurrent role changes and unchanged-version probes. Boundary tests use simulated elapsed time. Physical-device clock and session recovery checks remain open.

## Existing interior project recovery

Editable saved projects in the bundled runtime now open the scoped phone queue first. Valid changes to the project document create a separate encrypted cutlist draft. Only an explicit save moves those changes into the pending queue. A draft and an earlier pending submission can coexist. The session compares the original operation and the draft edit token, and the native transaction checks the queue version. A changed project version or an uncertain submission blocks replacement. This also applies when the phone has connectivity.

Four local session tests passed with synthetic shelf panels, including a simulated full store, retry, stale view and uncertain delivery. The queue still has its existing size and row limits. A change that has not finished writing may be lost on abrupt termination. Unsaved panel dialog controls and project creation before the first save are outside this recovery path. Browser-only legacy drafts remain untouched because their organization and project keys cannot establish the user who created them. Recovery across changed project versions still needs a review interface.

New indexed snapshots use a project ID directory for the authorized interior list of up to 300 projects. An existing project deep link selects its matching document. The editor grant checks company, project membership and edit permission before exposing a draft or pending edit. Legacy encrypted lists without this index fall back to reading their projects. Lost access hides pending work without deleting it. Project choices and settings can still be loaded alongside the selected document.

## Invoice and supplier document details

The Finance register supplies an encrypted membership index for up to 100 company GST documents. Sales and supplier documents use independent version probes, line deltas and a persistent cursor that visits five entries per sync pass. Priority links check membership before fetching a document. A saved detail requires matching company, ID, type, status and revision. Both the register and document must have valid grants and the earlier deadline applies. A newer register version blocks stale document access until the matching record is saved. Losing membership removes the local synced copy during reconciliation. Local preparation drafts stay separate.

The bundled detail shares the website document view, template settings and recorded totals. Issued sales and recorded supplier documents can go to the system print service after native revalidation. Drafts cannot be finalized locally. Proformas and external sharing remain separate workflows. An unsynced detail needs an authorized refresh before offline use. Old builds retain the GET response format.

The local mobile API suite passed 29 tests including document identity, organization, role changes and legacy response checks. Physical-device print output and cloud synchronization with a representative finance account still require verification.

## Saved invoice PDFs and supplier originals

The first user-requested download requires Sync, an authenticated same-origin request and a current document grant. The API checks owner and revision before returning the original bytes and their SHA-256 digest. Android checks the digest, length, file type and PDF structure before saving. It accepts invoice PDFs and recorded supplier PDFs, JPEG, PNG or WebP up to 8 MiB each. Reopening the same saved version uses encrypted app storage and requires a current local grant. The Android picker writes a separate user-selected copy after a second scope and revision check.

This cache shares the existing 64 MiB media budget. Eviction requires a fresh authorized download. Unsynchronized originals remain in the editor queue. The phone checkpoints interrupted downloads in encrypted media storage when space permits. It sends Range and If-Range on retry. A changed digest restarts the download, and a mismatched partial response fails closed. Three focused API helper tests passed locally. A real picker, interrupted connectivity and authorized file transfers still need device testing.

## Lead schedules and date filters

Android requests pending follow-ups and scheduled or rescheduled visits during Leads sync. The server uses the authenticated CRM searches and joins only leads in the authorized directory. Missing, invalid, changing or oversized schedules show an unavailable status. Older clients omit the request header. A directory refresh can still succeed without a schedule.

The shared activity list reads up to 25 selected records per page. The schedule uses a maximum 24-hour authorization window within the directory grant. A later read asks for a sync without erasing the directory or drafts. Company dates determine today, upcoming visits and calendar presets. Overdue uses the current instant. Date filters compare UTC creation dates. Reopening a timed view recalculates the selection. Completion and cancellation are queued on supported builds and require server confirmation.

Tests cover the India midnight boundary, date ranges, due times, meetings in the visits queue, paging, missing or duplicate records and browser back navigation. Physical handset timings and signed upgrades remain release gates.

## Saved GST register history

Updated Android clients request the current Indian calendar month through today and up to eleven preceding months through the existing authorized filing RPC. The shared Finance view still opens month-to-date. It shows the actual saved date range and refuses to export partial ranges. The encrypted index selects only the requested dates from sales and purchases.

If the longer request fails or exceeds 5,000 documents in either register, sync tries the current month. If the combined JSON exceeds 3 MiB, only the complete current month is retained from that result. The threshold limits optional history, not the current month. A failed current-month request cannot renew the grant. Legacy registers keep their original coverage. Workpapers remain drafts and filing or reconciliation requires the server.

## Settings detail routes

The bundled application renders the shared Documents, Team and Preferences sections. Settings checks the saved navigation cards before displaying a tab. The mobile response adds only company currency, time zone, workspace status and a connection flag after the organization view and scope checks. It excludes source profile contents, identity and bank settings. Team invitations, permissions, integrations, resets and company edits still require their existing server flows.

The Leads change passed the packaged synthetic browser job 158308837998. Local tests for mobile modules, scheduled activities and GST history passed 34 cases before the Settings expansion. These runs do not establish physical device performance.

API 34 emulator job [158308837520](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51250618335/job/158308837520) on 09c9b93 measured 174, 189 and 200 ms for the first 40 encrypted rows from 1,000 synthetic messages. It verified 196,673 attachment bytes and the draft revision on codes 38 and 39. That run predates the six-install extension. It measures storage reads on an emulator, not opening or rendering a conversation on a handset.

## Reopening saved quotation PDFs

The PDF authorization check uses the encrypted quotation revision inventory. The root quotation ID cannot substitute for an authorized draft or issued revision. Removal or expiry in a complete directory takes precedence over stale shared pages. Older page-shaped directories remain readable. The shared PDF helper's timestamp-only query resolves to the same saved quotation. Agreement, arbitrary query and token URLs remain excluded. This supports reopening previously cached PDFs within the existing size limit. New PDF rendering and annexure assembly still require the server.

The extracted Settings view passed the packaged browser job [158312888829](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51251839489/job/158312888829) after separating the decorative arrow from the link label. Both source checks now include the shared view, with all nine focused Settings cases passing locally.

## Mounted workspace authorization – 23 December 2026

The shared lease watcher uses elapsed monotonic time alongside wall time
so moving the device clock backwards cannot extend the mounted session.
An omitted expiry keeps the legacy 24-hour limit. Explicit null expiry
fails closed. This guard is in memory only and cannot detect clock changes
across process restarts. It does not delete queued work or renew permissions.
The lease and offline Node suites passed locally (23 passed, zero skipped).

## Directory filter recovery – 23 December 2026

The bundled Marketplace and Quotations forms reuse the website controls.
Unsubmitted search text and the industry or status selection use the existing
encrypted, URL-scoped view state for the matching module version. Applying
filters still requires Find products or Filter. A new catalog version or
eviction from the 40-view history can reset controls. Purchase submission
and official quotation changes still need server confirmation.

The previous packaged expiry failure was reproduced with a clock replacement
on page restoration. After the repair all 24 local Node cases passed with
zero skips. A synthetic input check covered both directories, unrelated
modules and POST exclusion. Packaged device persistence remains unverified.

## Existing cutlist submissions – 23 December 2026

A second Save while an existing project request is pending retains the
original request and writes a separate editable draft. The version conflict
screen shows read-only phone and synced panel summaries when both are
available. It neither merges changes nor resubmits automatically. Initial
project creation and incomplete unit controls are separate workflows.

A standalone Node exercise with a stub validator checked simultaneous saves,
reopening, stale versions and uncertain submissions. This is not a schema,
device storage or provider delivery test.

## Cutlist project setup – 23 December 2026

New bundled cutlist forms keep project selection, name, customer and site
address in a scoped editor draft per source. Reopening the same entry point
restores partial values. Create Project validates the document and replaces
the draft with one pending request. Stale writers cannot replace newer edits.
Standalone checks with a stub validator exercised restore, source isolation,
stale edits and repeated creation. Physical restart testing is outstanding.

## Interior tool project selection — 23 December 2026

The bundled cutlist directory now routes the four tool pickers through the
website's InteriorWorkspaceHome. It uses the existing authorized project list
and canCreate flag. Opening an individual project retains the indexed ID read
and membership check. The shared picker computes panel and board counts once
per projects array reference and reuses them for totals and filtered cards.
Opening a large directory still reads all its projects. Device latency is
unmeasured. No storage, synchronization, signing or channel changes.

Local checks on the changes over e80f427 passed 38 Android Node tests and
41 Cutlist Vitest tests in three files. The bundled directory loop passed
online and offline in Chromium with a simulated native bridge. See the
coverage file for scope and limits.

After integrating b73a151, the runtime rebuilt and 38 Node and 42 Cutlist
tests passed. Restored both histories from e80f427 retaining the setup note.

## Existing project unit controls – 23 December 2026

Existing bundled projects keep unit dimensions, item selection, finish
overrides, open panel controls, generated panel rows and their generation
source in a separate editor draft. Only committed project panels enter the
submission. A local queue exercise verified separation using stub parsers.
Real schema and packaged checks are separate. New project setup recovery
does not establish this coverage for a newly queued, unconfirmed project.

## Customer receipt preparation – 23 December 2026

The bundled Payments tab uses the website FinanceForm and receipt fields
for a selected contract after an authorized sync with active methods.
Drafts are separate from posted receipts. The native guard requires a
current Payments grant and a contract in the synchronized recording scope.
Neither an offline save nor reconnect posts a receipt. Confirm current dues,
allocations and payment evidence online before recording the transaction.
Legacy snapshots need a refresh to enable the form. Physical tests remain open.

## Operations register parity – 23 December 2026

The Android list and detail routes now cover the 26 entities in the shared
operations schema. Added stock lots, stock counts, inventory movements,
material issue items, plan revisions, task dependencies, execution events,
lot costs, subcontractor order costs and work measurement costs. Authorized
cost registers project only their own additional cost fields. Raw snapshots
are excluded. The existing membership and per-entity permission checks apply.
This covers saved register reads and pagination. Stock adjustments, cost
edits, approvals and unsynced records still need separate action support.

A local Node check compared all 26 entity names and verified the lot cost and
snapshot exclusions. Browser and native test cases are included for CI.

## Receipt and register checks – 23 December 2026

Both Android hybrid jobs passed at `4ca83f3`, including synthetic receipt draft
creation and the emulator rehearsal. Nine isolated receipt loader checks
covered identity mismatches, missing permissions, active methods, field
minimization and lookup failure. The ten additional register fixtures at
`4b7ff07` changed the final Back destination. They now run before Reports
and BOQ, retaining the original history assertion. These checks do not
establish physical-device delivery, posting or production upgrade success.

## Packaged verification at 1f4f220 – 23 December 2026

All seven workflows passed. Foundation reported 2,609 tests across 256 files,
42 browser passes with 93 skipped, and eight recovery passes. Packaged
Chromium ran the added register lists and details online and offline, saved
and edited a single receipt draft, and verified Back navigation without
a document reload. The native storage and upgrade emulator job passed.
The default Vitest list omitted the separate receipt loader and register
projection tests at this checkpoint. They are explicitly included next.
These results do not establish physical performance or release signing.

## Related operations records

Shared detail screens link declared UUID references to stock lots, locations,
transactions, material requests, tasks, work orders, measurements and plans.
The destination must still pass its own route and access checks. A local Node
exercise found 13 declared relationships and rejected malformed IDs. The
packaged test follows a movement to its lot and returns through history.
These read links do not authorize any stock or cost changes.

## Employee directory and payroll overview

The saved Employees route shares EmployeeWorkspace and the India payroll
month calculation with the website. Team management access is required.
Salary amounts require payment viewing access. The snapshot covers staff,
attendance for the sync month and proof status without document downloads.
Profile changes, attendance entry, verification and salary recording stay
online. A packaged synthetic check covers search and restricted salary UI.

## Attendance preparation

The shared attendance form can save local drafts on refreshed employee
snapshots. Reopen a dated draft to edit it. The editor checks the employee,
date and saved revision before replacing a draft. A current roster grant is
required. Generic submission and background posting are blocked. Recording
authoritative attendance still requires the connected employee service.

## Attendance delivery

Queue attendance for sync explicitly promotes an unchanged saved draft.
The native worker requires a matching confirmation token and employee grant.
The endpoint checks the current roster and date. Identical existing entries
are acknowledged, differing entries require review. A lost response stays
unconfirmed. The preflight and the existing attendance RPC are separate
operations. Concurrent writers still need database-level conflict tests.
No production attendance entries were submitted during development.

## Concurrent attendance writes

Deploy the attendance commit migration before the app server. Both current
website and mobile writers take the same transaction lock per organization,
employee and day. A matching mobile replay succeeds without another save.
A different existing entry goes to review. An explicit website correction
can replace the previous entry. Older clients calling the legacy database
function directly do not participate in this lock.

## Queued call and visit outcomes

After a workspace refresh, users with the corresponding CRM grant can record or cancel saved follow-ups and visits. Android checks the visible appointment ID, type, status and version before queueing. Each scope, appointment type and ID has one slot in the existing encrypted edits queue. The status distinguishes a pending change from a delivery requiring review. A lost acknowledgment must be checked before resubmission. The normal CRM action checks current permissions and record version again when Sync is enabled. A local save does not mark an activity complete. The next successful Leads refresh reconciles the schedule.

The local mobile command and activity tests passed 20 cases with synthetic data, including separate management grants, denied lead access, mismatched IDs and rejected outcomes. Live customer records were not used. End-to-end device reconnection and resolution of conflicts remain release gates.

## Buyer request history

The website and Android use the same purchase request list and detail view. The buyer RPC supplies up to the latest 100 authorized requests. Search uses product name, supplier and request ID. Status filters and 25-row pages preserve the original order. Rates and totals come from each saved request. The detail view refuses missing or filtered requests. The original purchase grant and 24-hour expiry still apply. Creating requests, seller decisions, delivery and payment remain online.

Two local tests exercise list boundaries, saved rates, filter preservation and missing records. The Android browser fixture follows the second page to a specific saved request and checks Back restores the filters.

## Package library and studio handoff

The Android library restores industry tab, status and search (up to 160 characters) using the existing encrypted, version-bound view store. The website keeps its initial defaults. Active construction package links carry only the ID and industry into the bundled studio. The studio checks its own granted industry and active pricing before showing the form. An unavailable selection shows a return link. Opening an existing phone quote uses its own saved pricing. Other industries and package management still require the website.

[Buyer request validation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51322180831) passed the packaged browser and emulator jobs on `0aa9781`. These checks do not establish physical device performance or production signature compatibility.

On `0aa9781`, the [emulator instrumentation log](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51322180831/job/158547902022) reports 113, 114 and 108 ms respectively for the first 40 encrypted rows from 1,000 synthetic messages on codes 38, 39 and 40. All three retained the draft revision and 196,673 attachment bytes. These values measure a storage window on the emulator. End-to-end conversation opening and signed customer upgrades remain unmeasured.

The first package handoff run exposed an obsolete assertion for a standalone tab state. The regression test now checks the two permitted tab values, the construction default, empty search, all statuses, exactly two tab elements, their selection bindings and one management label. The local quotation UI suite passed 82 tests after this change.

## WhatsApp external attachment viewers

The external viewer still receives a temporary decrypted FileProvider copy. The five-minute expiry is supplemented by an orphan sweep on main activity creation, cleanup on failed handoff, and invalidation on sign-out, scope change or line removal. The live set is process-local. The sweep touches only files inside the private chat-view cache. A killed process cannot execute timers while stopped, so orphan cleanup occurs on the next main activity launch. Removing a file cannot retract bytes already read by an external application.

The package library and studio scenarios passed [packaged browser and emulator checks](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51323094476) at `52b012e`, before the source assertion repair. The separate web and Foundation runs on that commit failed the tab-state assertion.

## WhatsApp reply operation receipts

After a positive send response, native SQLite removes the checked row and stores its encrypted payload fingerprint in the same transaction. The indexed receipt key binds the user and company scope to the client operation ID. Replaying that operation with the same line, recipient, body and quoted parent cannot enqueue a second message. Reusing it with different content fails. A new identifier permits intentional repeated text.

Receipts use the existing queue bucket, survive ordinary cache cleanup and remain on the installation. No plaintext message history is added to the receipt. Receipt storage grows with accepted operations. Existing queued rows remain readable. There is no backfill for earlier sends. An interrupted response or failed local commit leaves the checked row for review. A successful send is not evidence of delivery or reading. This protection does not deduplicate independently created operation IDs across devices.

The SQLite regression covers reopen, cross-scope isolation, payload mismatches, failed authentication and a forced receipt insertion failure after the queue rewrite.

## CRM quotation handoff

The bundled workspace recognizes single-lead quotation links from CRM and routes them to the local studio. The link contains only a UUID. The studio looks up the saved choice and uses the shared website form for contact, classification and floor defaults. Missing choices are refused. Another unfinished contact is preserved with a resume link. Saved phone quotations take priority over URL prefill. The options feed includes 25 recent authorized leads. For an older enquiry the runtime reads the selected saved lead detail and checks current directory membership, scope, quotation rights and enabled service. A current saved detail with quotation defaults is required. Older snapshots need one authorized refresh. Only the selected contact, service and floor fields are projected into memory. They are never appended to the persistent options feed. The earliest expiry among the directory, detail and quotation grants applies. The activity checks the selected record again on resume. The same rule protects restoration of an older contact draft.

The existing Won lead control already stages a project link for a quotation-linked lead. The server rechecks conversion rights, version and current quotation at delivery. This is separate from new customer project setup and from final contract approval.

## Issued quotation revision requests

After refreshing command permissions, an authorized phone can request a new draft from a saved issued revision. The source stays protected. The native queue accepts the revision ID, quotation ID and exact version, checks the saved revision grant and allows one pending request per source. The existing worker marks uncertain sends for review before the POST. Sync OFF leaves the request on the phone.

The mobile API checks both quotation view and creation grants, the current company, the issued status, source version and the quotation's current revision. It submits only the clone operation to the same repository as the website. The new revision must be saved by the server and refreshed into the directory before editing. This does not issue a quotation, create a contract or record a payment. Superseded revisions still require the website.

## Chat attachment download recovery

Downloads retain encrypted, scope- and message-specific prefixes at approximately 1, 4, 8 and 12 MiB when space permits. A transport error also saves a newer incomplete prefix. The format remains compatible with earlier range downloads. A partial response must match the original digest, offset and declared range. A full response starts over. Android verifies the complete file against the required server SHA-256 header, retains the digest with encrypted metadata, and removes the partial after saving data and metadata. The existing 16 MiB limit remains. A damaged encrypted file can be redownloaded on open when a cloud copy was recorded, subject to current line access and Sync consent. Recovery cannot revoke an external viewer's existing copy.

These changes apply to incoming chat downloads. They do not establish resumable uploads, cross-message media deduplication or handset memory performance.

## Won lead project delivery

The Android background document worker can deliver a pending project link when Sync is enabled, the current company grants access to Leads and Projects, and the saved lead detail permits conversion. The original server action rechecks conversion rights and optimistic version and returns an existing or newly linked project. No offline contract, agreement, payment or milestone completion is inferred. Both foreground and background delivery require a positive acknowledgment with a project UUID and retain the source lead ID and version. An unresolved send blocks another request for that lead while unrelated leads can continue. Missing detail permissions hold the request until a later authorized sync.

## Finance salary ledger

The Salaries tab uses the same ledger rows, month default and totals as the website. The mobile loader checks the current account, company, Finance access and payment viewing rights before returning the display fields. Payment references, notes and payment timestamps are omitted. The native route accepts the saved month only. The ledger labels the saved month and warns at the database limit of 1,000 entries. Other months, salary entry and payment confirmation still require the online workspace. This ledger is separate from employee attendance and site labour.

## Workspace retention and payroll filters

On 23 December 2026 the Android job at c13dde1 failed because one register test still rejected the supported Salaries route. The replacement checks the saved ledger route and rejects contracts, payment paging and payment actions on that tab. The separate permission and month tests still apply.

The workspace now removes expired and superseded views before applying the five- or eight-view limit. This avoids dropping unrelated forms when stale entries appear late in the cache. Eviction still unmounts forms. Only explicitly saved drafts survive process loss.

Finance and Employees now use the same India payroll month boundary. The shared ledger filters loaded entries by employee and payment status while retaining the month totals. Android stores the bounded search and allowed status with scoped, versioned view state. Other months, recording and payment confirmation still require the online service.

Local checks passed 26 Android Node tests and four salary snapshot tests, including year rollover and invalid amounts. The new packaged filter scenario requires CI verification. Physical upgrades, offline recovery on handsets, production signing and release remain outstanding.

## Attachment staging and release channel checks

One missed native write reply retries the same local attachment part once, with a new request ID and the same file key, offset and bytes. This requires a storage generation and unchanged owner. A second timeout leaves the row uncommitted. The final row save and external submissions are never retried by this mechanism. Resuming a server upload after process termination remains separate work.

The hosted packaging path checks the signed runtime marker, including when no installed version was supplied. Only pre-migration versions through code 37 may omit the marker. Both Original and Stable use this check.

Local verification passed 130 editor and payroll Vitest cases, 31 Node cases and two Python release tests with synthetic Android tool output. The 390-pixel packaged test at 40c7cc0 found an invisible payroll search field. The filter now reserves its own full-width input row. Verify the packaged interaction again before promotion.

## Project planning visibility and regression coverage

The packaged browser and Android emulator jobs passed at 9d03ff8, including the corrected payroll filter interaction. That emulator run uses isolated application data.

The shared milestone cards now show saved date ranges, same-day work and overlapping stages. The project header shows an indicative physical-work finish when the existing forecast supplies one. Material delivery, test and QC dates use their own canonical item kinds. On phones they are display-only without a corresponding grant. The current mobile schedule context authorizes work and check items only. No new offline write permission, QC approval, procurement or payment action is implied.

The regular Vitest list now includes the salary snapshot and project item schedule suites. The latter checks the current timeline component and RPC selection, retaining the date, access, overlap and physical progress cases. Local checks passed 323 tests across 24 suites plus 31 Android and release Node tests and two synthetic Python packaging tests. Physical upgrade, performance, call, offline authorization and signing gates remain open.
