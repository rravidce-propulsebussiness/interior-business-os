# New-lead capture in the shared workspace

The development application uses the existing workspace database, serialized
write queue, command registry and synchronization worker for new-lead creation
and existing-lead editing. The shared React Native route is `/lead-create`,
linked from the verified lead register. This is an explicitly enrolled staging
workflow. It does not activate a tenant, deploy a migration, sign a production
application or complete all-module parity.

The [server contract](v3-universal-lead-create.md) describes the fixed bearer
routes, canonical CRM writer and retained SQL receipts. The existing Next
quick-add action and the new client share the extracted intake schema,
validation, service/question rules and canonical mapper.

## One read owner, separate purposes

Opening the route constructs a coordinator without requesting access, opening a
draft, inspecting a command or sending a request. WorkspaceFrame allows this
route only when the installed workspace can read the organization lead-root
projection. Navigation availability supplies no permission to create a lead.

An explicit user action requests one of four fresh child observations under the
installed `LeadReadV2Admission`:

| Purpose             | Available action                                                     | Information exposed                                      |
| ------------------- | -------------------------------------------------------------------- | -------------------------------------------------------- |
| `command`           | Open one exact capture, edit its draft and prepare/send its original | Complete bounded intake catalog and exact capture access |
| `draft-directory`   | Find saved captures                                                  | Matching draft IDs only                                  |
| `receipt-directory` | Find previously attempted submissions                                | Draft/submission ID pairs only                           |
| `receipt-recovery`  | Check one capture's attempted original                               | Exact original and its matching retained receipt         |

Directory observations omit a target entirely. They cannot read raw input or
command bodies and cannot dispatch. Selecting an ID requires the separate exact
capture child before reading that capture. Receipt recovery does not require
current creation permission, but it still requires the current reviewed read
authority and canonical recovery eligibility.

The parent and children have finite captured deadlines. Account/company change,
foreground interruption, store replacement, expiry or explicit retirement is
terminal. A new child cannot extend the original parent. New observations with
changed enrollment or catalog identity retire previous children. Reusing a
catalog epoch with different content is rejected.

These are live foreground observations, not persisted offline issuer tickets.
Process restart or expired authority requires online admission. This limitation
remains separate from durable encrypted storage and from the longer-lived
offline behavior required for the complete product.

## Complete raw form

The draft stores name, phone, email, location, PIN code, notes, service, source
and stage as raw strings. It also stores both construction and interior
subforms and the raw strings for configured questions. Switching service keeps
the inactive subform intact. Incomplete numeric values and surrounding
whitespace are retained rather than normalized while typing.

Construction includes project type, plot area, floors, built-up area, budget and
timeline. Interior includes property type, BHK, work scope, selected work,
design style, budget and timeline. Service/source/stage choices come only from
the fresh complete catalog. All applicable configured questions are shown; the
new route does not silently take the first 25 questions. Catalog collections
are bounded at 100 rows and overflow is rejected by the issuer.

The raw form is bounded separately from canonical validation: 16,000 characters
per raw string, at most 100 custom-answer keys, at most ten selected work items,
and at most 65,536 UTF-8 bytes for the full capture. A normalizing intake mapper
runs only on explicit preparation of a new original.

Each capture has a draft ID distinct from its submission ID. The private draft
module is `lead-create-drafts`; it is not a canonical lead record. The UI uses
its exact draft handle and never fabricates a lead projection or performs a
generic record lookup for that private ID. The existing draft hook preserves
failed input in the same live workspace memory and retains its explicit
retry/discard controls across navigation.

## Atomic original and durable retries

`enqueueLeadCreate` joins the existing serialized write operation, reads the
saved raw revision and prepares the canonical create payload once. The backend
transaction then asserts that complete saved row image and atomically retains
the version-4 immutable envelope, capture binding and authenticated submission
pointer. This is a full-image compare-and-swap guarantee; preparation itself
does not run under a database lock.

The pointer advances the raw draft revision without changing its values. The
submitted form remounts against that linked revision and presents saved input
read-only. Reopening retrieves the same submission ID and original body. Missing
or inconsistent binding/pointer metadata fails closed rather than allocating a
replacement original. This does not establish resistance to coherent rollback
or deletion of all related local state.

A mapper validation error that occurs before persistence leaves the raw form
editable and creates no durable failure barrier. A real SQL, CAS or authority
failure retains the same submission ID and expected raw revision. Retrying that
exact local enqueue precedes the general flush, so only its own failure can
clear. Changed raw input cannot be remapped as that failed original. Unrelated
accepted-write failures continue to block dispatch until their own recovery
action resolves them.

Browser draft envelope version 6 authenticates the create metadata; published
lead and project-gate draft envelopes retain their original version-4/version-5
authenticated data formats. Create command version 4 remains distinct from
lead-edit versions 1/2 and project-gate version 3. Create confirmation neither
completes a lead-edit draft nor seeds an edit baseline.

## One worker and explicit delivery

The installed lead runtime owns one command registry and one existing worker.
Its closed policy router delegates only `lead_edit` and `lead_create` to their
respective authorities. Each controller registers its fixed transport without
creating another worker. A selected operation targets exactly one original and
refuses an overlapping delivery. No queued command from the other family is
drained as a side effect.

An already admitted form may save and queue offline while its finite authority
remains current. Opening the screen, discovering a draft, reopening the database
or reconnecting does not send it. A queued unattempted original may be sent
explicitly or cancelled locally. A sending or unknown original cannot be
retried; it requires receipt recovery.

The create protocol retains the exact serialized original and origin in SQL,
along with generated lead ID, lead number and version. A missing receipt is not
proof that no commit occurred. A confirmed response must match that retained
original, capture and origin before confirmation is stored. The UI shows a
generated lead number as receipt metadata; refreshing the canonical lead
register remains a separate authorized read.

Receipt recovery checks the selected draft/submission pair before invoking the
worker. Another live capture cannot authorize a mismatched selection. Directory
IDs and receipt details also have separate display lifetimes: the recovery
handle's `currentResult` accessor rechecks the exact child on every render.
Retiring that child hides its result even while the ID directory remains live.

## Acceptance boundaries

Validation uses actual SQLite transactions, Chromium IndexedDB/WebCrypto,
rendered React Native components including WorkspaceFrame, and the production
client transports with synthetic HTTP. The server lane has a separate fresh
PostgreSQL proof and retained Next helper regressions. Exact commands, source
fingerprints and final counts are recorded in the acceptance evidence.

Initial creation is unassigned, branch-null construction/interior intake with
active manual sources and open stages. It does not claim arbitrary assignment,
branch creation, all lead actions, long-lived offline authority, attachment
transfer or native provider parity. Local and browser evidence does not replace
hosted staging, compiled-device SQLCipher, physical-device or production
acceptance. No production gate is enabled by these checks.
