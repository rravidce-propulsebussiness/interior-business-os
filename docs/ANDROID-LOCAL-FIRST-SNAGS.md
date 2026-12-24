# Retained snag preparation and closure

This continuation of PR #748 builds on stock checkpoint `95b8bd54` and its
Android storage test correction, `3eefc242`. The existing `operations_snag`
writer, project visibility, assignment rules, evidence requirements, numbering
and status transitions remain authoritative. The website and packaged Android
runtime share the same fields and command model.

## Actions and canonical behavior

Snags belong to a project. They do not acquire an invented execution-plan scope
or plan-version dependency. A new preparation has a local UUID, delivery has a
separate submission UUID, and the canonical writer allocates the actual snag
UUID and `SNAG` number. A saved preparation identity is never a business record
or an idempotency key.

| Action                  | Existing starting states             | Existing write permission | Result                                                                                    |
| ----------------------- | ------------------------------------ | ------------------------- | ----------------------------------------------------------------------------------------- |
| `snag_create`           | Independent new preparation          | `snag.create`             | New open snag, canonical number and version 1.                                            |
| `snag_assign`           | Any state except verified or closed  | `snag.assign`             | Explicit member, vendor or both; status becomes assigned and the record version advances. |
| `snag_in_progress`      | Open, assigned or reopened           | `snag.create`             | In progress.                                                                              |
| `snag_ready_for_review` | In progress                          | `snag.create`             | Ready for review, with required resolution evidence.                                      |
| `snag_verified`         | Ready for review                     | `snag.verify`             | Verified, with required verification evidence.                                            |
| `snag_closed`           | Verified                             | `snag.verify`             | Closed, with required verification evidence.                                              |
| `snag_reopened`         | Ready for review, verified or closed | `snag.verify`             | Reopened, with required verification evidence.                                            |

Each existing-record action advances that record's version exactly once, even
when an assignment retains the same references. Snag closure does not itself
approve a handover, complete a plan, certify a work order or perform stage QC.

Creation exposes the existing site form's project, title, description and
priority. Priority defaults to low. Area, task, inspection and due-date fields
are not added to this creation form. Those nullable fields remain part of the
exact physical record when an existing snag contains them.

## Raw preparation and selected review

Raw saves preserve unfinished strings, whitespace, identifier case and partial
Unicode. A saved form does not imply a queueable command. Preparing a submission
separately validates complete Unicode scalar values, field limits, exact source
proofs, current authority and the canonical input budget.

Creation applies the existing JavaScript title trim only when deriving the
command. The trimmed title must contain 1 through 200 UTF-16 code units and the
untrimmed description at most 3,000. The original retains what was typed.

Assignment permits a member, a vendor, or both. An empty assignment field clears
that reference in the canonical command; at least one selected reference is
required. Each new reference needs an independently available, eligible source
fragment. The member directory preserves the existing profile visibility rule,
and vendor labels require the existing vendor read permission. A previously
assigned member or vendor can instead have a narrowly scoped kept-reference
proof. That proof applies only to the exact ID in the reviewed physical snag
version and discloses no otherwise unavailable directory label.

A retained assignment can remain readable after its old assignee becomes
ineligible. Its raw fields and reviewed row remain intact while its queueable
source and target are absent. Explicit restart captures the current physical
record, allowing the user to correct the assignment without silently replacing
the original.

Transition fields preserve the existing resolution and verification seed.
An exactly empty optional field is omitted and therefore preserves existing
canonical evidence; it does not erase it. Required evidence must satisfy both
the website's nonblank rule and the canonical minimum of three code points
after ordinary-space trimming. Each entered evidence field is limited to
10,000 Unicode code points, matching the original generic form's pinned
validator. The separate raw retention budget uses UTF-16 code units, as do the
original creation form's HTML limits. These units are checked explicitly across
the web, Kotlin and SQL implementations. The status field remains fixed to the
selected action.

## Project authority and private dependencies

`operation_snag_context` supplies the complete bounded project inventory,
physical records, permitted actions, creation authority and individually
selected assignment fragments. Scoped loading requires current `snag.view` and
project access independently of the wider execution dashboard. Current account,
company, membership, roles, grants and entitlements are checked around loading.

The project chooser requires the existing execution navigation permission and
returns labels and identities only. It does not grant access to a snag source.
The module boundaries are:

| Module                                     | Purpose                                                        |
| ------------------------------------------ | -------------------------------------------------------------- |
| `operation-snag-scopes`                    | Complete bounded navigation directory for accessible projects. |
| `operation-snag-scope-chooser`             | Native projection of that directory for creating a snag.       |
| `operation-snag-workspaces:<project UUID>` | Independent current snag source and project read authority.    |

Creation's `post_handover` result follows the canonical existence of an approved
physical handover record. It does not follow a construction stage or require
disclosing handover rows to a user with only snag access. The source carries a
commitment to that Boolean dependency. The exact receipt supplies the Boolean
and its witness for functional verification, without handover IDs, labels,
checklists or approval details. Changes to this dependency invalidate an older
creation review, including changes that return to the earlier value. Its private
witness nonce also rotates whenever that dependency advances. Unrelated snag
changes do not invalidate an independent creation.

Record actions retain the complete original physical snag row. Assignment
additionally binds its selected references and common assignment authority.
Transitions do not acquire a new assignment-eligibility condition merely
because an old reference has since become inactive.

An explicit source review replaces the current coherent source projection but
does not rewrite raw values, captured reviews, pending originals or history. It
cannot expand the view's account, project, previously unavailable choice
categories or existing record-action grants. Newly readable neighboring records
remain read-only until their own normal authorized navigation.

## Atomic delivery and exact receipt recovery

`operation_snag_commit` and `operation_snag_receipt_read` take the same immutable
original: operation, project, target, raw values and separate submission UUID.
The web endpoint distinguishes `operation-snag` submission from
`operation-snag-receipt` lookup. Native storage uses dedicated
`operationSnagDraft` and `operationSnagCancellation` channels, with an owner and
workspace-generation handshake before each serialized exchange.

Receipt lookup precedes current write validation. A lost response can therefore
recover the actual original outcome after permissions, assignment eligibility
or the current record version change, provided current independent read access
still permits the original. A later record read is never substituted for a
receipt, and an absent receipt never proves that an uncertain command is safe
to replay.

The wrapper locks current authority and relevant physical dependencies, checks
the exact selected source, and calls the existing canonical writer. The physical
row, its precise next version, canonical number when creating, and exact
execution event are checked before storing the receipt in the same transaction.
An outcome mismatch rolls back the business change and receipt together. The
public receipt carries the complete resulting snag row and the creation witness
when applicable; it does not turn private authority metadata into a read grant.

Same-record pending or uncertain commands interlock across native menu
generations. Snag commands also interlock with pending plan readiness/completion
and handover approval, and those retained families check Snag work reciprocally.
An exact acknowledgement refreshes snag, operations, closure, plan, handover and
project-workspace sources, including construction readiness that depends on
critical snags.

## Cancellation, restart and original recovery

Only a proven never-dispatched command can be cancelled. The original raw fields,
review, immutable submission when present, and cancellation evidence are retained
in history. Cancellation closes a creation identity permanently. Another new
snag uses an independent preparation UUID.

An existing-record command can start from the current physical record only
through explicit restart. The old completed or cancelled original remains in
history. Restart does not silently seed or queue a replacement during source
refresh. Closed-slot seed values are not presented as an exact saved original.

Completed originals are stored once. Where an active slot needs to acknowledge
an archived completed command, its compact archive reference is bound to owner,
menu generation, family, record, target, version, submission and exact receipt.
Missing, changed or oversized referenced history holds the operation rather
than granting confirmation from a header alone. Reading history does not create
an editable active command.

Typed originals use the `operation_snag` family. Provable staged legacy record
commands use `legacy_snag_record`; they retain their raw ID/version payload and
never receive a fabricated current receipt or automatic replay. The old global
`cmd_snag` creation store remains a separate native legacy reader. Its phone
UUID and historical saved Boolean do not identify a canonical snag or prove a
server acknowledgement. Unknown or contradictory legacy scope remains held.

Generic mobile submission, pending cleanup, retry and removal cannot alter these
typed or legacy commands. Recovery is performed by the dedicated current-read
path, with exact originals and retained storage evidence.

## Explicit capacity limits

| Boundary                          | Limit and behavior                                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Current project source            | 500 snag records and 500 eligible entries per choice collection, within 1 MiB. Incomplete inventory holds authoring. |
| Native index                      | 4,501 indexed entries within 2 MiB.                                                                                  |
| Raw/original command              | 128 KiB, with 128-code-unit short fields and 32,768-code-unit raw text fields. Submission limits are narrower.       |
| Canonical input                   | 20,000 PostgreSQL JSONB bytes.                                                                                       |
| Native retained envelope or reply | 2 MiB; data is held rather than truncated when complete evidence cannot fit.                                         |
| Advanceable physical version      | At most 2,147,483,646 before an action increments it.                                                                |
| Project navigation                | Complete directory of at most 250 projects, read through the existing 25-row canonical pages.                        |

These limits are deliberate evidence boundaries, not an assertion of unlimited
offline scale. Existing complete read authority and protected originals remain
separate from a currently unavailable authoring inventory.

## Verification status

The following results apply to the corrected Snag source, including its explicit
raw/codepoint boundaries, private handover dependency rotation, exact legacy
scope checks and complete project refresh. Older runs before those corrections
are not counted as final evidence.

| Gate                              | Result                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cumulative application tests      | 7,786 passed, 38 configured skips, no failures; 543 files, including 507 executed files and 36 skip-only files.                                     |
| Workspace TypeScript and ESLint   | Passed across the workspace and tools.                                                                                                              |
| Production application builds     | All three Next.js applications passed.                                                                                                              |
| Browser/server boundary scan      | 130 browser JavaScript files and 224 worker, email, report and shared source files passed.                                                          |
| Source and artifact secret scan   | 8,423 text files, including built server/browser bundles and source maps, passed.                                                                   |
| Native source compilation         | 138 integrated Kotlin sources compiled in the local harness. The two activities still require the hosted full Android SDK build.                    |
| New native pure tests             | 57 methods passed.                                                                                                                                  |
| Retained native launchers         | All 19 launchers passed, covering 727 method invocations with deliberate overlap; this is not a unique-test count.                                  |
| New SQLite tests                  | Eight methods in the new storage class compiled locally. Actual Robolectric execution requires the hosted Android job.                              |
| Actual native reply compatibility | All 271 exported replies passed strict asynchronous web decoding, including protected/history projections.                                          |
| Actual packaged Snag runtime      | All seven actions and retained recovery cases passed online and offline; 132 outbound requests in each mode also passed the current native parsers. |
| Complete packaged studio runtime  | Passed online and offline.                                                                                                                          |

The complete prior canonical PostgreSQL regression chain and generated RPC
catalog check passed, followed by 19 Snag behavior groups. The final export
contains 77 actual contexts and 46 exact commands/receipts. All 20 competing
session cases passed, including 14 observed lock waits and no deadlocks. A real
isolated owner reset removed 367 business rows, retained 11 company authority
sources and then accepted a new-project retained snag creation.

The frozen SQL export passed native decoding for all 77 contexts, 1,503 indexed
action grants, 46 commands/receipts and 22 private Boolean witnesses across two
actors and two projects. Its SHA-256 is
`eb0affd680e2f14bd552052dc68611333153b7e8bc4dea2162a7c7271c46ed39`.
The migration digest is
`e65a8ba44de66df7e9053f35e8fdfa58c097d09e2ef8cd8873c8e13f68d004be`.

Actual large historical SQL records also exercise the complete retained-envelope
boundary: compact context 948,779 bytes, selected source 803,887 bytes and exact
receipt 803,888 bytes. Raw save and exact source capture remain readable, but a
new queue is held when the complete acknowledgement cannot fit. A separately
identified previously retained queue keeps its exact original and repeated
receipt lookup after the same capacity hold; it is never reported as completed
from incomplete evidence.

The complete packaged workspace passed online and offline through its final
shared task-progress and calling checks. All six SQL-derived capacity projections
passed strict asynchronous web decoding. The final manifest recheck confirmed
all 1,374 production source hashes and all four bundle artifacts were unchanged.
Published-source CI remains required. Local JVM compilation and pure tests do
not establish SQLite execution or a physical customer upgrade.

The stock parent's initial Android run found one test using an editor-only read
method for the genuine older global store. Commit `3eefc242` corrects only that
fixture's read path and its evidence notes. Six of its seven workflows passed,
including the full Android APK and emulator workflows. Foundation reached
7,417 passing tests and one failure: an older Handover competing-session case
waited on the organization row and timed out instead of reaching its expected
conflict. Real PostgreSQL diagnostics established that task automation inserts
and repeated source-row changes can retain an organization foreign-key
`KEY SHARE` lock. The canonical approval correctly waits at its organization
barrier. Committing the task change then rejects the stale approval with exactly
`40001`; rolling it back lets the original approval succeed. A holder that
upgrades its own organization lock also completes without a cycle.

The harness now observes that exact wait and releases the deliberate holder
before checking the outcome. It requires no early receipt, unchanged committed
business data while held, and the exact approved receipt and duplicate replay
after rollback. The separate immediate project/plan/handover `NOWAIT` cases stay
intact. This correction changes only test coordination and its expected test
label; no SQL lock, writer, receipt policy, error code or timeout is changed.
The full corrected Handover harness passed against the unchanged final Snag
migrations: 28 behavior groups plus its summary, 41 real competing-session cases,
38 observed lock waits and no deadlocks. Its 16,984-byte log has SHA-256
`fafe3bf0f21dae908bafdf24ed0eceef9b31e0135e0836dfc19b11d038b6b45c`.
The corrected harness has SHA-256
`c22ee0137df613071cb5bdb3b70ef7d21beefa27d413ed7b6093e73339ac4a80`.
The failed parent gate is not a passing release result, and its hosted CI does
not validate this later Snag source. This source still requires its own hosted
cumulative gates.

This validation exposed an older cross-family text-unit discrepancy. Its
correction is being developed in a separate continuation, with raw UTF-16
admission distinguished from the existing canonical codepoint policy and with
historical settings read/receipt compatibility preserved. This Snag checkpoint
does not claim that the remaining migration and release blockers are complete.

Physical-device upgrade, process death, low-storage and performance checks and
the existing production-signer gates remain required. This branch remains a
development build; no production data reset, deployment, new signing identity
or release publication is implied by the local verification.
