# Shared project-gate workspace

The universal application now composes the exact-project staging admission,
encrypted local draft store, immutable outbox and canonical gate receipt into one
shared React Native screen. This is an explicitly enrolled development workflow.
It does not enable production enrollment, supply a complete project workspace or
establish long-lived offline authorization.

The server and database contract remains
[v3-universal-project-gate.md](v3-universal-project-gate.md). The retained existing
lead workflow and this project workflow use the same installed workspace owner,
connection, serialized persistence queue, command registry and `SyncWorker`.

## Opening a project

The sign-in screen can explicitly load a bounded list of reviewed projects for
the selected organization. The picker contains transient names, codes and IDs,
with a maximum of 50 choices. It is not a complete directory, a persisted
projection or a permission grant. Selecting a project obtains a fresh exact
header admission before installing that workspace.

Only the admitted project header is readable. Its capabilities do not authorize
generic project records, lead records, calculations, settings, exports or
attachments. Canonical assigned watchmen and site managers need no unrelated CRM
read permission for this path. Home and the module catalog recognize this narrow
project owner without weakening the storage checks behind individual actions.

`workspace-read-owner.ts` holds the shared session owner used by both the lead
and project admission transports. A new accepted owner retires the previous
owner. Backgrounding, account or organization changes, deadline expiry and store
replacement retire captured handles permanently. Returning to the foreground
does not reactivate them.

## One capture, one submission

An explicit new entry has a local draft ID distinct from its submission ID. The
form retains the raw `kind`, `description` and `notes` values, including incomplete
input. The available entry kinds are labour, curing, material delivery, security
round and visitor. Submission applies the canonical field and payload limits.

A fresh command-purpose child is bound to the installed header, exact project,
project incarnation, authorization epoch and enrollment generation. It must be
current at local reads, saves, enqueue, delivery, response consumption and the
public asynchronous return. Later observations cannot extend the original
parent's finite deadline. Backward observations or shorter fresh parent
deadlines retire that parent.

Enqueue uses one existing persistence transaction to retain all of:

- The immutable command original and its raw serialized body.
- The exact draft-to-submission binding and origin.
- An authenticated submission pointer on the unchanged raw draft.

This advances the raw draft revision from `n` to `n+1`. The submitted form
remounts against that linked revision. The local gate envelope is a closed v3
variant; existing lead v1/v2 envelopes keep their separate rules. Gate
confirmation never invokes existing-lead completion or baseline seeding.

Reopening the same capture retrieves its retained submission ID. A binding-only
loss while the authenticated pointer remains is rejected; it cannot silently
assign another ID. This is not proof against coherent rollback or deletion of
all related local state. A genuinely new capture receives distinct draft and
submission IDs.

## Offline work and uncertainty

With current finite authority, a valid entry can be durably queued offline.
Opening a screen, returning online or checking an uncertain receipt never
automatically sends a command. Explicit send targets one retained original
through the existing worker. A queued original can be cancelled locally before
it is attempted.

After an attempt, a lost response, timeout, retirement or malformed response
remains uncertain. Recovery obtains a fresh receipt-only child and invokes only
the fixed receipt reader. An unknown receipt is not evidence of non-commit and
does not enable resend. Confirmation must match the exact original, target and
incarnation before the local receipt changes.

The immutable local and HTTP originals retain their serialized text. The
canonical gate SQL receipt binds decoded raw field strings; it does not attest
JSON member order, insignificant whitespace or escape spelling. Project
deletion or an incarnation rollover holds old receipts rather than accepting
them against a new project identity.

## Saved drafts and failed input

Saved-draft discovery uses a fresh command-purpose child and the existing keyset
query. Each page returns/decrypts at most 64 active rows and exposes only matching
draft IDs. Underlying index traversal can skip tombstones, so this is a
page/payload bound rather than a hard execution-time bound. Listing an ID neither
installs draft access nor authorizes dispatch. Receipt-only access cannot list or
edit drafts.

The shared `useDraft` hook omits confirmed-record lookup only for an exact
matching project-gate draft handle, module and ID. Existing fixture and lead
paths retain their behavior. Concurrent saves use the same revision checks and
failed-input barrier as other drafts.

The per-store controller remembers the current editor. Navigating away and back
can therefore reach the same explicit failed-input recovery controls. If the
command child has retired while the parent remains current, raw fields remain
hidden, and the user can still discard that handle's own failed input. A
different handle cannot clear its barrier or accidentally acknowledge another
save.

## Evidence and limits

Validation covers real disk-backed SQLite, encrypted Chromium IndexedDB, the
actual React route/controller/transports/worker with synthetic HTTP, strict
portable/server contracts and disposable PostgreSQL. Source fingerprints bind
each report to its tested inputs. The source-level tests include response races,
scope changes, deadline retirement, queue reopening, pointer loss, receipt-only
recovery and failed-input remounts.

Browser payload encryption leaves indexed metadata queryable and authenticated;
it does not protect against malicious JavaScript already executing in the same
origin. Native SQLCipher and secure-storage recovery require separate compiled
runtime evidence. Local tests and JavaScript exports do not establish hosted
enrollment, live provider behavior, production delivery, physical-device
acceptance or complete project/module parity.

Persisted drafts are durable, but these live admission handles are not persisted
offline authorization. Restarting or crossing their deadline requires a fresh
online admission. The broader offline requirement in the migration brief remains
open until that authority boundary and the remaining business workflows are
implemented and accepted.
