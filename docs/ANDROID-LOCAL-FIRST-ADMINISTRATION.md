# Retained operations administration

The shared administration form covers these existing operations actions on the website and in the bundled Android renderer:

| Action                           | Record                   | Independent read authority                                 | Canonical write authority     |
| -------------------------------- | ------------------------ | ---------------------------------------------------------- | ----------------------------- |
| `save_project_execution_members` | Project execution member | `execution.view` and project access                        | `execution.manage`            |
| `save_inventory_locations`       | Inventory location       | `inventory.view` and the existing location visibility rule | `inventory.manage`            |
| `save_vendor_execution_profiles` | Vendor execution profile | `subcontractor.view`                                       | `subcontractor.manage`        |
| `save_inspection_templates`      | Inspection template      | `inspection.view`                                          | `inspection.manage_templates` |
| `save_handover_templates`        | Handover template        | `handover.view`                                            | `handover.create`             |

All writes call the existing `operations_save` transaction. The retained path adds an exact original receipt around that writer; it does not replace its project, member, vendor, location identity, checklist, optimistic version, or entitlement rules. Project and vendor choices require their own current read permission. An actor's profile must remain active.

## Routes and source identity

The public form route remains `/dashboard/operations/command/<action>`, with strict optional `id`, `project`, and `draft` UUID parameters. An existing project-member edit must identify its original project. The four company-wide forms do not accept a project query parameter. New member preparations can either identify one project or select from the complete permitted project set.

The phone stores a scoped module named `operation-admin:<action>:<record-or-new>:<project-or-company>`. Its source binds the actor, company, action, project, exact record version, complete permitted references, write permission, an action-specific authority generation, and the global authority marker. Independent families have separate generations; project or membership changes invalidate the dependent member/location sources. Canonical commit takes the company lock, locks current source and selected-reference rows without waiting on reversed locks, then recomputes this source before delivery.

A stale or incomplete source holds delivery. An exact saved receipt can still be read after write permission is lost when current independent read authority remains valid. Receipt reads never invoke the canonical writer.

## Durable preparation and delivery

`OperationAdminDrafts` stores an owner-scoped journal in the existing encrypted SQLite editor storage. Its key is independent of menu generation. Access still requires the current owner, session, menu, valid lease and scoped source or recovery authority. No preparation is moved into another menu queue or silently rebased.

Raw fields retain unfinished references, blank checklist entries, whitespace, lone UTF-16 surrogates, and NUL. JSON-safe UTF-8 encoding preserves these exact strings across SQLite close/reopen. Canonical validation separately requires valid Unicode scalars, permitted references, complete checklist entries and the existing writer limits. Blank optional text remains explicit, so it can clear stored notes and other optional text. An empty inventory site-project selection becomes canonical JSON null, preserving the existing writer's ability to clear an unused location's site link. A used location's identity controls stay disabled and the server's immutability rule remains authoritative.

The journal states are `draft`, `pending`, `sending`, `review`, `done`, and `cancelled`:

- Saving raw preparation does not imply submission or server confirmation.
- Submission freezes the exact source, raw values, and a fresh submission identity.
- Dispatch durably stores its attempt claim before network I/O and rechecks authority at the network boundary.
- A response is accepted only when owner, company, submission, action, project, target, original raw values, physical record identity, version increment, and canonical saved field projection match. The database also checks unchanged record fields and creation metadata.
- An unknown or mismatched response stays held. Recovery performs read-only receipt lookup and never automatically resends the original.
- Unattempted preparation can be cancelled. Cancellation retains its original; a replacement is an explicit new preparation with a new identity.
- Explicit source review preserves the previous raw fields and source in review history.
- Acknowledgment and its refresh hints are one local SQLite transaction. A failed local write cannot partially acknowledge the submission.

The sync scheduler reserves separate batches for pending dispatches and rotating receipt lookups. More than four uncertain histories cannot starve newly queued work.

## Recovery and history

`/dashboard/operations/administration-saved` uses `operation_admin_access_context`, an independent read authority that does not require the complete editable choice set. This keeps saved originals available when, for example, an organization grows past the reference-choice capacity. The recovery view shows original raw fields, reviewed-source history, status and exact receipt where current family/project authority permits. It redacts old choice labels in returned copies without rewriting the stored original. It can cancel an unsent original or check an attempted original's receipt; it cannot edit or dispatch.

The form links to this recovery route and to its retained history. History pages contain at most 25 summaries; full originals are read individually. Generic operation/record dispatch, old edit jobs, generic merge/removal, and cross-menu recovery are barred from rewriting or resending legacy commands for these five actions. Earlier legacy originals remain protected.

## Explicit capacities

Capacity failures preserve existing data and do not truncate a source or evict history:

| Boundary                      | Capacity                                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| Raw preparation               | 128 KiB JSON-safe UTF-8; individual strings up to 60,000 UTF-16 units; checklist up to 100 rows |
| Canonical writer input        | 60,000 bytes of PostgreSQL `jsonb::text`, including separator overhead                          |
| Complete scoped source        | 1 MiB; up to 250 choices in each reference family                                               |
| Independent recovery projects | 5,000 project identities                                                                        |
| One exact receipt             | 256 KiB                                                                                         |
| Owner journal                 | 250 originals and 6 MiB, whichever is reached first                                             |
| Review history                | 25 reviewed originals per preparation                                                           |
| Legacy menu scan              | 64 menus; excess holds delivery pending review                                                  |

These are complete fail-closed bounds, not background cleanup policies. The journal does not currently provide an archive/export operation to reclaim its capacity. A capacity hold is visible and retained data remains in place.

## Verification

`packages/database/scripts/test-operation-admin.mjs` creates its own local disposable database and runs real canonical create/edit, exact retry, immutable historical receipt, optional text clearing, stale target rollback, independent permission/reference, suspended profile, forged acknowledgment and private receipt retention assertions. Its competing PostgreSQL sessions verify company-lock wakeup after both commit and rollback, one exact concurrent duplicate, and source-first `NOWAIT` behavior. It also verifies complete-choice capacity holds alongside independent recovery reads. It exports the ten canonical create/edit receipts only after the full contract passes.

The same exported receipt fixture is consumed by TypeScript server-action tests, Android `OperationAdminTest`, and the bundled form scenario. The nine native test methods cover exact result validation, the endpoint's `owner` envelope and distinct receipt kind, raw SQLite reopen, cancellation/review history, unknown outcomes, scheduling fairness, owner/project recovery authority and atomic acknowledgment failure. The packaged scenario operates the actual shared fields with a test native transport, including reload, held delivery, receipt lookup and cancellation. Its synthetic transport is a UI contract test; canonical database effects and SQLite lifecycle have separate real suites.

### Evidence collected on 24 December 2026

| Check                                                                                               | Observed result                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test-operation-admin.mjs --generate-types` against PostgreSQL 17.12 in a disposable local database | Exit 0; ten exact shared create/edit receipts for all five actions; three observed row-lock waits and four competing-session cases; all authority, rollback, capacity and independent recovery assertions passed |
| Focused model, native-channel and API adapter Vitest files                                          | Three files and 17 tests passed                                                                                                                                                                                  |
| Fixture-backed server-action and API adapter Vitest files                                           | Two files and 15 tests passed; the two API cases also appear in the preceding run                                                                                                                                |
| `node apps/android-app/runtime/build.mjs`                                                           | Exit 0; actual production shared-component bundle generated                                                                                                                                                      |
| `checkOperationAdmin` against the built bundle in Chromium, online and offline contexts             | Exit 0 for both modes; all five actual forms, exact raw reload, held outcomes, original receipt lookup, cancellation and history passed                                                                          |
| Combined Android native compile and all nine `OperationAdminTest` methods                           | Production and test Kotlin compile passed; all nine administration native tests passed within the combined 48-suite / 246-test run, with no failures, errors or skips                                            |
| Combined packaged work-order and administration matrix                                              | Exit 0; all eight work-order and five administration scenarios passed in both online and offline Chromium contexts, with existing timeouts unchanged                                                             |
| Combined app typecheck and changed web tests                                                        | Typecheck passed; 29 files / 597 tests passed                                                                                                                                                                    |
| Signed APK and physical-device acceptance                                                           | Pending; not established by this source-level evidence                                                                                                                                                           |

The canonical fixture is `apps/android-app/hybrid/src/test/resources/operation-admin-shared-fixtures.json`. It contains synthetic local test identities and actual server responses. It is generated only after the complete transaction harness succeeds. The native endpoint correction is covered by a separate regression that requires exactly `owner`, `kind`, `input`, and `submissionId` on the wire; a receipt lookup uses the distinct `operation-admin-receipt` kind.

This source-level coverage does not itself certify a signed APK or a physical-device acceptance run. Combined build, native runtime, and release checks remain the release owner's responsibility.
