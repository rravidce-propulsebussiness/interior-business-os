# Retained work packages, milestones, tasks and dependencies

This continuation of PR #748 builds on execution-plan commit `6893db5f`.
The website and bundled Android runtime share the structure forms. The existing
canonical physical writers remain authoritative; a local save preserves preparation
and an explicit queue operation preserves an immutable original command. Only its
matching server receipt confirms a change.

## Supported actions and preserved business rules

| Action                    | Preparation and canonical outcome                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `save_work_packages`      | Create or configure a work package with its area, estimate scope, commercial source, scope state, weight and notes.                                                              |
| `save_project_milestones` | Create or configure milestone name, description, sequence, owner, planned dates and notes. Progress remains a separate existing workflow.                                        |
| `save_project_tasks`      | Create or configure task title, description, area, work package, milestone, assignee, priority, weight, planned dates and notes. Progress and blocking evidence remain separate. |
| `dependency_add`          | Add the selected predecessor only after checking the current task graph, plan, references and cycle rules.                                                                       |
| `dependency_remove`       | Apply the exact selected predecessor removal and retain its resulting absent-edge proof.                                                                                         |

Every new work package, milestone or task has an independent local preparation ID.
Starting another preparation does not reuse a pending creation's identity.
Configuration commands bind the exact existing record and its version. Their
receipts retain the resulting complete record and dependency effect, while keeping
the plan and draft-revision version effects separate. Canonical dependency
no-ops still advance the task version; the receipt preserves the actual existing
or absent edge and never substitutes proof from a different submission. These commands do not claim
to approve a plan, change task progress, issue an invoice or complete a handover.

The forms preserve the canonical blank-field behavior. A blank optional field on
an existing record keeps its saved value; a blank optional creation field uses the
creation default. Existing dates and references cannot be cleared through these
writers. Raw unfinished numbers, dates, descriptions and reference selections are
stored before submission validation. Reference labels are displayed only with
current permission to read the relevant directory. A narrowly authorized existing
reference can remain unchanged without disclosing its wider directory.

Existing canonical physical text remains readable within the complete-source
budgets, including longer descriptions and titles with preserved surrounding
spaces. Reading historical text does not expand the new-command input budget.

## Current authority and shared navigation

The dedicated source modules are
`operation-structure-workspaces:<entity>:<projectId>`, where the entity is
`work_packages`, `project_milestones` or `project_tasks`. Their independently
checked current project/entity grants are separate from execution-plan read and
reference-directory grants. The minimal
`operation-structure-projects:<entity>` directory supplies navigation only.

Unscoped creation opens the project chooser, project selection opens the plan
chooser, and starting a preparation supplies a fresh local ID. Existing detail
routes load the canonical record's project and plan. Both hosted routes and the
bundled runtime reject conflicting, duplicated, malformed or extra selectors.
An empty selector is not treated as an unscoped creation.

The shared bridge pins the owner, native bridge and workspace generation, and
clones each request before serialized storage. An explicit source review replaces
only the selected source. Neighboring preparations retain their earlier source
and raw values. A changed authority inventory, missing source or oversized mixed
projection cannot silently renew those neighboring grants.

Losing execution or reference visibility removes broad authoring data. Current
independent entity read authority can still authorize inspection of an already
retained original. Revoking entity/project read authority closes that inspection.

## Atomic mutations, original receipts and recovery

Three authenticated RPCs expose the complete current context, commit the reviewed
command and read its exact original receipt. Source epochs distinguish the plan,
reference categories and existing records so unrelated new-record preparations
can remain independent. Relevant changes, including permission changes and
change-away-and-back transitions, invalidate an earlier source.

The commit transaction rechecks actor, company, project, plan, draft revision,
record versions and reference eligibility under the established lock order. The
canonical writer and immutable receipt commit together. A failed postcondition,
lost authority or receipt write rolls back the physical change. Private source
and receipt tables deny direct authenticated access. The project change journal
includes the new source/reference invalidations and guarded resets.

Receipt lookup is read-only and precedes current submission validation. It cannot
fall through to a writer, infer success from a similar row, or replay an uncertain
original. Native reconciliation checks the complete original, source, queue and
effect before updating the exact original and queue together. The existing plan,
structure and progress interlocks prevent overlapping uncertain work from being
silently superseded, including across known workspace generations.

Never-dispatched cancellation requires native proof. Its request identity survives
a lost reply, and the archive retains the original source and raw input. Attempted
commands require exact receipt recovery. Saved preparations, immutable submissions,
acknowledgments and cancelled/archived history remain separate.

Typed protected history uses the `operation_structure` family. Earlier generic
creation and record commands have separate legacy readers when their original
project relationship can be proved. Generic editing, cleanup, dispatch and upload
cannot replace or replay recognized structure commands. Both `action` and
`operation` aliases trigger protection, including conflicting aliases. Unproven
global legacy identities stay held.

## Verification boundaries

The combined local Vitest run passed 6,590 tests with 35 configured integration
skips across 488 total files. After correcting the shared project-search limit,
the focused hosted structure/plan route run passed 34 tests. The focused run
overlaps the combined run and is not added to its count. The database wrapper's
normal local skip is separate from the executed PostgreSQL evidence below.

| Validation                          | Executed evidence                                                                                                                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Canonical database                  | Complete migration/assertion chain passed with this production migration; generated RPC types match the applied catalog.                                                                                                                     |
| Structure transactions              | 23 behavior/catalog groups and 29 competing PostgreSQL cases passed, including 23 observed lock waits and no deadlocks.                                                                                                                      |
| Actual SQL/TypeScript compatibility | All 42 contexts and 25 exact receipts passed the application parser and matcher.                                                                                                                                                             |
| Actual SQL/Kotlin compatibility     | 42 contexts, 817 indexed source/action grants, 25 receipts and nine captured commands passed, including two actors, complete read-only recovery, incomplete capacity contexts, padded Unicode titles and historical text above 20,000 units. |
| Native retained lifecycle           | 81 structure cases and 512 earlier retained cases passed; affected plan and five receipt-wake scheduler checks were repeated after their final changes. Overlapping reruns are not added to these totals.                                    |
| Android SQLite cases                | All four new Robolectric storage cases executed and passed in the `ce93f473` APK run. That run failed unrelated structure test-runner/expectation cases, repaired in `2d86c748`. These are not physical-device instrumentation.              |
| Application gates                   | Repository format, lint and workspace TypeScript checks and all three production application builds passed.                                                                                                                                  |
| Credential checks                   | 128 browser JavaScript files and 220 shared/provider source files passed the client checks; the complete scan of 8,232 source/artifact text files found no configured secret values or selected credential patterns.                         |

The native compatibility run found and corrected a complete-read-only-context
assumption: explanatory reason text must not reject current entity-authorized
original recovery when execution visibility has been removed. Such a context
still contains no authoring sources or choices and cannot submit. The final
receipt-wake integration also uses its own structure family key so pending plan
and structure lookups cannot replace one another.

The packaged structure scenario uses the actual generated browser bundle with
synthetic native transport. It covers unfinished input/reload, independent
creations, exact receipts, lost replies, cancellation, selected review, protected
history, permission changes and single-document navigation in online and offline
modes. Native persistence and real canonical transactions are verified separately;
the browser fixture is not an Android storage or physical-device test.
The complete packaged studio and workspace regression suites also passed online
and offline, covering the retained families, project/lead screens, quotation
studio, cutlist, task/milestone work and WhatsApp fixture flows.

Published structure source `ef14e197` passed its complete
[Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51500615306):
6,631 tests across 488 files, 42 browser scenarios with 93 configured skips,
eight recovery scenarios and the production dependency audit. Its Android APK job
exposed outdated sealed-family test fixtures. Repair `ce93f473` passed compilation
and the four new storage cases, then exposed missing Robolectric runners in ten
new test classes and a stale scoped-module expectation. Commit `2d86c748` fixes
those test boundaries without changing production behavior or removing assertions.
Its complete
[Android APK run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51503621112)
passed native compilation/unit/lint, debug verification, unsigned release
APK/bundle checks and offline signing-input preparation. Production signing and
signed-release verification were skipped. The
[Hybrid run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51503621160)
passed both packaged application and isolated emulator storage/upgrade jobs.
The repaired source also passed its complete
[Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51503621209):
6,631 tests across 488 files, 42 browser scenarios with 93 configured skips,
eight recovery scenarios, the production dependency audit and the ERP permissions
job. All seven PR workflows passed on `2d86c748`. Physical-device and
production-signer gates remain. Prior checkpoint evidence is recorded below.

The preceding published source `6893db5f` passed its complete
[push Foundation run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51433220431):
6,234 tests across 468 files, 42 browser scenarios and eight recovery scenarios.
Its duplicate PR Foundation run was cancelled at the 30-minute job boundary while
building the recovery fixture; no assertion failed before cancellation. The
verification job now has a 45-minute bounded budget and retains every command and
the same required-check identity.

The preceding
[Android APK run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51433232940)
executed `testDebugUnitTest`, including the retained storage classes under
Robolectric, and passed full SDK compilation, lint and unsigned packaging. The
[Hybrid run](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51433232936)
separately executed the two `DeviceStorageTest` emulator methods through its
configured upgrade and offline-restart sequence. Production signing and signed
release verification were skipped. These prior results do not validate this
new structure source or establish a physical customer upgrade.

## Limits and remaining release work

Current structure contexts are capped at 1 MiB, with at most 500 combined
creation/record sources and 500 choices per collection. Retained original commands
have a separate 128 KiB bound. Newly submitted text fields remain limited to
10,000 UTF-16 units. Incomplete or oversized evidence holds authoring rather than inferring a
complete directory or authorizing a partial mutation.

Recovery still depends on known owner lineage and stored source indexes. The
64-generation evidence bound and unprovable legacy provenance remain explicit
limitations. Formal inspections are implemented in their own later continuation;
stock movements, remaining closure and
administration actions, normalized domain storage and other module feeds are
separate unfinished work. Physical-device interruption, storage pressure,
performance, long-history and retained-data upgrades using the existing Original
and Stable production signers remain required. No production release is implied.
