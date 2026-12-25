# Retained execution plans and revisions

This continuation of PR #748 builds on physical handover commit `66df6cf`.
The existing canonical planning writers remain authoritative. Create, revise,
refresh estimate basis, approve revision and update execution status now use
retained raw preparation, immutable original commands and exact outcome recovery.

## Business behavior and exact effects

A creation belongs to one accepted contract. It reviews the current approved
estimate and its match to the contract scope. The existing one-plan-per-contract
rule remains in force: finding an existing plan is not proof that a new retained
submission created it. Similarly, an existing draft revision cannot become an
acknowledgment for another logical revision creation.

The plan and each revision have independent versions. The canonical effects are:

| Action                 | Plan effect                            | Revision effect                                                                                                                     |
| ---------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Create                 | New plan, version 1                    | New draft revision, version 1                                                                                                       |
| Revise                 | Existing plan version advances once    | New draft revision, version 1                                                                                                       |
| Refresh estimate basis | Plan version and status stay unchanged | Selected draft revision advances once                                                                                               |
| Approve                | Plan version and status stay unchanged | Selected draft advances once and becomes approved; the prior approved revision becomes superseded without inventing another version |
| Change status          | Existing plan version advances once    | No revision mutation is claimed                                                                                                     |

The exact receipt records these effects, including the original estimate identity,
scope fingerprint and superseded revision where applicable. Receipt comparison
keeps the plan and revision version axes separate. An acknowledged revision
change cannot permanently block an unrelated valid plan-status command by being
mistaken for a newer plan version.

Current physical review includes the complete bounded canonical plan, work
packages, milestones, tasks and dependencies. Approved and superseded snapshots
remain separate historical evidence. Approval does not replace an earlier
snapshot or create commercial acceptance, a payment, an agreement signature or a
customer handover. The review displays business descriptions, progress, dates,
notes and named dependencies; complete original evidence remains in collapsed
inspection details.

Status changes preserve the established agreement, readiness and approved
handover requirements. Required reasons, hold/cancel reason rules and exact
calendar validation remain canonical. Blank creation dates stay unset. Raw
manager selections, dates, notes and reasons remain unchanged while unfinished;
only the submission boundary validates and builds the canonical input.

## Current authority and explicit review

The `operation-plan-workspaces:<projectId>` module supplies independent current
project read authority. Its complete context proves every revision's parent
plan, consistent current review and estimate metadata, draft/approved revision
identities, and the next revision number. Both the full native projection and
its small indexed grant enforce those relationships.

The minimal `operation-plan-projects` directory supplies identities and labels
for navigation only. Unscoped creation opens that chooser. Project-only creation
opens its accepted-contract picker. Exact selected commands bind the contract,
plan or revision required by that action. Duplicate or conflicting parameters,
extra query fields and fragments cannot silently select another source. Plan
and revision detail routes remain distinct.

The two native channels pin owner, bridge and workspace generation, and clone the
request before waiting for serialized storage. Each contract has independent
creation preparation. Existing commands keep their exact plan/revision identity.
The form distinguishes its original source from the current source. An explicit
review replaces only the selected source; neighboring unfinished preparations
retain their earlier review, snapshot and raw inputs. A changed source requires
review before another submission is authorized.

A mixed selected-source projection is checked against the complete workspace
schema and aggregate byte limit before replacing the mounted form. If it cannot
be represented completely, the prior forms remain mounted and the review stays
held. Current native module data remains a complete authoritative projection;
renderer preservation of older neighboring sources does not renew their grants.

## Original delivery, history and recovery

Context, commit and receipt-read RPCs retain the canonical mutation and immutable
receipt in one transaction. The actor, company, project, action, target versions,
source generation and current permissions are rechecked under the established
organization-first locking order. Original receipt lookup precedes today's
submission validation and never calls the writer.

A submitted original retains its raw values, complete original physical source,
manager inventory when applicable and submission UUID. Pending or uncertain
originals interlock overlapping actions across menu generations. A confirmed
receipt updates the exact original and queue atomically; lost, late, missing or
mismatched replies do not manufacture success or authorize replay. Acknowledgment
evidence remains after queue removal.

Never-dispatched cancellation requires native proof and current authority. Its
identity survives a lost cancellation reply, and its archive preserves the same
original source, raw values and earlier acknowledgment evidence. Raw preparation,
submitted originals and archived history remain separate.

Typed protected originals use the `operation_plan` family. Older generic menu
records use distinct creation/record evidence. Their absent project fields,
original payloads and stored acknowledgments are retained exactly. Plans were
not part of the earlier `OperationCreation` action set; that provenance must not
be invented. Recognized global plan edits remain held, and read-only inspection
requires an independently authorized current source that proves their project.

Generic save, cleanup, removal, upload and dispatch cannot overwrite or replay
these originals. A recognizable `action` or `operation` alias triggers protection
even when another alias conflicts. Global legacy fingerprints are checked again
inside the storage transaction after a source or network wait. Unknown
relationships stay held rather than being guessed.

## Verification

- The final combined application run passed **6,200 tests across 436 executed
  files**, with 34 configured integration skips across 32 files in the local
  environment. The complete canonical database run below executes the new
  database behavior independently; a skipped local wrapper is not counted as
  an executed database case.
- The canonical database run passed **36 behavior groups and 74 real competing
  session cases**, including 67 observed lock waits and seven safely rejected
  inverse-lock cases. It exercised all five actions, exact recovery, permission
  changes, physical readiness, independent creation, rollback, version effects,
  bounded context and original proof after record removal. The applied catalog
  generated the committed RPC types, and actual SQL contexts and all five
  receipt forms passed the shared TypeScript schemas.
- All three production application builds and the complete packaged browser
  suite passed, with the packaged scenarios executed online and offline. Full
  repository lint and formatting passed. The final backend files match the
  production application code and generated catalog used for those builds.
  The final source/artifact credential scan passed across **8,177 text files**.
- The frozen native integration passed **511 pure cases**: 60 new plan cases
  and 451 previous retained-workflow regressions. The actual Kotlin compiler
  processed 56 production and 50 test/fixture sources.
- **Four new Android SQLite cases compiled only** in the local harness. They
  cover indexed source reopening, atomic cancellation/receipt failures,
  generation refusal and global legacy fingerprint races. Full Activity/SDK
  compilation and executed Android storage remain exact-source CI gates.
- **148 focused UI, model, session, authority, cancellation, protected-reader,
  render and hosted-route cases** passed across 11 files, including relevant
  preceding regressions. The 34 frozen UI files passed format and lint, whole
  Business app TypeScript passed with a genuinely generated RPC catalog, and
  the production Android runtime bundle built successfully.
- The dedicated actual bundled plan scenario passed **online and offline**.
  It exercised all five actions, independent creations, reloads, invalid raw
  dates, edit reversal, storage failures, lost submit/receipt/cancellation
  replies, selected review, preserved neighbors, both detail routes, approved
  history, saved pagination, protected legacy evidence, read revocation,
  generation changes and oversized mixed-context refusal. It used a native
  bridge fixture and observed no HTTP or generic mutation calls.
- Root API/bridge/module/source/directory checks passed, followed by **109
  request/handover/plan bridge regressions**, including conflicting alias
  protection. Focused counts overlap and are not additive cumulative totals.

Exact-source hosted CI remains a separate gate for this checkpoint. The preceding
handover commit's successful CI does not cover the plan changes. Pure native
compilation and synthetic browser transport do not establish a physical
production-signer upgrade.

## Limits and remaining work

Current contexts are capped at **1 MiB in aggregate**, with at most 250 creation
sources, 500 existing sources and 250 manager choices. Each canonical physical
snapshot is bounded at 500 rows per collection and 2 MiB; the larger snapshot
bound preserves structural history compatibility rather than increasing the
current context budget. The canonical input budget is 20,000 UTF-8 bytes.
Oversized or incomplete inventories remain readable only where current
independent authority can be proven and do not authorize new writes.

Recovery still depends on known owner lineage and source indexes. The existing
64-generation interlock bound and unprovable legacy identities remain explicit
limits. Structure creation/configuration, dependencies, independent inspections,
stock, other reachable actions, normalized domain storage and remaining module
feeds continue separately. Physical-device interruption, low-storage,
performance, long-history and retained-data upgrades using the existing Original
and Stable production signers remain release gates.
