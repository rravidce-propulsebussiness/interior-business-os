# Retained physical handovers

This continuation of PR #748 builds on material request commit `d7f4900`.
Handover creation, saving and approval use the existing website fields and
canonical `operations_handover` writer. They retain unfinished local preparation,
immutable submitted originals and exact outcomes across interrupted storage and
network replies.

## Business behavior

A creation belongs to one execution plan. The canonical one-handover-per-plan
rule remains authoritative, including approved handovers. A pre-existing record
does not become proof that a new submission created it, and a submitted creation
cannot silently become another logical creation. Independent eligible plans keep
independent preparation and submission identities.

An existing handover keeps its frozen checklist keys, labels, required flags,
results and notes. Editing today's active template changes creation choices; it
does not replace the checklist of an older handover. The raw form also retains
customer notes, internal notes, acknowledgment text, commercial/material review
text and handover/warranty dates. Blank date fields keep the existing saved dates.
Effective warranty start/end ordering is checked after applying that rule.

Approval still requires canonical project readiness, the permitted execution
plan status, all required checklist results and the existing review requirements.
Its exact receipt proves both effects: the handover becomes approved at its next
version, and its plan becomes handed over at the plan's next version. Create and
save receipts preserve the plan version. These commands do not manufacture a
customer signature, payment or acceptance beyond the canonical physical record.

The context, commit and read-only original-receipt RPCs keep the canonical
mutation and immutable receipt in one transaction. Current actor, company,
project, plan, checklist, source generation and action authority are rechecked
under the established organization-first lock order. A lookup uses the original
submission UUID, action, target and raw values. A missing receipt never invokes
the writer. Current read access can recover an exact committed original after
write revocation or privileged removal of a draft.

## Scoped authority and retained interaction

The `operation-handover-workspaces:<projectId>` module supplies complete current
project read authority. The minimal `operation-handover-projects` directory
supplies project labels and identities for navigation only. It does not grant
handover or broader Projects access. Directory pagination and current membership
are checked independently; each selected project obtains its own scoped source.

Unscoped creation opens the project chooser. Project-only creation opens that
project's plan picker. A retained creation requires an exact selected plan.
Duplicate, extra or conflicting route parameters and fragments cannot select a
different source. Saved record routes retain their exact handover identity.

The two native channels pin owner, bridge and workspace generation and clone
their request before entering serialized storage. Source review is explicit and
updates the selected plan or handover only. Neighboring unfinished forms keep
their prior source, readiness, checklist and raw values. A changed source is
displayed for review before another submission can be authorized. Acknowledged
originals, current raw preparation and archived history remain separate.

Cancellation requires native proof that dispatch never started and retains the
same cancellation identity after a lost reply. An unknown network outcome stays
held until an exact original receipt is recovered. Generic preparation, sync,
removal and history cleanup cannot rewrite or replay a retained original.

## Earlier handover evidence

Typed originals use the `operation_handover` protected family. Older menu-bound
creation and record entries use distinct `legacy_handover_creation` and
`legacy_handover_record` evidence. They expose only provable stored inputs and
acknowledgments; the reader does not invent a new typed receipt, target, write
permission, cancellation or queue identity.

Older global `LocalWork` handover commands lack original menu provenance. Their
payload and token must remain held against replacement, removal and delivery.
They participate in conflict checks, including rechecking evidence inside the
storage transaction after an intervening wait. A current scoped source can
authorize read-only inspection of a provable handover; ambiguous provenance
cannot be presented as a verified cross-workspace original.

## Verification

The material request parent `d7f4900` passed all seven required CI workflows.
Its Foundation run passed 5,717 tests, 42 browser scenarios and eight recovery
scenarios, while Android builds, native tests, lint, unsigned packaging and
isolated emulator storage/upgrade checks also passed. Production signing was
skipped. The following evidence applies to the later handover source locally;
its exact-source CI must pass independently.

- The combined local unit run passed **5,908 tests**, with **33 configured
  skips**, across 452 files. Skipped database suites are not executed coverage;
  the separate disposable PostgreSQL run supplies database evidence.
- **105 focused UI cases** passed across ten suites. The dedicated packaged
  handover scenario passed online and offline, exercising raw reload, independent
  plans, lost save/submit/cancel/receipt replies, selected source and template
  review, frozen checklists, blank dates, exact approval results, protected
  evidence and read revocation.
- **288 combined API, bridge, scoped-source, directory and legacy cases** passed
  before the cumulative application run. These suite counts overlap and must
  not be added together.
- The complete canonical database regression chain and genuinely generated RPC
  catalog passed. All **28 handover behavior groups** passed, including **41
  competing-session cases**: 36 observed lock waits and five safe inverse-lock
  guards. Rollback, duplicate identities, old-writer races, current permissions,
  checklist/template changes, project readiness and two-record approval effects
  were exercised in disposable PostgreSQL.
- Full repository format, lint and TypeScript checks and all three production application
  builds passed. The first build invocation encountered a concurrent local
  dependency-metadata write; the subsequent sequential application builds used
  the same installed dependencies and all passed.
- **451 pure native cases** passed: 56 new handover cases and 395 prior
  regressions. The actual Kotlin compiler processed 48 production and 42
  test/fixture sources, followed by compilation of the final focused edits.
- **Four new Android SQLite scenarios compiled only** in the local harness.
  They cover reopened originals, atomic queue/cancellation/receipt behavior,
  stale generation refusal and global legacy fingerprint rechecks after waits.
  Complete MainActivity and WorkspaceActivity compilation and Android storage
  execution remain exact-source CI gates.
- All **59 native support, lease, offline and release checks** passed after the
  final native overlay. Client checks passed across 129 browser JavaScript files
  and 218 shared/provider files. Credential scanning passed across 8,129 source
  and build artifact text files.
- The **complete packaged application suite passed online and offline**,
  including the new handover and request scenarios and all prior retained
  workflows, protected recovery, quotations, project work, navigation and
  simulated messaging. Browser transport is synthetic; these scenarios use the
  actual bundled React application.

Published handover commit `66df6cf` subsequently passed all seven required
workflows. Foundation passed 5,941 unit/integration tests across 452 files,
42 browser scenarios, eight recovery scenarios and the dependency audit.
[APK CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51425265981)
passed full native JVM tests, Activity/AndroidX/SDK compilation, lint, debug
verification, unsigned release APK/bundle checks and offline signing-input
preparation. Production signing and signed-release verification were skipped.
[Hybrid CI](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51425265996)
passed the packaged suite and isolated emulator storage/upgrade checks. The
compiled-only local SQLite cases remain distinct from those executed CI gates;
this evidence does not establish a physical production-signer upgrade.

## Remaining limits

Sources and template catalogs are bounded at 250 entries, checklist bodies at
100 items, and submitted command bodies at 14,000 UTF-8 bytes. Oversized or
incomplete contexts stay non-writable. Protected recovery still requires proven
owner lineage and indexes and retains the existing 64-generation interlock bound.
Unprovable global legacy provenance is not reconstructed.

Complete normalized domain storage, remaining module feeds and other execution,
agreement, team and administration actions remain separate migration work.
Physical-device interruption, low-storage, long-history, performance and
production-signer retained-data upgrade gates remain required. Debug, isolated
validation and unsigned artifacts do not establish a production-signed upgrade.
