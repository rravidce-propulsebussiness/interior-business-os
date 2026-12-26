# Remaining local-first production blockers

Reviewed on 24 December 2026 against PR #748 at remote parent `3eefc242` and the
retained Settings/material, ordering-authority/direct-cash, protected-original
reader, retained material-request, physical handover, execution plan, structure, formal inspection, stock and Snag
checkpoints, with the later work-order/measurement, Operations administration
and Unicode continuation being verified together. This is an
action inventory, not a release approval. Existing
website rules and canonical writers remain authoritative. Synthetic fixture and
isolated package tests do not prove a signed upgrade on a customer's phone.

## Live origin diagnostic — 24 December 2026

**25 December follow-up:** the later live Chromium run documented in
[the local-first implementation record](ANDROID-LOCAL-FIRST.md) did not reproduce
the original 403. A separate read-only V3 migration check on 25 December returned
HTTP 200 from the public homepage, `/api/health`, and `/api/ready`. The connected
Cloudflare zone remains active with its apex record proxied. No DNS or security
rules were changed. This clears the observed public-origin symptom at the time
of those checks; authenticated staging acceptance, provider integration and
physical-device release tests remain separate required gates.

The Chromium workflow on `4af0dc2` passed its local application job, but its
[live diagnostic](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51561703140)
received HTTP 403 from the public homepage, health endpoint and unauthenticated
calling-route validation. The required response assertions remain unchanged.
The next run records the server, content type, Cloudflare request/mitigation
headers and a bounded public error-page title; it never logs response bodies,
cookies or challenge scripts.

The connected Cloudflare zone is active and its apex/www records are proxied.
Read-only inspection found no zone IP access rules or custom/managed firewall
entrypoint rulesets, and Bot Fight Mode is off. Browser Integrity Check is on
and the zone security level is medium. These settings alone do not identify
which layer produced the observed 403. No DNS, routing or security setting was
changed. A fresh live check must establish the actual response and any needed
origin or edge correction before production acceptance.

Earlier execution-plan checkpoint `6893db5f` passed the complete
[push Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51433220431)
and the six other PR workflows, including native builds/tests/lint, unsigned
packaging, isolated emulator upgrades, 6,234 Foundation tests, 42 browser
scenarios and eight recovery scenarios. The duplicate PR Foundation run was
cancelled at the 30-minute boundary during recovery fixture compilation; its
verification budget is now 45 minutes with every existing gate preserved.
This evidence covers the published execution-plan source. The published structure
changes required two Android test repairs: sealed-family fixtures, followed by
the established Robolectric runners and a scoped-module expectation. Their latest
source `2d86c748` passed all seven PR workflows, including native tests, unsigned
packaging, isolated emulator upgrades and the full
[Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51503621209)
with 6,631 tests, 42 browser scenarios and eight recovery scenarios. Production
signing and signed-release verification were skipped. The formal inspection
continuation passed its local application, transaction and native interoperability
gates. Its storage-fixture repair `9681dd09` passed all seven workflows, including
[Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51510581624)
with 6,929 tests, 42 browser scenarios, eight recovery scenarios and the dependency
audit. The browser configuration skipped 93 scenarios. Stock correction
`3eefc242` passed six workflows, including full Android native tests, lint,
unsigned packaging and emulator checks. Its Foundation run reached 7,417 passing
tests and one failure in the older handover direct-task readiness race: a company
row wait timed out before the harness's expected conflict. Real lock diagnostics
proved that committing the competing task change rejects stale approval, while
rolling it back permits the exact original approval. The next Snag continuation
corrects only the harness's premature wait: it observes the blocker, releases it,
and verifies the precise outcome. SQL locking and the independent immediate
conflict checks remain unchanged. The corrected source must pass its own
cumulative gates; the failed parent run is not release approval.
Physical-device and existing production-signer gates remain open for every
development checkpoint.

## Newly implemented workflows awaiting cumulative release gates

Work-order create/issue/cancel/progress/measure and measurement verify/reject/certify
now have retained forms, exact physical-source proofs, immutable canonical
receipts and explicit cancellation/recovery. Five Operations administrators now
have owner-bound originals and independent recovery across menu changes. Both
real database suites pass, and the combined changed web suites pass 597 tests.
Merged native, type/build and packaged-runtime gates remain required. See
[work-order limits](ANDROID-LOCAL-FIRST-WORK-ORDERS.md) and
[administration limits](ANDROID-LOCAL-FIRST-ADMINISTRATION.md). The latter's
250-original/6 MiB owner journal still requires scalable capacity handling.

Field work/activity/check forms now retain raw values, exact source bindings,
immutable commands/receipts, original evidence and explicit recovery. Packaged
controls pass online and offline. Exact-source CI and device gates remain
required; these commands do not perform QC or certification.

Material approval/rejection, outside ordering, delivery estimates, receipt of
materials and order amounts now share retained raw command forms, atomic canonical
writers, exact original receipts and explicit source review/restart. Actual
packaged controls pass online and offline, including lost save/queue replies,
unfinished amounts/dates and old receipt review after the date window advances.
The frozen procurement checkpoint still requires cumulative CI and device gates.
Ordering delegation and direct supplier cash records now have retained typed
preparation, atomic exact receipts and explicit recovery. Their canonical
transaction/race suites and online/offline bundled scenarios pass locally;
exact-source cumulative CI and device validation remain required.

Company, branding, billing, invoice-template, workflow-default and draft-branding
settings now have retained raw preparation, original image recovery, versioned
canonical receipts and dedicated cancellation/history. The packaged Settings
scenario passes online and offline. Organization/team/permission administration
and publication remain separate workflows; cumulative CI and device gates still
apply to the completed settings editors.

Material issue request create/submit/approve/reject/cancel now retain independent
raw preparations, complete total-quantity approval, atomic receipts and explicit
recovery. Scoped read authority is independent of broader screen or chooser
access. Large contexts above 250 sources/choices or 100 items remain held.
The [request evidence and limits](ANDROID-LOCAL-FIRST-REQUESTS.md) distinguish
local tests, compiled-only Android cases and remaining cumulative/device gates.

Handover create/save/approve now retain the selected plan, original frozen
checklist and raw review/date text. Exact approval receipts bind both the handover
and plan effects. Typed and provable legacy records have separate protected
readers; unprovable global legacy provenance stays held. See the
[handover evidence and limits](ANDROID-LOCAL-FIRST-HANDOVERS.md).

Execution plan create/revise/refresh/approve/status now preserve complete physical
review, immutable approved snapshots, independent version effects and exact
original receipt recovery. Dedicated scoped sources, contract pickers, raw
preparation, selected review, cancellation and typed/legacy history are implemented.
The final combined local run passed 6,200 tests with 34 configured integration
skips. The separate canonical database run passed 36 behavior groups and 74
competing-session cases, and all three production builds plus the complete
packaged online/offline suite passed. Published execution-plan CI subsequently
passed as recorded above. Physical-device and production-signer gates remain.
See [plan evidence and limits](ANDROID-LOCAL-FIRST-PLANS.md).

Work-package, milestone and task creation/configuration, plus dependency
addition/removal, now have dedicated retained forms, independent preparations,
exact canonical receipts, selected-source review, cancellation and typed/provable
legacy original recovery. Existing progress and plan approval remain separate.
Contexts are limited to 500 combined creation/record sources, 500 choices per
collection and 1 MiB; original commands have a separate 128 KiB bound. Incomplete
evidence holds authoring. See [structure evidence and limits](ANDROID-LOCAL-FIRST-STRUCTURE.md).

Formal inspection create/save/approve and predecessor-based reinspection now have
independent raw preparations, complete selected-source evidence, frozen checklists,
verified canonical approval documents and exact receipts. Dedicated source review,
never-dispatched cancellation, typed/provable legacy history and readiness
interlocks are implemented. Transaction, native and cumulative release gates are
recorded in [inspection evidence and limits](ANDROID-LOCAL-FIRST-INSPECTIONS.md).

All ten stock movements now have dedicated retained preparations, exact source
proofs, canonical receipts, permanent cancellation history and typed/provable
legacy recovery. Four actions also support explicit nullable company scope.
Sparse balances, complete reversals, zero-difference counts and private effects
retain the existing canonical behavior. Paged balance reads remain independent
of authoring access. Cumulative native/transaction/release gates and the explicit
source/storage limits are recorded in [stock evidence and limits](ANDROID-LOCAL-FIRST-STOCK.md).

All seven snag actions now have dedicated shared preparation, exact physical
record and selected-reference review, immutable canonical receipts and explicit
cancellation/restart. Creation's private approved-handover dependency is verified
without exposing handover records. Snag, plan readiness and handover approval
have reciprocal pending-work interlocks. Typed and provable older originals
retain independent recovery paths. Current verification and capacity limits are
recorded in [snag evidence and limits](ANDROID-LOCAL-FIRST-SNAGS.md).

## Reachable workflow gaps

| Priority | Workflow                                           | Confirmed gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Required completion                                                                                                                                       |
| -------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4        | Organization, team and permission settings         | Six ordinary Settings editors now have retained canonical command paths. Idempotent canonical team/role receipt RPCs (`team_admin_commit`, `team_admin_receipt_read`), server actions, distinct `/api/mobile/editor` kinds (`team-admin`, `team-admin-receipt`), and Kotlin validator (`TeamAdminCommands.kt`) are implemented (one-time plaintext invitation codes excluded). Notification preferences now use retained preparation and explicit versioned saves. Bundled team UI wiring and publication actions remain open.                                                                                                                                                                                                                                                                           | Finish the remaining reachable administrators and preserve current company, role and explicit publication boundaries.                                     |
| 5        | Project agreement, team and legacy payment linking | Idempotent canonical receipt RPCs (`project_agreement_commit`, `project_agreement_receipt_read`, `project_role_commit`, `project_role_receipt_read`, `project_commercial_commit`, `project_commercial_receipt_read`), optional `submissionId` wiring in `agreement-actions.ts`/`construction-actions.ts`, `project-commercial-receipt-actions.ts`, distinct `/api/mobile/editor` kinds (`project-agreement`, `project-agreement-receipt`, `project-role`, `project-role-receipt`, `project-commercial`, `project-commercial-receipt`), and Kotlin validators (`ProjectAgreementCommands.kt`, `ProjectRoleCommands.kt`, `ProjectCommercialCommands.kt`) are implemented. Exception PDF recovery already exists in `project-v2-forms.tsx`; bundled UI wiring and remaining unavailable adapters stay open. | Preserve preparation and attachments, expose current authority and exact outcomes, and keep financial/approval decisions on the canonical server writers. |
| 6        | Curing and generic material-request preparation    | Idempotent canonical receipt RPCs (`project_curing_commit`, `project_curing_receipt_read`, `project_work_item_material_commit`, `project_work_item_material_receipt_read`), distinct `/api/mobile/editor` receipt kinds, `CuringPlanForm` 120-day bound fix, per-attempt `submissionId` idempotency, bundled Android form draft retention with verified photos and stable queue IDs (`5e20f77`/`d900b56`), `DocumentSync` exact receipt binding (`1d17c11`), Kotlin guards (`ProjectCuringCommands.kt`, `ProjectMaterialRequestCommands.kt`), and independent photo-only recovery (`attachCuringRoundPhoto` + `RoundForm` retry) are implemented. Cumulative CI and physical-device gates remain open.                                                                                                   | Verify all curing/material flows through cumulative CI and physical-device gates.                                                                         |

The generic adapter's refusal is not evidence of successful mutation. The audit
found no unsupported action falsely returning canonical success. An accurate
failure message nevertheless leaves its workflow incomplete. Unmounted bulk
checklist code is not counted as a reachable editor.

## Record synchronization

The current native store has encrypted per-record bodies and indexed metadata.
It can reuse unchanged bodies and preserve incoming inventories beyond the
12,000-row prior-reuse window. It does not yet provide the complete normalized
domain database and mutation journal required by the migration objective.

The project feed now implements commit-ordered revisions, direct/tenant/global
invalidation, deletes, full resets and complete reads. Native transactions apply
its checkpoint with records and current authority. Unchanged responses recheck
access and time boundaries. A companion 6-domain incremental feed
(`lead`, `quotation`, `customer`, `project`, `invoice`, `payment`) now exposes
`GET /api/mobile/changes`, persists AES-GCM owner-scoped cursors and delta sets
via `DomainFeedSync.kt` (no `WorkspaceDb` version bump), and feeds pending
module tokens and priority record IDs into `ModuleRuntime.refresh` with
compare-and-acknowledge concurrency protection. Exact-source CI, Android
storage execution and device validation remain required. Other module feeds and
the complete normalized domain database and mutation journal are still
production blockers.

The current-generation reader now exposes indexed earlier Settings, material
transition, procurement, typed request, handover, execution plan, structure, formal inspection, stock and Snag originals under independent current read authority,
with exact receipt lookup and paged history. It does not reconstruct unindexed
legacy provenance or cover every other retained family. More than 64 earlier
menu generations or incomplete evidence holds the cross-generation write
interlock. Complete the remaining families and durable indexed evidence before
claiming unbounded recovery across permission/menu changes.

## Release gates

- Complete the reachable action inventory and module coverage matrix, including
  retained preparation, authoritative acknowledgments and recovery.
- Run all required CI workflows against the same final source commit. Preserve
  configured skips as unexecuted coverage and investigate every failure.
- Verify the final database migration chain and generated types, current
  permissions, independent concurrency tests, packaged screens, Android storage
  tests, native build/lint and isolated upgrades on that same commit.
- Execute the physical-device matrix: force-stop/relaunch, offline work,
  interrupted media, low storage, process death, owner changes, long histories,
  performance and a retained-data upgrade from the supported released app.
- Verify the production application ID, version/code, configured provider and
  backend inputs, existing release signer and certificate continuity. Never
  replace a missing production key with a newly invented signer.
- Produce and verify the final signed APK/bundle and release metadata only after
  the source, device and production gates pass. Debug and unsigned artifacts do
  not satisfy this gate.

Details and checkpoint-specific evidence are in
[ANDROID-LOCAL-FIRST.md](ANDROID-LOCAL-FIRST.md) and
[ANDROID-LOCAL-FIRST-COVERAGE.md](ANDROID-LOCAL-FIRST-COVERAGE.md).
