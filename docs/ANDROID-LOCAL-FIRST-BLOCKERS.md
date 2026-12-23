# Remaining local-first production blockers

Reviewed on 23 December 2026 against PR #748 and the retained Daily report
continuation. This is an action inventory, not a release approval. Existing
website rules and canonical writers remain authoritative. Synthetic fixture and
isolated package tests do not prove a signed upgrade on a customer's phone.

## Reachable workflow gaps

| Priority | Workflow                                           | Confirmed gap                                                                                                                                                                                                                                                                                  | Required completion                                                                                                                                                                                                                                                                                                    |
| -------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | Timeline field checks and work completion          | `WorkItemCard`, `StageChecklistItem` and `DailyCommand` still use generic `phoneSite` preparation for completion/pass/reopen. Those nonautomatic rows remain drafts and the ordinary submit path requires the hosted application. Raw editing before submission is not independently retained. | Preserve each original work/activity/check identity, raw notes, measurements and evidence; apply current source/action guards; queue exact immutable commands through the canonical work/checklist writers; recover original receipts and proven unsent cancellation. The `stage_field` implementation is in progress. |
| 2        | Procurement transitions                            | Material updates, delivery, order amount and direct supplier cash controls still use generic nonautomatic drafts. Order-permission changes call a server action without a bundled adapter. Marketplace quote requests do not cover these transitions.                                          | Retain original references, dates, amounts and reasons; provide explicit canonical command/receipt paths for approval, outside ordering, arrival and settlement while preserving financial authority.                                                                                                                  |
| 3        | Execution plans and handover                       | Work-package/task creation, requests, inspections, stock/dependency changes and closure/handover forms remain outside the implemented retained milestone-progress, task-progress and site-note adapters.                                                                                       | Complete preparation, exact source binding, validation, approval boundaries, evidence and recovery for each reachable action.                                                                                                                                                                                          |
| 4        | Settings                                           | Company, branding, invoice, payment and workflow/template editors still depend on hosted routes or actions. Bundled preferences are primarily read-only.                                                                                                                                       | Add retained versioned preparation and verified canonical acknowledgments for settings that the user can actually edit. Preserve current company/role boundaries and explicit publication steps.                                                                                                                       |
| 5        | Project agreement, team and legacy payment linking | Signed/exception/advance/role/waiver generic preparation does not provide a complete bundled command path. Payment linking, client assignment and ordering permissions include direct unavailable adapters.                                                                                    | Preserve preparation and attachments, expose current authority and exact outcomes, and keep financial/approval decisions on the canonical server writers.                                                                                                                                                              |
| 6        | Curing and generic material-request preparation    | Existing automatic curing, planning and material adapters do dispatch. However, raw preparation before Submit is React-only and uncertain legacy requests lack the new exact original-receipt/cancellation lifecycle.                                                                          | Retain raw values before queueing, preserve independent photo/import work, prevent duplicate request identity after lost replies and provide explicit recovery for old uncertain entries.                                                                                                                              |

The generic adapter's refusal is not evidence of successful mutation. The audit
found no unsupported action falsely returning canonical success. An accurate
failure message nevertheless leaves its workflow incomplete. Unmounted bulk
checklist code is not counted as a reachable editor.

## Record synchronization

The current native store has encrypted per-record bodies and indexed metadata.
It can reuse unchanged bodies and preserve incoming inventories beyond the
12,000-row prior-reuse window. It does not yet provide the complete normalized
domain database and mutation journal required by the migration objective.

The persistent database change feed is in progress. It must bind actor,
organization, module, project generation and committed revisions; cover direct,
tenant and global dependencies; preserve deletions and resync semantics; and
commit its checkpoint atomically with the applied records and authorization.
An unchanged result must recheck current access. Time-derived data, including
curing deadlines, local midnight, Daily report date windows and expiring access,
must invalidate an otherwise unchanged projection. Incomplete reads and failed
applications must never advance the checkpoint or authorize deletion.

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
