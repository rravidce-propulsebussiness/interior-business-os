# Retained formal inspections

This continuation of PR #748 builds on published structure and Android test repair
commit `2d86c748`. The website and packaged Android runtime share the same formal
inspection forms. The existing inspection writers remain authoritative. Local
preparation, a queued original and a confirmed canonical result are distinct states.

## Actions and existing business rules

| Action               | Retained preparation and canonical effect                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `inspection_create`  | Select the project, active template, eligible inspector and optional area/work package; retain unfinished date and notes; create one draft inspection with its frozen checklist, number and initial version. |
| `inspection_save`    | Save the complete ordered results and notes against the exact editable inspection version; move the canonical inspection to `in_progress` and advance its version.                                           |
| `inspection_approve` | Explicitly choose `passed`, `failed` or `requires_rework`; validate the complete frozen checklist; retain the canonical decision, actor, time, document snapshot and resulting version.                      |

Every new preparation has its own local UUID. It is never reused as a canonical
inspection ID. A second unfinished creation remains independent of the first.
Reinspection uses `inspection_create` with the exact predecessor, rather than a
new server action. The predecessor must be the latest failed/rework leaf in the
same project, with no child. Its original checklist snapshot, mandatory/final
flags and template identity are retained; today's template must still be eligible
for creation. The predecessor itself is unchanged.

Save and approve operate only on editable `draft`/`in_progress` records and bind
the exact physical version. Saving identical content still follows the canonical
version/event behavior. Current template activation or inspector eligibility does
not independently block editing an existing inspection. A finalized inspection is
immutable through these actions.

Approval starts with a blank decision. Required checklist answers must be `pass`
or `fail` for every decision, and a `passed` decision cannot contain any failed
item. Optional items can remain `not_checked` or `na` according to the existing
writer. These forms do not add a separate approver, QC photo, on-site or plan
approval requirement.

Blank creation dates use the server's current date at delivery. Blank creation
notes become empty; blank top-level notes on save/approve keep existing notes.
Blank individual checklist notes become empty. Saved dates/references and
top-level notes cannot be cleared through these canonical writers.

## Raw preparation and explicit source review

Raw values are stored before submission validation, including partial dates,
unfinished references, incomplete result text and a blank approval decision.
Saving raw input does not capture a new source or turn incomplete input into a
queued command. Earlier reviewed selections remain separately readable after the
user changes a selector. Explicit review captures only the selected current source
and archives the earlier preparation; unrelated preparations retain their own
input and evidence.

An independently authorized current read context can retain raw work even when
creation choices or write authority are incomplete. Review and queueing still
require the complete current action authority. Lost project/entity read access
closes the editor and protected reader. An ordinary refresh cannot silently renew
the original's authority or replace its captured source.

The native bridge pins owner, bridge instance and workspace generation, serializes
requests and clones each request before storage. Asynchronous receipt verification
is followed by a native read-only generation check before decoded content is
shown. Revocation, owner change or generation replacement closes the stale reader.

Native JSON persistence preserves unfinished UTF-16 input losslessly. Unpaired
units are escaped in stored JSON rather than being replaced during UTF-8 encoding;
valid Unicode pairs retain their existing serialization. Canonical submission
validation remains separate from this raw storage behavior.

## Current scope and navigation

`operation-inspection-workspaces:<projectId>` supplies independently checked
inspection/project read authority. The `operation-inspection-projects` directory
is a navigation chooser and cannot grant inspection access. Current actor and
company membership are checked around the source read.

The context separates project/base authority from selected template, predecessor,
area, work-package and inspector fragments. Each physical record has separate
save and approve authority. Creation commits recheck only the selected references;
an unrelated ordinary creation does not invalidate every other preparation. A
new child invalidates the former predecessor leaf. Inspector options respect the
actual profile and membership policies; access to one's own profile does not
authorize disclosure of the organization's other people.

Unscoped creation opens the project chooser. A scoped creation starts an
independent preparation. Record routes resolve the canonical inspection's project;
native id-only routes require an independently indexed record and current scoped
authority. Both paths reject conflicting, duplicate, malformed and unexpected
selectors. The hosted chooser preserves the existing 100-character search limit
and page range of 1 through 9,999.

## Atomic writes and exact receipts

Authenticated context, commit and receipt-read RPCs implement the dedicated
protocol. The commit rechecks current actor, company, project, permissions,
physical record and selected references under the established lock order. The
canonical write and immutable receipt commit together. A failed postcondition or
receipt insertion rolls the physical change back. Private source/receipt storage
does not grant direct authenticated table access.

Company, team and template epochs are retained outside the business-data reset
inventory. Project sources and receipts follow the existing guarded Owner reset.
The database regression performs an actual reset in its isolated fixture, then
creates a new project and exercises retained inspection creation immediately.

Save authority excludes today's template/inspector data. Approval additionally
binds the canonical document inputs through an opaque server commitment. The
approval receipt includes the original document inputs and nonce only with the
approved document and current read authority. TypeScript and Kotlin verify the
standard SHA-256 commitment over the exact UTF-8 bytes and compare the resulting
document before exposing the outcome as confirmed.

Receipt lookup is a separate read-only path. It cannot fall through to mutation,
infer success from a similar inspection or submit a replacement after a lost
reply. Native reconciliation verifies the complete original, source, submission
and effect before updating the exact retained body and queue atomically.

Inspection, execution-plan and handover readiness interlocks hold conflicting
uncertain work, including an uncertain reinspection of the same predecessor.
Inspection acknowledgments request scoped inspection/plan/handover refreshes,
because readiness can change without a plan version increment. A relevant queued
readiness action remains held until its current scoped module has acknowledged
that refresh.

## Cancellation and protected originals

Local cancellation requires native proof that the original was never dispatched.
It does not cancel, delete or reopen a canonical inspection. Cancellation keeps its
request identity across lost replies and retains the exact raw preparation,
reviewed source and any queued submission ID in read-only history. Attempted or
uncertain submissions require exact receipt recovery.

The `operation_inspection` protected family reads typed raw work, submissions,
confirmed receipts and paged history under independent current read authority.
Its completed approval evidence is verified asynchronously before display.
History-only and unfinished preparations remain readable without inventing a
complete command or a live draft.

Earlier generic creation and record originals use distinct legacy identities.
For an id-only save/approve original, native code must prove the original record's
project through current independent indexes and retained locators. Raw JSON is
preserved; a project field is not inserted into the older command. UUID case is
normalized only for comparison. Conflicting or unprovable provenance stays held.
Generic editing, dispatch, cleanup and requeue paths cannot replace recognized
inspection originals, including conflicting `action`/`operation` aliases.

## Bounds and verification status

| Boundary                           | Limit                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| Complete context                   | 1 MiB UTF-8; 500 physical inspections; 500 fragments per choice category                     |
| Native source index                | 2 MiB; 4,001 entries                                                                         |
| Raw form / original queued command | Separate 128 KiB aggregate bounds                                                            |
| Retained body / receipt            | 2 MiB                                                                                        |
| Canonical input                    | 100,000 bytes in the PostgreSQL JSONB text representation                                    |
| Checklist                          | 100 ordered items                                                                            |
| Submitted text                     | 10,000 code points for notes; 3,000 for a checklist note                                     |
| Raw preparation fields             | 128 UTF-16 units for short fields; 32,768 for free text, within the aggregate raw-form limit |

Incomplete or oversized evidence holds authoring and does not authorize a partial
mutation. Historical padding and valid Unicode are preserved within the complete
source budgets. Frozen template names and labels use the existing 200/300-code-point
checks after trimming ordinary spaces, while retaining their original padding.
This workflow does not author template labels.

The complete current source can fit its context limit while a duplicated editable
projection exceeds the separate reply limit. Native code then preserves the exact
original and returns a bounded raw/read-only view, with review, queue and restart
held and an explicit capacity message. It does not truncate historical text or
raise the storage limits. Mutations check their retained body, reply and archive
budgets before commit; history pages obey the aggregate byte limit as well as the
four-item limit.

The following local evidence was collected on 24 December 2026. Repeated focused
runs overlap the cumulative run and are not added to its total.

| Gate                                   | Result                                                                                                                                                                                                                                                                        |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cumulative application tests           | 6,893 passed, zero failures and 36 configured integration skips across 505 total files; 471 files executed tests and 34 contained only skipped integration tests.                                                                                                             |
| Canonical database and catalog         | The complete prior canonical database suite, the additive inspection migration and the generated RPC catalog passed against a fresh isolated schema.                                                                                                                          |
| Inspection transactions                | 27 behavior, race and guard groups passed, including 31 competing-session cases with 27 observed lock waits and no deadlocks.                                                                                                                                                 |
| Actual SQL/TypeScript interoperability | 88 contexts, 85 captured commands and 84 exact receipts passed across all three actions, two actors and three projects; 15 approval witnesses and three incomplete contexts were included.                                                                                    |
| Actual SQL/Kotlin interoperability     | The same frozen export passed 88 contexts, 4,992 indexed source grants, all 85 captured pre-commit grants and immutable commands, 84 receipts and 15 approval witnesses.                                                                                                      |
| Capacity and reset                     | A complete 910,155-byte SQL source and its exact 451,951-byte receipt preserved historical padding. The synthetic Owner reset fixture retained company/template epochs, created a new project and committed a retained inspection before the fixture transaction rolled back. |
| Native retained lifecycle              | 62 current fixture methods passed, including five capacity cases, lossless raw Unicode handling, cancellation, readiness interlocks and narrowly proven legacy recovery. Existing structure, protected-original and merge/integration cases were rerun separately.            |
| Actual native/web interface            | All 72 standard Kotlin replies and two additional replies from the real SQL capacity case passed the strict asynchronous web decoders. Both mounted browser traces, containing 148 requests each, passed the production native request parsers.                               |
| Application gates                      | Repository format, lint, workspace TypeScript and all three production application builds passed. The Business app was rebuilt after the final request-shape correction.                                                                                                      |
| Credential checks                      | 128 browser JavaScript files and 221 shared/provider source files passed the client checks. The scan of 8,288 source/artifact text files found no configured secret values or selected credential patterns.                                                                   |
| Packaged controls                      | The dedicated inspection scenario, complete studio suite and complete workspace suite all passed online and offline on the final frozen bundle.                                                                                                                               |

The real SQL capacity case opened only two indexed record/action bodies. Its
909,643-byte compact context would produce a 2,262,295-byte full editable view;
the native fallback preserved the original in a 904,596-byte bounded view and a
904,446-byte protected reader. No source text or evidence was truncated.

The browser scenarios exercise the actual generated bundle with a synthetic native
transport; they do not substitute for Android persistence or a customer upgrade.

Hosted Android validation of `c3e203c4` compiled the full application and ran
1,193 native tests. The sole failure was the cancellation atomicity test's initial
module fixture: it supplied a placeholder object where the indexed inspection
store correctly requires a complete typed module. The repair uses the real
complete module, verifies its expected storage keys, and uses an explicitly
unavailable typed module for the later authority-change check. The interrupted
SQLite write and compare-and-swap assertions remain in place. The modified test
compiled locally, and production split/read/cancellation checks accepted both
module states. The repaired source `9681dd09` subsequently passed its complete
[Android APK workflow](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51510581617),
including native unit/SQLite tests, application build/lint, debug signature and
16 KiB ZIP-alignment checks, unsigned release APKs/bundles and offline signing
inputs. Production signing and signed-release verification were skipped. Its
[hybrid emulator workflow](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51510581646)
and Business app, calling, broadcast and BOQ workflows also passed. Foundation
subsequently passed on the same commit in
[run 51510581624](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51510581624):
6,929 tests across 505 files, 42 browser scenarios, eight account-recovery
scenarios, the ERP permissions job and dependency audit. Its browser configuration
explicitly skipped 93 scenarios. All seven workflows are therefore successful
for the repaired inspection source. These results do not cover later stock
changes or establish production signing or physical-device release readiness.
The existing known-lineage/64-generation recovery limit remains. Stock and other
remaining operation actions, template/organization/team administration, project
agreement/payment workflows, curing/generic preparation, normalized domain storage
and other feeds remain separate work. Physical-device interruption, storage,
performance and retained-data upgrades using the existing Original and Stable
signers are still required before a production release.
