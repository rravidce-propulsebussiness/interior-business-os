# Retained stock movements

This continuation of PR #748 builds on the published inspection checkpoint and
its Android storage fixture repair, `9681dd09`. The existing inventory writer,
row visibility rules, units, permissions, document generation and business effects
remain authoritative. The website and packaged Android runtime share the stock
forms and balance presentation.

## Actions and scope

Every stock action creates a new inventory transaction. A local preparation UUID
identifies only the saved form. A separate submission UUID becomes the canonical
idempotency key, and the canonical writer allocates the transaction UUID. None of
these identities substitutes for another. There is no invented plan, revision or
transaction version in the submission target. The acknowledged physical rows keep
their actual versions.

| Action                   | Supported scope    | Existing canonical effect                                                                                                                                    |
| ------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `stock_purchase_receipt` | Project            | Receive the complete accepted goods-receipt item into a selected location; create its lot, private cost basis, transaction and positive movement.            |
| `stock_transfer`         | Project or company | Move an exact quantity between two eligible, different locations.                                                                                            |
| `stock_issue_to_site`    | Project            | Issue the selected lot from a store to its project site against an approved request item and refresh that request.                                           |
| `stock_return_from_site` | Project            | Return a remaining quantity against the exact original issue and its locations.                                                                              |
| `stock_consumption`      | Project            | Record a withdrawal from the selected site lot.                                                                                                              |
| `stock_scrap`            | Project            | Record a scrap withdrawal from the selected site lot.                                                                                                        |
| `stock_damage`           | Project            | Record a damage withdrawal from the selected site lot.                                                                                                       |
| `stock_adjustment`       | Project or company | Apply the existing signed nonzero adjustment and reason.                                                                                                     |
| `stock_count`            | Project or company | Record the physical count and the difference from the reviewed balance. A zero difference still records the transaction and private count, with no movement. |
| `stock_reversal`         | Project or company | Reverse the complete movement set of one eligible original transaction, respecting returns, previous reversals, current locations and withdrawal balances.   |

Company scope is the real nullable canonical project field. It is selected
explicitly with `scope=company`; an unfiltered stock balance page is not company
authoring authority. The other six actions require a project. The historical
generic reversal form required a project even though the canonical writer permits
a company reversal; the dedicated form exposes the canonical company behavior
without changing or replaying historical generic commands.

Stock count requires both the existing count and adjustment permissions. This
workflow does not infer invoices, payments, execution-plan readiness or handover
readiness from inventory changes.

## Raw values and reviewed sources

Unfinished input is retained before it is eligible for submission. Quantities,
count values, dates, references, reasons and receiver text remain strings. The
forms do not convert financial quantities through JavaScript floating point,
clamp values, trim saved reasons, select a quantity or silently fill a date.
Unfinished Unicode remains lossless in native JSON storage.

The canonical writer trims ordinary leading and trailing spaces from the reason
and requires 3 through 3,000 code points. The original retains the exact typed
text. Blank movement dates use the server's current date at delivery, and future
dates remain invalid. The existing finance precision applies to quantities;
count validation preserves the canonical treatment of negative-zero text. The
issue form requires an explicit receiver, while receipt recovery can still accept
an older canonical issue with an empty receiver.

Each captured review contains the exact base authority and selected fragments.
Those fragments can include a receipt item, lot, source and destination locations,
request item, original issue, original transaction, area, task, work package,
estimate line and balance evidence. Unselected choices are not copied into the
original command. A raw selection change does not silently replace an earlier
review or rewrite its source. An unfinished form can therefore retain its raw
values and previous review while having no complete submission target.

Lots retain the existing visibility rules; they are not incorrectly restricted to
the project in which they were purchased. Selected receipt and estimate-line
proofs use null where the physical table has no version column. Private cost and
contract epochs can invalidate a selected receipt basis without exposing prices
in the public source or receipt.

A known lot/location pair and a pair that has never had a movement are different
proofs. Known pairs remain known after their balance returns to zero. An absent
pair binds the lot, location and complete per-lot inventory of known locations.
A zero-count preparation therefore cannot treat an earlier zero as newly absent.
Positive destination balances do not become unnecessary withdrawal preconditions.

A reversal retains the finite complete movement set and the current relevant
locations and withdrawal balances. It cannot reverse a reversal, bypass a prior
reversal, or ignore an active return. A zero-movement count can have a valid empty
reversal movement set. The reversal document inherits the original source and
destination labels, issuer and receiver; physical locations reverse according to
the existing writer. Its new number, kind, reason and date come from the new
canonical reversal.

## Navigation and balance usage

The module boundaries are:

| Module                                           | Purpose                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------ |
| `operation-stock-scopes`                         | Authorized project/company labels for navigation.                  |
| `operation-stock-workspaces:<project UUID>`      | Independent current project stock source and read authority.       |
| `operation-stock-workspaces:company`             | Independent current company stock source and read authority.       |
| `operation-stock-balances:<project UUID>:<page>` | One existing canonical balance page for a project.                 |
| `operation-stock-balances:all:<page>`            | One existing unfiltered balance page under current row visibility. |

The navigation directory does not grant stock access. Project labels retain the
existing execution-navigation permission requirement; stock source reads and
protected-original recovery do not borrow that unrelated permission. Company
navigation requires the existing all-inventory read grant. Account, company,
membership, roles, grants and entitlements are rechecked around each loader.

Balance pages retain the canonical page size of 25 and page range of 1 through
10,000. Quantities remain exact decimal strings. A balance page is a read, not a
complete inventory snapshot or permission to move stock. It remains readable when
its separately requested authoring source is unavailable. Duplicate, conflicting,
unknown and malformed route selectors are rejected.

Inline site usage uses the same dedicated consumption, scrap and damage forms.
The project, lot and source location are fixed from the selected row, but the
native stock source must independently grant them. Saved preparations are shown
inline only when their exact fixed references match and all fields hidden by the
inline form remain blank. A saved preparation containing an area, task, work
package, estimate line or date remains accessible through its full workspace; it
is not silently reduced to the inline form.

The native balance view version binds both the balance page and its separately
joined stock source/index. A source-only change cannot be acknowledged as an
unchanged editable balance page. Refreshing a source cannot expand the existing
view's owner, scope, authoring grants or previously unavailable choice categories.

## Delivery and exact acknowledgment

`operation_stock_context`, `operation_stock_commit` and
`operation_stock_receipt_read` implement the dedicated protocol. The web editor
uses distinct `operation-stock` and `operation-stock-receipt` envelopes. Native
storage uses the `operationStockDraft` and `operationStockCancellation` channels,
with owner and workspace-generation handshakes before each exchange. Requests
are cloned before entering a serialized native storage operation.

Receipt lookup precedes current write validation. A confirmed result must match
the original submission, scope, operation, target and raw values. The canonical
transaction, complete movement set and existing public/private business effects
must be acknowledged exactly. Public receipts expose the physical transaction
and movements plus booleans for lot creation, private cost creation, private count
creation and linked-request refresh. They do not expose private cost, count or
request rows.

For issued requests, the existing status refresh compares issued quantities with
the requested total. Fully issuing a smaller approved quantity can therefore leave
the request `partially_issued`. The canonical parent version advances once.

Document commitments use the established SHA-256 implementation and the stock
protocol's fixed domain. They bind only the existing public document inputs.
Receipt verification is asynchronous; the reader rechecks native generation
before displaying verified data. An unavailable receipt remains held and never
causes an automatic replacement submission or an invented acknowledgment.

The generated RPC catalog now represents the three stock functions' nullable
`p_project` argument explicitly. Its annotation parser rejects duplicate, unknown
or malformed argument declarations. Adding these overloads exposed TypeScript's
inference-depth limit in existing typed RPC adapters. Moving the same narrow type
assertions before `bind` repaired 36 bindings across 30 files; their signatures
are unchanged, and before/after emitted JavaScript comparisons were identical.

The commit locks its selected physical references and authority before calling
the existing writer. Existing row-first writer inversions use nonblocking lock
checks so a concurrent change can be reported for review without a deadlock.
Unrelated inventory inserts do not become dependencies of an already captured
selection.

The commit verifies only the rows changed during its canonical call. A private,
transaction-bound journal captures complete before/after rows from the seven
canonical inventory and linked-request tables. Its private session binds the
transaction, company, actor and submission; a caller-controlled setting does not
grant journal authority. Exact effect comparison rejects an unexpected row or
write. The session and its rows are removed atomically before the receipt is
completed. Whole-company inventory history is not copied for each new movement.
The journal holds at most 520 effects and 8 MiB; crossing either limit rolls the
canonical write back rather than truncating its evidence.

The isolated reset fixture exposed an older incompatibility between immutable
stock history and the existing Owner-confirmed test-data reset. Five stock
history guards now accept that reset only with exact physical test-data lineage.
Private proofs bind the transaction, company, actor, table, row ID and original
row before deletion begins. This retains zero-count and zero-count-reversal
ancestry even though the existing reset deletes counts first. Company scope alone
does not qualify a row. The established Owner permission, confirmation phrase,
preview signature, deletion order and audit remain in place; success removes the
private proof session and failure rolls it back with the reset.

## Saved work and earlier originals

Typed drafts, queued originals, completed receipts and cancellation history use
separate retained states. Cancellation requires proof that the exact original was
not sent. A cancelled queued original retains its submission UUID and captured
source but cannot carry a completed receipt. Earlier copies remain read-only.
Cancellation permanently closes that preparation. Reopening its identity shows
history without authorizing another save or submission. Each new movement uses a
separate preparation UUID.

The protected-original family is `operation_stock`. Earlier staged generic records
use `legacy_stock_record`, with a source menu, real nullable project and the staged
row UUID. The original payload's idempotency key remains separate. A project-scoped
legacy record requires independent provenance and its matching canonical raw
project field; company records allow only the four company actions with an absent
or null raw project. Ambiguous or unprovable originals remain held.

The earlier global `cmd_stock` store remains in its existing native legacy reader.
Generic editing, dispatch, cleanup and requeue paths cannot replace recognized
stock originals, including malformed typed markers, conflicting action aliases
and the old inline `kind: stock` form. Stored legacy status is evidence only; it
does not manufacture an exact dedicated receipt.

## Capacity and release evidence

| Boundary                                        | Limit                                      |
| ----------------------------------------------- | ------------------------------------------ |
| Complete stock context                          | 1 MiB                                      |
| Choices in each category                        | 500                                        |
| Complete original reversal movement set         | 500                                        |
| Native source index                             | 2 MiB and 4,001 entries                    |
| Raw form / queued original                      | Separate 128 KiB limits                    |
| Retained body / exact receipt / projected reply | 2 MiB                                      |
| Canonical input                                 | 20,000 bytes in PostgreSQL JSONB text form |
| Navigation directory                            | 250 projects plus explicit company scope   |
| Transaction effect journal                      | 520 complete effects and 8 MiB             |

Capacity failures preserve readable original work and hold new authoring. They do
not truncate evidence, raise limits silently or turn an incomplete inventory into
a complete source.

The retained bound applies to the complete durable draft document, not only its
visible projection. A completed stock preparation derives acknowledgment from its
validated immutable completed slot, preserving the original and receipt without
an unnecessary duplicate copy. If the actual original and receipt still exceed
the durable bound, the original submission remains held, receipt lookup remains
available and no local confirmation or replacement delivery is manufactured.
Ordinary and protected readers report that capacity hold explicitly.

The stock application/native source is frozen. Its cumulative local evidence is:

| Check                           | Result                                                                                                                                                                                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application tests               | 7,381 passed, 37 configured integration skips, zero failures; 524 files, including 489 executed files and 35 skip-only files. The separate stock PostgreSQL suite supplies actual database behavior evidence.                                                   |
| Application gates               | Full repository formatting, lint, workspace TypeScript and all three production application builds passed.                                                                                                                                                      |
| Client and artifact scans       | 130 browser JavaScript files and 222 shared/provider sources passed the client checks. The final scan of 8,363 source/artifact text files found no configured secret values or selected credential patterns.                                                    |
| Packaged application            | The dedicated stock scenario and complete studio/workspace suites passed online and offline on the same frozen generated bundle. The focused stock UI suite passed 62 cases.                                                                                    |
| Actual mounted/native interface | Both 261-request browser traces passed the production Kotlin parsers. All 368 final Kotlin reply projections passed the strict asynchronous web decoders; four additional real-SQL capacity projections also passed.                                            |
| Native retained behavior        | All 61 current stock fixture methods passed. Eighteen retained-family launchers passed 666 method invocations; these overlap and are not claimed as 666 unique tests.                                                                                           |
| Native source coverage          | The manifest covers 49 changed native files, including 48 Kotlin files. Forty-six Kotlin files compiled locally. Both Activity integrations require hosted SDK compilation. Seven new SQLite methods compiled locally and require hosted Robolectric execution. |

The real SQL capacity fixture contains a 940,021-codepoint historical location
value. Its complete context is 955,634 bytes in PostgreSQL JSONB text form and
954,876 compact native bytes. The exact receipt is 944,595 JSONB-text bytes and
944,255 compact native bytes; the captured source is 944,040 compact bytes.
The current native capture rejects an undisplayable new preparation before
writing. Separately, an explicitly seeded prior-original fixture preserves its
exact source/review in bounded ordinary and protected recovery projections of
about 1.89 MB. This does not claim successful new capture or durable native
confirmation of that oversized combined original and receipt.

The ordinary completed-record regression separately proves that a valid smaller
original/receipt combination confirms without a redundant acknowledgment copy.
A truly oversized combination remains held, with its exact original and lookup
identity preserved.

The complete prior canonical regression chain and generated RPC catalog passed
on the final migration. The separate final stock suite passed 31 behavior groups
and 24 real competing-session cases, including 14 observed lock waits and no
deadlocks. Its clean export contains 87 contexts, 39 canonical commands and 39
exact receipts. The Owner test-data reset retained company authority, removed
its transient proof records and was followed by a fresh project, approved
procurement and an exact retained purchase receipt. Only the synthetic local
fixture was reset. Production Kotlin also accepted all 87 final SQL contexts,
824 indexed action grants and 39 exact command/receipt pairs, including company
scope and the fresh post-reset project. The final 128-entry SQL export contains
12,892,697 bytes and has SHA-256
`82756f779bc3bbd5ae91a71d30c077b36a80080a29c8dfcbb4fcd04221241be3`.

The first published stock head `95b8bd54` reached the full Android test runner:
1,261 native tests ran, with one failure in
`realLegacyCmdStockStoreRetainsPendingBytesAcrossReopen`. The fixture saved the
real global `edits` store but attempted to reopen it with `editorSnapshot`, whose
production contract deliberately accepts only `editor:` keys. The correction
uses `readJson`, the same global-record read path as `LocalWork.read`, while
retaining the original whole-envelope, payload-byte and stored-status assertions.
No production code or storage guard changes. Corrected source `3eefc242` passed
the full [Android APK workflow](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51517284819),
including native JVM tests, both SDK builds/lint, debug signature/alignment checks
and unsigned release packaging. Its
[hybrid workflow](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51517284830)
also passed the configured emulator storage/upgrade and packaged-runtime checks.
Production signing and signed-release verification were skipped. Six of the
seven corrected-source workflows passed. The
[Foundation workflow](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51517284791)
reached 7,417 passing tests and one failure in the older handover concurrency
harness: its direct-task readiness case timed out waiting on the organization
row before its expected conflict. The next Snag continuation reproduced that
foreign-key lock wait and established correct production behavior: a committed
task change rejects stale approval with `40001`, while rollback permits the exact
approval. Its harness-only correction observes the wait, releases the holder,
and checks the exact outcome; the separate immediate row-lock guards remain.
No stock implementation or canonical SQL change is required. This failed cumulative gate and the
unsigned artifacts do not establish production-signer or physical-device
evidence.

Published-source CI must execute the full SDK build, native
SQLite tests, packaged controls and cumulative gates against the stock commit.
Local fixture runs and a synthetic browser bridge do not prove physical-device
upgrade, interruption, storage, responsiveness or signing. The existing Original
and Stable signers and application identities must be preserved before production
release. Other operation families, administration, normalized domain storage,
remaining feeds and unbounded cross-generation recovery remain separate work.
