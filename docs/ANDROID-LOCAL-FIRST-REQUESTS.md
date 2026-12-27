# Retained material issue requests

This continuation of PR #748 builds on recovery commit `176367b`. It supplies the
existing material request create, submit, approve, reject and cancel workflow
with retained raw preparation, original receipts and explicit recovery. It does
not approve stock issue, project closure or physical handover.

## Commands and preserved originals

Each creation preparation has an independent local UUID. Submit, approve, reject
and cancel retain the canonical request identity. Approval stores the complete
current total approved quantity for every item; quantities are not interpreted
as additional increments. Unfinished reasons, quantities and selections survive
navigation and interrupted storage. The shared hosted and bundled forms preserve
the existing website fields and canonical status transitions.

Dedicated context, commit and original-receipt RPCs retain
`operations_issue_request` as the canonical writer. The canonical mutation and
exact original receipt commit atomically. Current company, actor, project,
complete items, catalog choices, permission and source generations are checked
under the existing organization-first lock order. Separate request record
generations prevent an unrelated request mutation from invalidating another
record's unchanged source. Independent creations remain independent.

Receipt lookup is read-only and binds the exact action, project, target, raw
values and submission UUID. It never reserves an identity or resends a mutation.
Current read access can recover a committed original after write access is lost
or the canonical request is removed. A failed, malformed or lost response leaves
the original held. Source review updates only the explicitly selected form;
neighboring forms retain their original source and unfinished inputs.

## Native authority and storage

The current `operation-request-workspaces:<projectId>` module is the complete
project-scoped read authority. Native verifies owner, company, project, module,
content version, current lease, session and workspace generation. It pins that
module stamp for source review, cancellation and original-receipt reconciliation,
and checks current authority again around network and storage effects.

The minimal `operation-request-projects` module returns only authorized project
identities and labels for navigation. It uses the existing scoped choices RPC,
pages until completion, rejects duplicates/ambiguous pages and independently
rechecks membership. It requires material-request and execution read access,
not mutation access. A project directory grants no request edit authority.
Existing retained originals remain readable under their independent request
module when the chooser or broader Projects/Operations screen is unavailable.
Resume and grant-denial handling closes stale controls while preserving bytes.

Native storage indexes each operation/local-record source independently. Immutable
submitted originals, current raw preparations, exact acknowledgments and archived
history remain separate. Only native proof of no dispatch permits cancellation.
Cancellation retries retain the original cancellation request identity. Older
unresolved requests participate in cross-workspace and same-request action
interlocks. Refreshing sources never rewrites a submitted original.

Typed `operation_request` protected originals expose their exact captured source,
choices, raw values, submission and receipt history under current read authority.
Provable older `OperationCreation` entries use the separate
`legacy_request_creation` evidence shape. Stored old inputs and acknowledgments
stay read-only; no target, receipt, cancellation, restore or requeue permission is
invented. Unknown provenance remains held. Generic save, submit, sync, removal
and history cleanup cannot replace these originals.

## Verified evidence and remaining gates

- The full local unit run passed **5,685 tests**, with **32 configured skips**.
- The canonical migration chain and genuinely generated RPC types passed.
- **23 request behavior groups** passed, including **33 competing-session
  exercises**: 31 observed blocking lock waits and two fail-fast inverted-lock
  cases. Rollback, duplicate identity, exact receipts, source/permission changes,
  independent creations and issued-quantity approval were exercised.
- **94 focused UI tests** and the dedicated request browser scenario passed in
  both online and offline modes.
- **124 module/source/directory tests** passed, including restricted navigation,
  scoped read access, revoked authority and incomplete project choices.
- **395 pure native cases** passed: 46 new request cases and 349 existing
  regressions. The compiler processed 41 production and 34 test/fixture sources.
- Repository-wide format, lint and TypeScript checks and all three production
  application builds passed. All 59 native support/lease/offline/release checks
  also passed after the final native overlay.
- The complete packaged browser run passed online and offline, including the
  request scenario, prior retained workflows, protected-original recovery,
  navigation and simulated messaging. The client bundle scan passed across 128
  browser JavaScript files and 217 shared/provider files.
- The credential scan passed across 8,083 source and build artifact text files.
- **Three Android request SQLite cases compiled only** in the local harness.
  MainActivity is outside that harness; complete Activity/AndroidX compilation,
  APK assembly and Android SQLite execution require exact-source CI.

These counts are separate suites, not additive totals. The cumulative browser
harness initially referenced an out-of-scope shell variable at its new scenario
call. The call now passes the existing fixture shell explicitly. The subsequent
complete cumulative run passed; the earlier failed attempt is not included in
passing evidence.

All seven workflows passed at prior recovery commit
[`176367b`](https://github.com/rravidce-propulsebussiness/interior-business-os/commit/176367bde3203bcf833ee33c4f4c9b7068aecb46).
[Foundation](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51416315550)
passed 5,477 unit/integration tests in 422 files, 42 browser scenarios and eight
recovery scenarios. Configured browser skips remain unexecuted.
[Hybrid](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51416315549)
passed packaged online/offline screens and isolated emulator storage/upgrade.
[APK](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51416315451)
passed native tests/build/lint, debug signature/alignment and unsigned package
checks. Production signing and signed-release verification were skipped. The
later request source requires its own cumulative workflows.

## Explicit limits

Request contexts hold at most 250 sources, 250 entries per choice inventory and
100 request items. The minimal chooser is also bounded at 250 projects. Oversized,
malformed or incomplete sources remain non-writable instead of being silently
truncated. Protected recovery requires proven indexed owner lineage and retains
the existing 64-generation interlock bound. Complete normalized domain storage,
remaining module feeds and other operation families remain unfinished.

Physical-device force-stop/relaunch, interrupted media, low storage, owner changes,
long histories, performance and retained-data upgrades from released applications
remain release gates. The existing production signer, application IDs and
certificate continuity must be verified before producing the production APK.
Debug and unsigned artifacts do not satisfy that gate.

## Exact-source CI

Published material request commit `d7f4900` passed all seven required workflows.
Foundation passed 5,717 tests across 437 files, 42 browser scenarios and eight
recovery scenarios; its dependency audit passed. Native unit tests, full Android
builds and lint, unsigned packages and isolated emulator storage/upgrade checks
passed on the same commit. Production signing and signed release verification
were skipped. Physical-device and permanent-signer retained-data upgrade gates
remain required; this CI result does not cover later handover changes.
