# Business OS 3.0 development candidate

The universal React Native / React Native Web application lives in
`apps/universal` and participates in the root pnpm workspace. The application,
canonical backend and shared calculation engines are being integrated on
`business-os-v3`. Production replacement and repository cleanup remain gated on
the acceptance work below.

## Current acceptance checkpoint

Production release, complete module parity, hosted staging and physical-device
acceptance remain **false**. The current inventory has 73 feeds, 67 editor kinds,
13 simple editors, 139 screens, 124 route handlers and 273 exported server
actions. Its 689 generated checklist entries remain pending acceptance. Static
discovery and partial workflows do not certify complete module parity.

The `16a7627` review candidate passed the complete [Foundation workflow](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52135311554),
including 9,471 root tests in 618 files and the isolated database and recovery
gates. Its [Android emulator job](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52135311433/job/161219254650)
observed loss and recovery of the default network. Both wrong and missing keys
failed closed, preserved committed data and allowed both synthetic workspace
drafts to reopen after key restoration. The [iOS simulator report](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52135311433/job/161231327328)
records launch, workspace switching, restart and quotation and BOQ recovery.
iOS network isolation and physical-device behavior remain unverified.

The later `698f46e` [browser and export job](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52140342191/job/161229290666)
passed 131 Chromium cases, 43 Playwright workflows and all three Expo exports.
Its synthetic workflows covered measured masonry openings, offline agreement PDF
recovery and earlier unfinished work in the daily plan. These results apply to
their recorded candidates. Hosted staging and release gates still apply.

The `09a389d` [Android emulator evidence](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52145141295/job/161250770062)
recorded ten disconnected observations and recovery of both synthetic workspaces
after wrong-key and missing-key checks. Its browser workflow passed 45 Playwright
cases, including the saved laminate reload regression. The `c9ecba0`
[browser workflow](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52147041420/job/161250520088)
passed 46 cases, including measured and excluded room flooring. The `d0fe760`
[browser run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52147404998/job/161251875394)
verified that staging WhatsApp inbox filters survive returning from a thread and
that workspace switching removes the previous view.

The [public deployment diagnostic](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/52148872061/job/161254885114)
on 27 December 2026 received HTTP 200 for the homepage and login, HTTP 503 for
the WhatsApp calling validation request and HTTP 404 for `/api/health`. The
branch contains the liveness route and rejects malformed calling connection
IDs with HTTP 400 before workspace authorization. Hosted routing and origin
behavior require separate verification. This diagnostic used no tenant session.

This batch integrates the shared daily-report workflow onto
[c591d9ee](https://github.com/rravidce-propulsebussiness/interior-business-os/commit/c591d9ee2a08a986f1a1e42a504cfe4ef6a85e53).
It reuses the retained report validation and canonical transaction, with one
admission endpoint and one versioned commit/receipt pair. The unused unpublished
v1/context routes and adapters were removed before integration; their meaningful
boundary and SQLite-recovery regressions now exercise the actual admitted path.

The shared project UI retains all eight raw report fields, saves unfinished
input in the encrypted workspace, captures an immutable original and separates
queued, uncertain and server-confirmed outcomes. Exact receipt recovery never
resubmits an uncertain report. Gate and report commands share one registry,
outbox and worker. Both directions of the busy-worker handoff preserve the
queued original and resume through the existing bounded scheduler.

The combined local source passed 602 Node storage/platform cases, 744 universal
cases in 39 files and 1,960 canonical/API cases in 73 files. The combined
universal runtime/test, core and database strict TypeScript programs passed.
The backend candidate also passed Next type generation and business-app strict
types before integration. The combined
PostgreSQL 17.12 report harness applied 399 migrations and passed 92 markers:
65 retained SQL assertions, 13 retained type/concurrency groups, ten admitted
report groups and four fixture-setup notices. The direct role-precedence case
denies fresh report admission and stale commits after a restricted construction
assignment while retaining exact actor-bound, read-only receipt recovery.
These are isolated fixtures; no production database connection or migration was
used. Suite counts overlap. The seven new rendered report cases remain
mandatory in CI and have not run locally: the Playwright download returned 403,
and the separately verified Debian browser could not launch because its required
socket operation was denied by the execution environment.

The build-time Expo update guard now admits only one bounded public PEM
certificate using the same relative-path resolution as pinned native generation.
Disabled configurations discard carried certificate/metadata without reading
credentials. All 51 focused update cases passed, including actual Android/iOS
CNG configuration functions. These checks do not establish native signature
enforcement, installed signer continuity, a production channel or device upgrades.

Published c591 passed its PR merge source gate: 582 Node cases, six migration
guards, 108 Android and 66 iOS portable cases, 652 universal cases in 35 files,
1,754 canonical cases in 69 files, 13 webhook cases and three dependency checks.
Formatting, lint, strict types and generated inventory equality passed. Its
browser/export gate passed 123 actual Chromium storage cases, 35 Playwright
workflows and all three JavaScript exports. Those results precede this report
integration and cannot be substituted for its forthcoming CI results.

The earlier cbf0 complete Foundation workflow passed 9,265 tests in 614 files, focused
quotation cases (263 in 19 files), media/admin cases (59 in 10 files), all
four application builds, 397 unique migrations, 89 preserved migration hashes,
21 media SQL checks and five dedicated concurrent transaction groups. Fourteen
workspace type programs and the tools checks passed. All 37 stage-rule cases
and three reachable quotation rendering cases executed. Configured production
dependency, browser/provider-source and selected-text secret scans passed.

The retained browser suite passed 42 cases and skipped 93, including all
39 instances of 13 live-authenticated workflows. Eight password-recovery
fixtures are not database disaster-recovery acceptance. Suite counts overlap.
These fixture results do not establish hosted provider integration, production
migration, full module parity or representative device performance.

Published 62d added a project/site authorization correction and
failure-only iOS destination observations. The authorization change prevents
an active restricted construction assignment from receiving the organization
manager fallback without a permitted project manager/director assignment.
Owner/admin, explicit legacy roles, canonical writers and exact receipt retries
remain authoritative. The complete predicates fail closed for nullable role
checks. Its isolated role fixture has emitted all 102 successful assertions, and
the combined report harness separately exercised the corrected fallback around
the report writer. The full local retained database verifier is still running;
its terminal result is not inferred from these completed components. PR98 remains open because
its other plan/procurement contracts are not fully ported.

Local execution is restored. A clean, frozen pnpm 10.34.5 install completed in
a separate integration worktree without changing the lockfile. Daily-report
authority is still a finite live staging admission. Persisted drafts survive,
but a restart, background retirement or expired grant requires fresh admission.
Durable offline authorization, complete domain tables, attachments, hosted
provider integration and complete module parity remain implementation gates.

## Native runtime and simulator signing

The earlier cbf0 compiled the Android development preview and passed artifact
identity, test signer, ABI and embedded JavaScript checks. Its actual emulator
run passed the required local workflow, restart, connection presentation and
wrong-key/missing-key preservation and restoration checks. The final timing
marker followed all mandatory checks. Root inspected the actual invocation;
uploaded archive metadata matched its log digest. Archive JSON was not
independently downloaded in that review.

One cbf0 emulator sample reported 1,835 ms for its first COLD launch and
1,028 ms after force-stop. Host-observed intervals were 8,711 ms to the offline
indicator, 6,682 ms for first local-lead navigation and 15,941 ms from relaunch
to recovered draft. These intervals include ADB/UIAutomator overhead. Warm
startup, memory, large databases and physical-device performance remain
unmeasured. The earlier 6497 emulator also passed its mandatory gate.

The actual 6497 iOS Release build and built signature/embedded-entitlement
verification passed. Runtime then failed at StandalonePreviewTests.swift:133:
the Settings link was found and tapped, but the scoped `Sync & settings`
heading was not found within the unchanged 30-second deadline. No post-tap
hierarchy or destination observation was retained, so a specific navigation
root cause is not yet established. The cbf0 iOS job was abandoned without
step output; it supplied neither an application failure nor runtime acceptance.

The 62d diagnostic freezes that destination verdict before collecting fixed,
read-only observations, then reaches the unchanged fatal assertion. It reports
bounded content-count categories, fixed title/hittability/selection observations
and fixed synthetic Settings markers. Parser and both workflow allowlists have
the same 55 labels; the 32-stage cap is unchanged. It emits no raw hierarchy,
arbitrary labels, screenshots or private content. No selector, wait, retry,
signing rule, encryption rule or runtime requirement is relaxed. All 65
portable iOS cases passed locally. The later c591 change identifies the actual
shared heading Text with an exact route-specific test ID and title instead of
requiring wrapper-descendant membership. It retains the 30-second deadline,
fatal assertion and failure observations; 66 portable cases and the exported-web
heading check passed. Both actual simulator runs were still compiling at this
checkpoint, so the native navigation result remains unverified.

The 62d Android development build separately passed 959 Gradle tasks and artifact
verification. Its APK has SHA-256
`92f138e2eefc37a31348ec4ca5574ea252538f6c9128087106665b779c92f669`,
70,170,611 bytes, isolated package `in.sghomes.businessos.v3development`, code 1
and the retained development test signer. Its emulator run was still in progress;
compilation is not runtime acceptance. No production APK or AAB is published.

The simulator signing correction applies only to the generated application
Release simulator target. Ordinary Xcode signing uses an isolated ad-hoc identity
and copied entitlement plist. Built checks verify standard signatures and actual
embedded XML application identifier/keychain group for each architecture, then
recheck before simulator setup. Debug, device and dependency-target settings and
the original plist are unchanged. Simulator signing is not production Apple
signing. Earlier failed/cancelled runs and the completed one-use artifact
inspection remain in the immutable evidence history.

All previews use isolated development identifiers, Android code1/test signing
and development-only iOS simulator artifacts. No production signer, physical
device, live provider, in-place upgrade or complete iOS offline acceptance is
claimed.

## Implemented changes and remaining platform acceptance

Native attachment printing and sharing use a private callback that retains each
temporary file through the OS handoff and a minimum 15-minute grace. Startup and
foreground maintenance cover recognized reserved-cache payloads across retired
owner namespaces. Persisted bounded markers survive restarts; monotonic expiry
recovers failed timers; a round cursor reaches later payloads and owners.
All 22 policy tests and strict types passed in actual CI.

Maintenance is scheduled independently of workspace admission, but it does not
finish before admission. Each pass limits later metadata/deletion work to
16 namespaces and 16 recognized payloads per namespace, while Expo Directory.list
still materializes an unpaged array. Enumeration memory and latency remain
unbounded. Persistent clock/I/O errors retain safely and retry; a short process
lifetime can interrupt cleanup. Native receiving-app, restart, printing and
sharing behavior still need runtime verification. Durable encrypted files and
SecureStore keys are unchanged. Cloud upload resumption/restoration are separate.

The selected quotation stage-item rename rule is shared core logic.
Stage-derived mandatory inspection protection, duplicate checks, immutable
snapshots, flow/guide references and final save validation remain authoritative.
Its 37 tests passed, including all 18 new cases, within the canonical suite.

The current reachable quotation path uses PaymentScheduleEditor and the
company-settings-synced ConstructionProgramEditor. It does not invoke the
retained StageRequirementsEditor or MilestoneWorkflowBuilder. This batch adds
materials guidance and the existing Finance Expenses link to that actual form,
with three rendering cases covering saved fields and issued/read-only behavior.
Those three cases passed in the fd0b canonical suite. The existing read-only work sequence and
persistence contract remain intact. PR235's unique quotation-specific editing
proposal stays preserved and unresolved; the PR remains open. This extraction
does not complete universal quotation-module parity.

Android timing observations reuse existing launch and UI actions. Three new
portable cases passed; no extra ADB command, navigation attempt, retry or timeout
is added. Observations are emitted only after existing runtime/encryption
acceptance succeeds. The actual 2d6 emulator produced one sample: Android reported 3,260 ms for
its first COLD launch and 1,378 ms after force-stop. Host-observed intervals were
7,742 ms to the offline indicator, 7,959 ms for the first local-lead navigation
and 16,146 ms from relaunch to the recovered draft. Host intervals include ADB
and UIAutomator overhead; they are not app-only timings. Warm startup, memory,
large databases and representative physical devices remain unmeasured.

Incremental projection commits now avoid a redundant core full-domain read
when a verified delta contains no deletions. The backend still validates the
full image and cursor inside its transaction. Snapshots, deletions, grants,
expiry, revocation, transport admission and rollback checks remain unchanged.
Ten added cases use actual SQLite instrumentation, including a 1,024-row fixture;
all ten passed at 01a8. The upsert case observed one full backend read containing
1,024 rows. This is a read-count improvement, not proof of
incremental backend complexity or device performance.

## Repository consolidation

PR310's media routing, signature handling and additive MIME migration were
verified through focused tests, all 21 new SQL checks and complete Foundation.
Production still has the old WebP/PDF/MP4 constraint; no production migration
was applied. AVIF full decoding and decoded pixel limits are unverified.

PR706's four duplicated administration groups are shared: brochure controls,
website controls, domain styles and owner-theme styles. App-local adapters
retain server actions, permissions and payloads; CSS bytes are preserved.
The plans link targets /admin/plans. The extraction removes 1,196 net source
lines. Both rendering cases passed in focused/full Foundation at aa76 and 97dade,
with strict types and all four builds. PR706 was then closed with evidence;
interactive hosted submission remains a separate acceptance requirement.

Eight superseded PRs are closed with explanations and reference PR760:
705, 703, 552, 569, 571, 310, 2 and 706. PR2's alternate vinext preview was
deliberately retired under the approved architecture, not represented as merged
or functionally equivalent. All source branches remain.

The complete December27 00:35:18 UTC refresh contains 765 branch heads,
four tag refs and 757 pull requests, including 41 open PRs. Live and fetched
references matched. Main is unchanged; no branch or release tag was deleted.
Unique invoice, invitation, structured package, quotation-override, labour-gate
and competing native proposals remain preserved. Old package writers must not
replace the current 32-section and pricing-aware canonical transaction.

Live GitHub rulesets now block deletion and force-push of `main`, and block
replacement, deletion and force-push of every tag, with no bypass actors. Tag
creation remains allowed. Both rulesets were saved through the repository UI
and independently verified through the API. A separately reviewed set of 81
branches is actually contained in current main and has no identified repository
workflow, release or open-PR dependency. Deletion still awaits external deployment
binding verification. GitHub currently has no configured environments; Hostinger
requires sign-in before its deployment bindings can be inspected. No security
protection or production deployment was disabled to complete this review.

The exact cbf0 tree has 3,990 tracked blobs totaling 43,105,763 bytes. GitHub's
repository/history metric is 300,039 KiB. These measure different scopes and
precede the new authorization/diagnostic batch.

`Business_OS_Repository_Recovery_2026-12-27.bundle` is saved in Library. Its
305,346,552 bytes have SHA-256
`926b2f4cb285d0112d024ab3a0bd681b170918ef2c80b1cfc35ea459c939dfe5`.
An independent restore from the bundle alone matched all 770 direct references
(765 heads, four tags and a backup-only local recovery head); strict fsck passed,
with 7,990 reachable commits and no prerequisites or shallow history. The exact
saved Library version was materialized, hashed and verified again. This capture
includes cbf0 and excludes later published 62d/c591 and the new report/update
integration. It must not be described as a backup of those later sources.

The original dirty c7f5 checkout is untouched. Its 35 modified or untracked
files, exact patches and manifest are separately saved in
`Business_OS_Unpublished_Work_2026-12-27.zip` (256,215 bytes; SHA-256
`c146c6ec25100f987982ac56bf840ec5d5888691c5bcba1f06f1a7d32acf24a9`).
Every archived source hash and the original source hashes were verified.
Recovery preservation alone does not establish branch deletion eligibility.

The dated sections below preserve earlier evidence. Current decisions use
source-specific outcomes above and `v3/acceptance-evidence.json`.

## Single frontend development entry point

`pnpm dev` launches the universal native development client only. Use
`pnpm dev:web` for the same frontend in a browser and `pnpm build:v3:web`
for its web export. When testing the existing API locally, start it separately
with `pnpm dev:backend` and configure the reviewed development origin.
The default workspace development command no longer starts the legacy Next.js
frontends. Existing API hosts, reference screens, release-verification tools
and deployment checks remain until their dependencies and feature parity have
been migrated and verified. This change does not remove legacy source, bypass
staging authorization or change the production release identity.

## What is implemented

The shared lead UI is connected to the staging-only v2 snapshot/delta and
module-authority boundary. Automatic reads run one bounded page per foreground,
online interval; explicit Refresh and Pause controls retain the original
authority deadline. A four-field existing-lead editor now composes fresh record
admission, encrypted local drafts, immutable commands and explicit receipt
recovery through the same workspace and existing worker. An exact linked
confirmation can retire only the submitted draft and seed a subsequent explicit
edit from a fresh grant's baseline. Newer or failed input remains preserved.
Its client composition
has actual SQLite and rendered Chromium proof with synthetic HTTP. Hosted
staging, physical-device, all-module and production acceptance remain false.
The app is still a development candidate.

The shared project-entry screen now connects an exact reviewed project header,
fresh command or receipt-purpose admission, three raw gate fields, durable local
drafts and the same outbox/worker. It includes bounded project selection, saved
draft discovery, explicit offline queueing and receipt-only recovery. The
[workspace contract](../docs/v3-project-gate-workspace.md) describes capture
identity, retirement and failed-input recovery. Its finite live admission does
not provide persistent offline authorization after restart or expiry.

The new-lead route now composes the complete construction/interior intake,
company-configured questions, private raw drafts and explicit canonical create
delivery in the same workspace. Lead editing and creation share one installed
command registry and worker. Saved-draft discovery and attempted-submission
discovery expose IDs only; exact capture access is required to open input or
check a receipt. The [capture contract](../docs/v3-lead-create-workspace.md)
describes atomic raw-image correlation, fixed local retry identities and
receipt-detail lifetime. This initial lane creates unassigned branch-null leads;
it does not establish all lead actions or long-lived offline authorization.

- Expo SDK 58, the root frozen pnpm lockfile, shared UI, local company workspaces,
  forms and domain calculations are connected to the existing repository.
- The existing quotation engine and extracted cutlist engine serve the universal
  application. Existing server-side writers remain the transaction authority.
- The durable scoped outbox and workspace store preserve local records, drafts,
  revisions, cursors and settings. Browser storage uses authenticated encryption
  and a nonextractable browser key. Native configuration requires SQLCipher and
  SecureStore. Android development encryption has source-specific emulator
  evidence below; iOS runtime and production-release verification remain pending.
- The isolated bearer API verifies Supabase users with the public client,
  rechecks current organization authorization and retains canonical RLS. It
  exposes seven minimal directory projections for explicitly allowlisted test
  organizations. Its environment gate is closed in production. See
  [the API contract](../docs/v3-universal-api.md).
- Native auth exchanges a provider ID token through the public Supabase client.
  The staging client uses bearer requests, rejects late responses after account
  or company changes, and never interprets a directory page as a complete sync
  snapshot. The project-gate v2 client now connects exact live admission to the
  shared entry screen and existing worker, using the canonical commit and
  receipt-read RPCs with the retained original. Delivery is explicit; uncertain
  originals are inspected through receipt-only recovery. Other command families
  and live synchronization integration remain pending. The
  [lead edit contract](../docs/v3-universal-lead-edit.md) now adds exact retained
  receipts around the existing canonical writer and a fixed client/outbox
  adapter. The separate exact-record edit admission has core, HTTP and real PostgreSQL proof. Its [shared workspace integration](../docs/v3-lead-edit-workspace.md) now adds the four-field editor, one per-owner command coordinator, durable-before-send admission and receipt-only unknown recovery. This enables no tenant or production switch.
- Local platform adapters and tests cover protected attachments, file/PDF
  actions, device permission policy and browser storage. Their existence does
  not establish physical-device or notification-delivery parity.

The development Android package and iOS bundle identifier are
`in.sghomes.businessos.v3development`; the URL scheme is `businessosv3dev`.
These identifiers are checked in CI before native generation. Production update
channels are disabled and Android backup is disabled.

For project-gate delivery, the SQL receipt binds actor, organization, submission,
project and exact decoded business-field strings. The HTTP body echo preserves
the client's serialized original for request correlation. JSON member order,
insignificant whitespace and escape spelling are not retained by the existing
SQL receipt, so lexical byte retention is not claimed.

## Calling and notification boundaries

A fixed staging Android/FCM registration adapter now uses the existing server
registry and canonical WhatsApp/CRM eligibility checks. It cannot transfer a
registered token between accounts or organizations. Its client is explicitly
invoked, belongs to one authentication epoch and does not enable live UI,
background listeners or automatic retries. See the
[notification contract](../docs/v3-universal-notifications.md) and
[retained native calling inventory](../docs/v3-native-calling-inventory.md).
A separate [calling read boundary](../docs/v3-universal-calling.md) now exposes
incoming metadata and one call's recent events for explicitly reviewed test
provider lines. It rechecks current bearer/RLS/line authority, fences lifecycle
interruptions and exposes no control or provider dispatch. Physical notification
and calling behavior remains unverified.

The published Android `b2ab3cdf` job compiled the standalone release variant in
11m49s. Its artifact verifier then rejected the actual Build-Tools37 `V2 Signer:`
label even though the reported single public development certificate matched.
The retained artifact contains diagnostics only, so no APK is accepted from
that run. The iOS `b9123f92` job passed CocoaPods and reached Xcode compilation,
which exposed the Google SDK's imported Swift error-enum name. Checkpoint
`3319bce3` fixes those two observed failures without changing signing identities,
dependencies or deployment gates. Its Android build and strict artifact gate
now pass. The independently checked development APK contains the embedded app,
both required ABIs and exactly the expected development signer. This source
predates the shared lead editor and is not a production release.

The first emulator installed that APK but failed its launch command before
reaching app UI. Its diagnostic screen showed a Pixel Launcher ANR; the original
wrapper did not preserve command output, so the cause is not established.
Concurrent checkpoint `39d1d95e` resolves the explicit application component.
The iOS `3319bce3` job could not acquire a hosted runner and did not compile.
The later `b08c7045` iOS job acquired a runner and passed unsigned simulator
compilation. Checkpoint `2de3fa6f` also passed that compile gate and an Android
synthetic offline draft/calculation recovery run. The Android run used app and
radio-state assertions; it did not independently observe the default network.
No native-encryption, provider or physical-device pass follows from those
compile/artifact checks.

Checkpoint `b08c7045` also separates the strict app and Node test TypeScript
projects. Both use the app's pinned TypeScript 6.0.3. Historical local checks
with root TypeScript 5.9.3 are preserved as earlier evidence; they do not stand
in for the later clean CI compiler gate.

The validation concurrency group includes the commit SHA so distinct commits
can finish their native gates. Duplicate runs of the same ref and commit may
still cancel each other. This changes no deployment gate.

## Integration checkpoint on 26 December 2026

[Draft migration PR #760](https://github.com/rravidce-propulsebussiness/interior-business-os/pull/760)
is the single review location for `business-os-v3`.
[acceptance-evidence.json](acceptance-evidence.json) is the authoritative
source-specific validation record. This remains an incomplete development
candidate: full module parity, hosted staging, physical-device and production
release acceptance are false. Compilation and selected workflow tests do not
promote pending modules to complete.

The fresh b5b4c1c2 inventory read all nine branch pages, including the empty
terminating page: 765 unique branches and 45 open pull requests remain.
The original complete c7f5e733 audit covered 756 pull requests, four tags,
four releases and 4,517 Actions artifacts. Four explained PR closures and
one new draft migration PR account for the open-PR change. No branch has been
deleted. The b5 source tree contains 3,971 tracked files and 42,788,170 bytes;
GitHub reports an approximate repository size of 298,128 KiB.

The detailed refreshed inventory, locally restored Git recovery bundle and
uncommitted daily-report work remain in the disconnected execution workspace.
Library retention failed with `environment_offline`.
The bundle was locally verified against 771 reference/object pairs before
disconnection; it excludes later commits and uncommitted source. It is not a
verified externally retained recovery copy. Protected recovery references and
fresh deletion eligibility are still required before cleanup.

### Integrated fixes and actual test results

PRs #705 and #703 supplied the migration filename guard and webhook
receipt/retry fixes. PR #552 supplied adapted shared package-height snapshots,
explicit-clear handling and exact package identity; all 24 added cases passed.
PR #569 contained a required migration already byte-identical in main and V3.
Those four PRs are closed with replacement explanations. Their branches and
the migration are preserved.

At b5b4c1c2, both branch and PR source validations passed formatting, lint,
catalog equality, strict types, six migration tests, 527 Node tests,
97 Android harness tests, 46 iOS harness tests, 652 universal tests,
1,733 canonical tests, 13 webhook tests and three dependency tests.
These suites overlap other reported coverage and must not be added together
as unique tests.

The isolated PR #680 adaptation passed all 291 BOQ integrity tests, including
16 new cases with 41 assertions. Measured sajja/shelf steel now retains physical
cuts and installed weight. Purchased rod and concrete formulas are preserved;
existing binding-wire and steel-labour consumers use the installed quantities.
The zero-result fixture preserves the retained negative-zero ceil behavior.
Manual structural-cut overrides, invalid/ambiguous/orphaned override handling
and canonical save/report parity remain pending, so PR #680 stays open.

The focused PR #704 extraction treats only an exception while first obtaining
the request-body stream as pre-body retryable. Guard, write, close and response
uncertainty remain held. The retained Android b5 run executed 1,413 JVM tests
with zero failures, errors or skips and explicitly passed all seven reply-safety
methods across 196 readable reports. Debug/lint and unsigned package integrity
also passed; production signing was skipped. A longer reply timeout and live
lifecycle/provider validation remain pending, so PR #704 stays open. This
retained-client fix is not universal WhatsApp-send parity.

The full d2c6aaaa Foundation run passed 9,193 Vitest tests in 608 files,
workspace builds, types, formatting, lint and configured security scans.
A disposable PostgreSQL 17 database applied 396 migrations and passed configured
seed/type/catalog, authorization and concurrent receipt checks. Retained
Next.js browser suites passed 42 cases and skipped 93; all 39 instances of the
13 live authenticated workflows were skipped. Its eight password-recovery
fixtures are not database disaster-recovery evidence. This run neither modified
the production database nor exercised hosted acceptance.

### Native acceptance remains open

The d2c6aaaa universal browser job passed all three JavaScript exports,
122 real Chromium storage/workflow tests and 33 Playwright cases with
synthetic fixtures. Its standalone Android development preview passed compile,
test-signer, bundle and emulator gates, including force-stop/reopen and
functional wrong-key/missing-key restoration.

The later 76a9f6e2 Android emulator run failed during the native storage test's
restoration step. A subsequent b5b4c1c2 emulator run passed the same strict
offline/encryption gate, while its 122 browser cases and 33 Playwright cases
also passed. The earlier failure remains unexplained: this later success is
not a diagnosed fix or proof of repeatability.
The original handler hid the primary reason; a diagnostic-only patch preserves
the original and restoration failures separately, bounded numeric exit codes
and fixed slot names. It changes no filesystem operation, restoration attempt
or acceptance condition. Its four new harness cases require CI execution.

The 76a9f6e2 unsigned iOS Release simulator build and package/bundle checks
passed, but its fresh-simulator runtime/recovery step failed. The large job-log
connector returned `Transport closed`; the exact runtime phase has not yet
been retrieved. The earlier d2 iOS job was cancelled before executing any step.
No physical-device, live provider, production signing, app-store distribution
or production upgrade acceptance is established by these results.

### Deployed routing dependencies

A read-only Cloudflare audit found an active QA Worker on
`/auth/android/google` returning HTTP 200 with native login disabled for
matching legacy GET requests. Legacy clients therefore use their browser
fallback. This override has no client-version or user gate. V3's native
provider-ID-token path does not query that legacy endpoint.

A second Worker on `/.well-known/assetlinks.json` appends legacy test/QA
associations to valid origin responses; it does not associate the V3
development package. Both exact deployment/version references are retained in
the evidence JSON. Neither Worker generates the general hosted 403. The exact
failing URL/request or Ray ID is still needed to diagnose that issue.
No route, DNS, firewall, provider credential or production setting was changed.

The SFT snapshot reader accepts historical records. Older strict readers still
need compatibility and rollback verification before new snapshots are written
in production. All unfinished domain, authorization, synchronization, attachment,
native-service and release requirements remain in the parity and release gates.

## Verified evidence at the 25 December 2026 checkpoint

The machine-readable record is [acceptance-evidence.json](acceptance-evidence.json).
Results belong to their stated checkpoint. Concurrent work on the remote branch
must be integrated and revalidated before release; a successful earlier run is
not evidence for later changes.

| Check                              | Observed result                                                                                                                         | Limit                                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Repository enumeration             | 765 branches, 756 PRs including 48 open, four tags, four releases, 29 active workflow definitions, 3,987 Actions artifacts              | Snapshot at the recorded SHAs; provider deployment mappings are not independently verified                                |
| Recovery bundle                    | Bundle verification, fresh mirror restore and full `git fsck` passed; all 770 saved refs matched exactly                                | Covers the captured Git history, not later commits, uncommitted changes or database/provider state                        |
| Root Vitest                        | 548 files passed, 43 skipped; 8,359 tests passed, 45 skipped; exit 0                                                                    | Read-workspace/notification/calling stage; later edit/read-v2 sources have focused tests; skips are not passes            |
| Server auth and API regressions    | Seven targeted suites, 134 tests passed                                                                                                 | Includes mocked provider boundaries; no live provider or hosted RLS acceptance claim                                      |
| Integrated backend gate regression | Twelve test files, 338 tests passed with zero skips; strict TypeScript and lint passed                                                  | Includes 66 new gate HTTP cases and 138 existing gate cases; hosted delivery remains unverified                           |
| Isolated PostgreSQL baseline       | All 390 existing migrations and the unchanged verifier passed: 2,153 SQL PASS markers in 898.31 seconds                                 | Fresh PostgreSQL 17.7 on loopback only; all 533 database-source fingerprints unchanged; no production access              |
| Canonical gate receipts            | Existing retained-original harness: 77 SQL PASS markers; existing concurrency harness: five PASS markers                                | Local PostgreSQL transactions; no hosted auth or mobile-device claim                                                      |
| Foundation Node tests              | 284 passed, zero skipped, after the final completion and derived-baseline retry fixes                                                   | All data/platform Node tests; V3 preview/configuration guards are separate                                                |
| Browser storage and lifecycle      | 80 actual Chromium cases passed, zero skips, on integrated 79ac with the lifetime/register follow-ups                                   | Actual encrypted storage and shared React routes with synthetic provider/platform services; no physical-device acceptance |
| Exported universal browser UI      | 13 Playwright tests passed after a fresh web export on 0bd88a90f; earlier 79ac and published 2de3 checks remain recorded                | Desktop/mobile connectivity presentation across 17 local fixture screens; no full-module or hosted acceptance             |
| Expo dependencies                  | `expo install --check` passed                                                                                                           | Compatibility check, not native runtime acceptance                                                                        |
| Universal exports                  | Web, Android and iOS JavaScript exports completed                                                                                       | JavaScript exports are not native APK/IPA compilation                                                                     |
| Strict types                       | App TypeScript 6.0.3 strict runtime and Node-test projects passed; historical root5.9.3 checks remain separately qualified              | Exact b08c scoped CI data job passed; whole-root and native runs remain separately tracked                                |
| Existing application builds        | Business build, TypeScript and static generation passed after the read/calling/notification stage; earlier admin/websites builds passed | New edit/read-v2 routes have separate focused checks and still need their integrated build                                |
| Native builds                      | Android 3319 and b08c compilation/independent APK verification passed; 39d1 emulator did not reach workspace UI                         | Development artifact evidence only; iOS, native runtime, SQLCipher and physical-device acceptance remain separate         |
| Lead edit receipts and client      | 84 core/HTTP tests, 18 PostgreSQL proof groups, and 47 client/outbox tests passed                                                       | Working-tree stage; real SQL/SQLite with synthetic HTTP; no live edit authority/UI                                        |
| Incremental lead read-v2           | 341 core/HTTP tests, 11 PostgreSQL proof groups, 68 shared v1/v2 transport tests and 17 SQLite composition tests passed                 | Original deadlines, exact installed owner, bounded deltas and tombstones; UI/session checks are separately recorded       |
| Read-v2 session and UI             | 22 session tests, 15 actual SQLite/session cases and 17 Chromium staging/provider cases passed                                          | Automatic/manual refresh, exact installed-parent bridge, safe owner drain and original expiry; synthetic HTTP             |
| Exact-record edit admission        | 51 core tests, 39 HTTP tests, 13 PostgreSQL proof groups; core/business-app TypeScript passed                                           | Read-only server observation; the separate client composition below provides the draft/command integration                |
| Universal client auth/domain       | 26 files / 456 tests passed, including 30 project transport cases; app TypeScript 6.0.3 runtime/test projects passed                    | Focused cases overlap the full suite and are not additive; no new project UI authority                                    |
| Shared lead editing                | 32 actual SQLite/HTTP compositions, 73 command-policy cases, 40 common-store cases and eight rendered Chromium workflows passed         | Overlapping focused scopes; four existing-lead fields, synthetic HTTP and no hosted/native acceptance                     |
| Draft privacy and lifetime         | 83 focused Node storage cases, 27 Chromium storage cases and five actual React memory cases passed                                      | Same-origin draft access only; no cross-enrollment recovery or long-lived offline lease                                   |
| Local register pagination          | 57 storage regressions and 19 real Chromium storage cases passed; all 42 benchmark outputs match                                        | Dense offset-500 payload reads 4,200→550; absent searches still scan all candidates and draft overlay point reads remain  |
| Reachable history secret review    | 30,077 text blobs scanned; zero selected-pattern matches; sensitive-path candidates were example files                                  | Excludes 591 binary/oversized objects and external issue/artifact/provider state; not proof of all-secret absence         |

After the full73-browser pass, concurrent dashboard-fixture improvements from
`63b72b8e` were combined without changing production code. All8 affected browser
cases and focused lint passed again, preserving both sets of assertions. These
focused cases overlap the full suite.

The exported UI checks exercise desktop/mobile layout, persisted lead drafts after
navigation and reload, browser-process/profile reopen while offline, account and
company separation, shared decimal quotation calculations, cutlist draft
preservation, attachment persistence, offline custom-panel CSV downloads, explicit settings/regeneration replacement, seven-page label PDF generation and unconfigured auth/update gates. They do
not establish all-module behavioral parity.

The earlier project-gate transport correction retains its captured session epoch, foreground
lifetime and deadline through its public return. A retired request cannot return
a receipt after logout or a background/resume transition. This adds no project
editing authority by itself; the later exact-project admission and shared-store
integration described above supplies that separate workflow.

Six register regressions exercise failed local reads, retries, first-render
verified freshness and old-owner/old-attempt results. The 17-case register harness
is included in the 80-case integrated browser suite, so those counts overlap.

The native smoke harness preserves the incoming reconnect/presentation checks
and adds bounded public diagnostics, exact install/launch assertions, fresh-qemu
provenance and restoration of the original shell UID before installation. Its
combined 32 Python cases and 19 native build guards passed locally. At source
`8fec0120`, the actual fresh API 35 emulator proved root capability and restoration
of the original shell UID, but the offline UI wait failed with a Pixel Launcher
ANR visible. Encrypted-storage/device acceptance remains open.

Checkpoint `c2cc7d32` adds a fixed read-only Android default-network observer while
retaining the app assertions. Offline acceptance requires no active default and
no current Internet-capable network; online acceptance requires a validated
Internet-capable default. Only bounded sanitized transport/count evidence leaves
the observer. Its 57 Python cases and 19 native build guards passed locally, and
its published data and three-export/browser jobs subsequently passed. The exact
c2cc emulator run also passed: offline observations had no default network and
zero current internet-capable networks; the app recovered its draft and local
quotation/BOQ work after restart and retained presentation across reconnect.
Those are point-in-time observations, not proof of continuous network isolation,
physical-device behavior or native execution of the later project/create UI.

The c991 functional native-encryption harness adds wrong-workspace-key and
missing-key acceptance with opaque on-device restoration. Its 84 Python guards
passed. The c991 APK also compiled and passed independent artifact verification,
but its emulator run was obstructed by a Pixel Launcher ANR before the encryption
scenarios began; no native encryption result is accepted from that run. The 8959 Gradle
cache policy permits cache writes only on trusted `business-os-v3` pushes after
an observed Maven Central HTTP 429 failure. Dependency pins, TLS and artifact
acceptance remain unchanged.

The [Android emulator job for e781ee1](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51928174967/job/160555763599)
passed on the development APK. Its offline smoke artifact records absence of a
default network, process restart recovery, quotation and BOQ calculations and
recovery, and matching presentation across network changes. The encryption
artifact records both wrong-key and missing-key rejection, preservation of
committed data and successful reopening after restoration. This synthetic
emulator evidence does not verify live sync, later commits, physical devices
or a production release. The browser job on that revision failed separately.

## Parity and retained work

The integrated new-lead slice has passed 603 universal auth/domain tests,
1,050 directly relevant canonical/server regressions, all 341 data/platform Node
cases and 114 actual Chromium cases, with no skips. The auth/backend window
retained 2,850 unchanged source/config inputs; the data/browser window retained
349 unchanged source/config/test fingerprints. The browser scope includes the actual workspace navigation frame,
complete raw intake, saved-draft discovery, offline queue recovery and receipt
visibility under its exact access lifetime. A fresh PostgreSQL 17.7 database with
both gate and create migrations passed all 15 lead-create proof groups and all
13 retained project-gate groups. Database sources were unchanged and the
loopback server was stopped after verification. These local results do not
establish hosted enrollment, native execution of this feature, full-module
parity or persistent offline authorization.

All three JavaScript exports and the 13 exported-app Playwright cases also passed,
with 386 unchanged input hashes and 97 unchanged exported files during the browser
run. A final lint correction replaces unused metadata omission bindings with
comparison of the same five strict-schema scalar proof fields; wire and original
serialization are unchanged. The affected six rendered lead-create cases and
zero-warning lint over all 55 changed TS/TSX/MJS paths passed afterward. The
correction also passed 69 affected auth/workflow cases and both TypeScript 6.0.3
programs with 2,850 unchanged inputs. Its final web, Android and iOS exports also passed with all 386 original input
hashes unchanged. A separately recorded parser-probe interruption added only
three generated Python cache files; it changed no original input. The earlier
full-suite source windows are preserved without relabeling them.

The exact-project workspace integration has passed the app's TypeScript 6.0.3
runtime/test projects, 534 authentication/domain tests, 322 data/platform Node
tests, 99 actual Chromium cases, 13 exported-app Playwright cases and all three
JavaScript exports. The server's
separate 404 contract/regression tests and 13 disposable PostgreSQL proof groups
also passed. Counts are distinct suites only where stated: the 50 storage/draft
and 18 gate/lead rendered cases are included in the 99-case Chromium total.
Three retained browser fixture adapters initially lacked the new factory
exports; inert throwing stubs fixed setup without changing their assertions.
The failed initial run and the subsequent complete pass are both retained.

This slice supports one reviewed project and three gate fields. Complete project
history, arbitrary project edits, attachments and all-module parity remain open.
An offline draft remains durable, but live admission expires and must be obtained
again online after restart or expiry.

Run `node v3/scripts/parity-checklist.mjs` from the repository root to print
the current JSON review checklist. It joins the generated catalog below with
scoped test evidence and remaining work. Each feed, screen, handler, exported
server action, editor kind and simple editor has its own entry. A permission
name records a required grant and does not prove that enforcement was tested.
A browser result applies only to the linked run. A local test path identifies
the repeatable check for that behavior. The checklist does not discover
dynamic interactions or certify production readiness. Review those interactions
alongside the source and keep the release gates below in force.

[module-parity.json](module-parity.json) is the current generated inventory of the
canonical Business application. At this checkpoint it discovers 139 screens,
121 route handlers, 273 exported server actions, 73 module feeds, 67 editor
kinds and 13 simple editors. Every route and action keeps its unverified or
pending status until a corresponding workflow has been exercised. Navigation
entries, generic forms, registered feeds and passing fixtures do not constitute
completed parity. `route-parity.json` is the older PR #748 static baseline and
is retained as historical evidence.

[repository-inventory.json](repository-inventory.json) contains every branch
head at the audit snapshot, measured ancestry/patch evidence, PR dependencies
and preservation decisions. The complete report and raw records are saved in
the dedicated audit artifact. The classification contains 645 merged cleanup
candidates, two patch-equivalent candidates, 48 open-PR branches, 61 other
branches with unique work, seven required/recovery refs and two additional
open-PR base refs. These classifications do not establish fresh deletion eligibility. Remote changes
after the recorded snapshot require another comparison before cleanup.

The saved recovery bundle is
`Business_OS_Repository_Recovery_2026-12-25.bundle`, SHA-256
`65f2fefcb7bc9c148580fd1f41c1e689a826f37860e2ca91023ccf608c49ff16`.
It preserves 765 remote branch heads, four tag refs and the local branch ref at
capture. No remote branch, PR, release, tag or Actions artifact was removed by
the audit.

## Validation commands

Use the pinned Node version in `.node-version` and pnpm 10.34.5. Install at the
repository root with `pnpm install --frozen-lockfile`; do not resolve a separate
universal application dependency graph.

```sh
node v3/scripts/extract-module-catalog.mjs --check
node --experimental-strip-types --test apps/universal/src/data/*.test.mjs apps/universal/src/platform/*.test.mjs v3/scripts/*.test.mjs
pnpm --filter @business-os/universal typecheck
pnpm --filter @business-os/universal test:domain
pnpm --filter @business-os/universal exec expo install --check
pnpm --filter @business-os/universal build:web
pnpm --filter @business-os/universal build:android-bundle --output-dir dist/android
pnpm --filter @business-os/universal build:ios-bundle --output-dir dist/ios
pnpm exec playwright install --with-deps chromium
node --experimental-strip-types --test apps/universal/src/platform/*.browser.mjs
node node_modules/@playwright/test/cli.js test -c v3/tests/playwright.config.ts
```

Ordinary migration pushes run `.github/workflows/v3-development.yml`.
The fast lane uses the same shared source validation as full checkpoints,
including formatting, lint, frozen dependencies, strict types, domain/auth
tests, storage tests and canonical rules. A newer migration push can cancel
an older fast run, but not a full checkpoint.

The full `.github/workflows/v3-universal.yml` runs on relevant pull requests,
manual dispatch when available, or an explicit change to
`v3/release-checkpoint.json` on the migration branch. For a checkpoint, commit
a small marker containing a unique checkpoint label and its purpose; keep
the integrated source unchanged while collecting its results. A checkpoint
push also invokes the complete Foundation checks workflow. All three exports
and real browser tests remain mandatory. The full workflow compiles a
standalone Android release-variant preview, signed with the
generated development keystore, using JDK 21 and the SDK
versions from locked React Native metadata, plus an isolated ad-hoc iOS simulator app
on macOS 26/Xcode 26.6. The jobs verify package identities, built simulator
signatures and entitlements, then retain hashes and bounded evidence.
They do not publish an app or deploy a service. The repository's existing full
Foundation workflow remains required for canonical database, recovery and
whole-application checks.

Expo documents SDK 58's toolchain requirements in its
[versioned reference](https://docs.expo.dev/versions/v58.0.0/).
The chosen Apple toolchain is documented by the
[GitHub macOS 26 runner image](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md).

## Remaining release gates

- Integrate any newer remote migration commits while preserving their work,
  refresh source inventories and run the relevant gates on the integrated head.
- Complete the canonical module/action parity matrix, including permission,
  role, branch, organization and device cases. Retain the existing application
  until its replacement passes those cases.
- Preserve the passing isolated PostgreSQL baseline and repeat the affected
  migration, RLS and receipt/concurrency gates when their sources change.
  Verify the fixed project-gate adapter in hosted staging and extend any future
  command family against exact durable receipts and existing transactions before
  enabling delivery.
- Complete hosted and cross-domain acceptance for the implemented lead incremental feed resets and tombstones; implement attachment transfer,
  authorization revocation and offline entitlement expiry. A paginated directory
  cursor is never a deletion certificate or proof that synchronization completed.
- Complete and validate the selected shared workspace synchronization layer
  described in the PowerSync feasibility decision. Do not add a second engine.
  No replication permission, hosted service or billing change follows from
  this development implementation.
- Complete whole-application type/build/lint/format checks and run configured
  native compile jobs on the integrated commit. Test SQLCipher, wrong-key and
  key-loss behavior, secure storage, login/logout, reconnect and background work
  on real Android/iOS devices.
- Provision and verify a separately reviewed staging tenant, provider client
  registrations and same-origin web/API hosting. Run live staging auth/RLS and
  business workflow acceptance without using arbitrary production tenant data.
- Verify notification/call behavior, update channels, signing, artifact hashes,
  hosted acceptance and rollback. Only then assess production cutover and
  deletion of preserved, verified obsolete branches or build artifacts.
