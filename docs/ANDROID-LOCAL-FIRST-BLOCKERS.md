# Remaining local-first production blockers

Reviewed on 23 December 2026 against PR #748 and the retained Daily report
continuation. This is an action inventory, not a release approval. Existing
website rules and canonical writers remain authoritative. Synthetic fixture and
isolated package tests do not prove a signed upgrade on a customer's phone.

## Newly implemented workflows awaiting cumulative release gates

Field work/activity/check forms now retain raw values, exact source bindings,
immutable commands/receipts, original evidence and explicit recovery. Packaged
controls pass online and offline. Exact-source CI and device gates remain
required; these commands do not perform QC or certification.

## Reachable workflow gaps

| Priority | Workflow                                           | Confirmed gap                                                                                                                                                                                                                                         | Required completion                                                                                                                                                                                   |
| -------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2        | Procurement transitions                            | Order amount and ordering permissions support explicit connected review. Material decisions, delivery and direct supplier cash still need dedicated submission paths. Exact receipt recovery and physical validation remain open.                     | Retain original references, dates, amounts and reasons; provide explicit canonical command/receipt paths for approval, outside ordering, arrival and settlement while preserving financial authority. |
| 3        | Execution plans and handover                       | Work-package/task creation, requests, inspections, stock/dependency changes and closure/handover forms remain outside the implemented retained milestone-progress, task-progress and site-note adapters.                                              | Complete preparation, exact source binding, validation, approval boundaries, evidence and recovery for each reachable action.                                                                         |
| 4        | Settings                                           | Company, branding, invoice, payment and workflow/template editors still depend on hosted routes or actions. Bundled preferences are primarily read-only.                                                                                              | Add retained versioned preparation and verified canonical acknowledgments for settings that the user can actually edit. Preserve current company/role boundaries and explicit publication steps.      |
| 5        | Project agreement, team and legacy payment linking | Signed/exception/advance/role/waiver generic preparation does not provide a complete bundled command path. Payment linking, client assignment and ordering permissions include direct unavailable adapters.                                           | Preserve preparation and attachments, expose current authority and exact outcomes, and keep financial/approval decisions on the canonical server writers.                                             |
| 6        | Curing and generic material-request preparation    | Existing automatic curing, planning and material adapters do dispatch. However, raw preparation before Submit is React-only and uncertain legacy requests lack the new exact original-receipt/cancellation lifecycle.                                 | Retain raw values before queueing, preserve independent photo/import work, prevent duplicate request identity after lost replies and provide explicit recovery for old uncertain entries.             |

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
access and time boundaries. Exact-source CI, Android storage execution and device
validation remain required. Other module feeds and the complete normalized domain
database and mutation journal are still production blockers.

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
