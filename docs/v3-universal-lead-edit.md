# Staging lead edit and exact receipt contract

This stage adds a fixed server submission boundary for editing an existing lead's `name`, `phone`, `location`, and `notes`. It calls the existing `crm_save` writer. It does not add a second lead writer, a create operation, a workspace write grant, or an automatic sync worker. The current universal lead workspace remains read-only.

## Why the existing endpoint is insufficient

The existing `/api/mobile/sync` lead editor accepts an optimistic record version and invokes `crm_save`. It returns `{saved:true}`. It also accepts equal current field values before checking the submitted version. Equal state does not prove that one particular retained submission committed. The generic `/api/mobile/editor` lead record lane has no lead-specific receipt operation and rejects a supplied submission ID. Quick lead creation also has no canonical submission receipt.

The new wrapper supplies the missing durable submission identity around the same canonical writer. It does not reinterpret an old acknowledgement or duplicate-check result as a receipt.

## Fixed request and response

The two POST routes are:

- `/api/universal/leads/edit/commit`
- `/api/universal/leads/edit/receipt`

Both accept the same strict request:

```json
{
  "version": 1,
  "original": {
    "scope": {
      "userId": "11111111-1111-4111-8111-111111111111",
      "organizationId": "22222222-2222-4222-8222-222222222222"
    },
    "id": "44444444-4444-4444-8444-444444444444",
    "operation": "lead_edit",
    "body": "{\"leadId\":\"33333333-3333-4333-8333-333333333333\",\"baseVersion\":7,\"fields\":{\"name\":\"  Retained name  \",\"phone\":\"+91 90000 00000\",\"location\":\"Chennai\",\"notes\":\"Original note\"}}"
  }
}
```

`original.id` is the submission identity, distinct from the lead identity. The original body is serialized once and retained unchanged. PostgreSQL stores the exact text and compares its UTF-8 bytes, including JSON key order, whitespace, escape spelling, and raw field strings. The database rejects duplicate object keys and extra fields. It does not trim the retained strings or rebuild the original from current lead state.

The SQL-owned confirmed response includes that stored original and a receipt:

```json
{
  "version": 1,
  "outcome": "confirmed",
  "original": {
    "scope": {},
    "id": "...",
    "operation": "lead_edit",
    "body": "..."
  },
  "receipt": {
    "operation": "lead_edit",
    "submissionId": "44444444-4444-4444-8444-444444444444",
    "leadId": "33333333-3333-4333-8333-333333333333",
    "baseVersion": 7,
    "committedVersion": 8
  }
}
```

The shortened `original` above is illustrative; a real confirmed response must contain the entire validated original. The HTTP adapter checks the SQL response against the caller's exact original. It returns the database's retained original rather than replacing it with a request echo.

A receipt lookup that finds no committed receipt returns `{version:1,outcome:"unknown",original,receipt:null}`. Absence may mean the first transaction is still in flight. It never proves non-commit and must never enable automatic replay. Timeouts, non-200 responses, malformed receipts, changed originals, permission failures, and provider errors also supply no proof of non-commit.

The request limit is 65,536 UTF-8 bytes, the retained body limit is 32,768 bytes, and the response limit is 131,072 bytes. The four raw strings are bounded by Unicode scalar count: name 1–120 with a non-space character, phone 3–32, location 0–200, and notes 0–2,000. NUL and unpaired UTF-16 surrogates are invalid PostgreSQL text. Base versions range from 1 through 2,147,483,646. Canonical `crm_save` and database constraints still decide whether a business edit is valid.

## Transaction and recovery guarantees

`public.universal_lead_edit_commit(p_org uuid, p_submission uuid, p_original text)` uses the canonical organization-first lock order, then locks the exact lead. It repeats current authorization after waiting. The private receipt primary key is `(organization_id, actor_id, submission_id)`.

An identical accepted submission returns its immutable receipt. Reusing that key with another serialized original fails with a conflict. Different submissions against the same base version cannot both succeed. A new submission whose fields happen to equal current state still needs the canonical versioned transaction and a new receipt; field equality is not an acknowledgement.

The wrapper calls `crm_save` once for a new valid submission. It verifies the returned lead identity, the expected version increment, and all four persisted raw strings. It repeats current authority checks, then completes the private receipt in the same transaction. A failed writer, result mismatch, receipt update, deferred constraint, or final transaction commit rolls back the business edit and receipt together. A server commit followed by response loss remains an unknown client outcome until exact receipt recovery succeeds.

`public.universal_lead_edit_receipt_read` is `STABLE` and works in a read-only transaction. It does not lock a receipt row, reserve an ID, insert a placeholder, call `crm_save`, or compare current field equality. It returns only the originating actor's exact retained receipt under current read access. Subsequent accepted lead versions do not rewrite an earlier receipt.

## Authorization and staging boundaries

The HTTP routes require provider-verified bearer authentication, the existing browser-origin policy, current organization membership, the general universal staging switch and organization allowlist, and two additional write-lane settings:

- `BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ENABLED=true`
- `BUSINESS_OS_UNIVERSAL_LEAD_EDIT_ORGANIZATION_IDS`, containing explicitly reviewed disposable organization UUIDs.

The database independently requires an enabled, unexpired row in the private `universal_staging_lead_edit_scopes` table. The migration enrolls no organization. Authenticated clients cannot read or change that table or the receipt table; both have forced RLS and explicit privilege revocation. Read-only lead workspace enrollment does not enable this writer.

Every commit requires canonical `crm_save` authority: active actor/membership, CRM entitlement, organization-wide `lead.view` and `lead.manage`, and the exact current lead's authorized active branch. The current canonical writer does not accept branch-only lead permissions; this wrapper preserves that limitation instead of flattening branch grants. It cannot create a lead, change its branch/assignee, or submit another CRM operation.

Receipt recovery requires current canonical read authority for that lead. Losing write permission prevents another commit but does not by itself prevent read-only receipt recovery. Losing read access, membership, active profile, CRM entitlement, current branch access, or staging enrollment leaves the retained original held. Archived leads may still support authorized receipt reads. A permanently deleted lead is unavailable, but its private accepted submission identity remains retained: recreating the same lead UUID cannot make the original execute again. An existing-organization DELETE guard prevents individual receipt deletion, including by an ordinary database-owner statement. The existing explicit owner-only tenant reset and whole-organization removal are the cleanup boundaries. The actor foreign key does not cascade, matching existing receipt families; actor removal cannot silently erase an accepted identity. This stage does not introduce an automatic receipt-retention purge.

The writer requires read-committed transaction isolation. It rechecks authorization after canonical lock waits and after the writer returns. It refuses transactions that cross a scheduled entitlement transition and checks enrollment expiry using database wall time. These are transaction authorization checks, not a persisted offline lease. No claim is made that an HTTP request can be atomically canceled after the database has already committed.

## Verification and remaining integration

The focused suites are:

```sh
node node_modules/vitest/vitest.mjs run --config vitest.config.ts \
  packages/core/src/universal-lead-edit.test.ts \
  apps/business-app/src/app/api/universal/leads/edit/route.test.ts

node packages/database/scripts/test-universal-lead-edit.mjs
```

The PostgreSQL script requires the existing isolated loopback database guard, creates a new database, applies canonical migrations and repeatable seeds, and removes its disposable database afterward. It exercises actual authenticated roles, permission changes, private-table access denial, concurrent connections, uncommitted receipt visibility, conflicting submissions, and injected transaction failures. It is not evidence of a deployed Supabase project, a verified provider session, physical SQLCipher storage, or production mobile sync.

The focused core and HTTP suites passed 84 tests. The isolated PostgreSQL 17.7 run passed 18 proof groups, including canonical lead deletion followed by same-UUID/base-version recreation, retirement during receipt storage, and the existing owner reset executed inside a rolled-back disposable transaction. Existing authority dependency locks serialize actor suspension after an in-flight accepted edit; the suite verifies that ordering rather than claiming an uncommitted suspension has already revoked the writer. The canonical database verifier now invokes this new proof with its existing initialization-only recursion guard.

## Fixed client adapter

`LeadEditTransport` implements the existing canonical outbox transport. It sends only the fixed commit or receipt route, with provider bearer authentication and cookies omitted. It captures the exact original before asynchronous work, accepts only the first durable sending claim, and never dispatches an entry already marked unknown. A per-instance attempt guard supplements the existing SQLite claim transaction; the database outbox remains the authority across instances and process restarts.

The adapter keeps account and foreground lifecycle observation active through its public asynchronous return, including the final response-validation microtask. It enforces a 20-second request deadline even when an underlying adapter ignores abort. HTTP errors, account/background transitions, malformed or mismatched receipts, and missing receipts remain unknown. A confirmed result must match the retained actor, organization, submission, lead, base version and exact original text. Receipt serialization uses stable field order without reserializing the original body.

The client suites passed **47 tests**: 41 transport cases and six integrations using the real SQLite store and existing sync worker with synthetic HTTP responses. The integration cases cover reopening after response loss, absent receipts, late responses after workspace close, session retirement after a local SQL update but before commit, wrong-original responses, and competing connections with independent adapters. Independent review also reproduced and then closed the final-return race across account/background/resume transitions. These tests do not establish hosted provider authenticity or physical SQLCipher behavior.

```sh
node node_modules/vitest/vitest.mjs run --config apps/universal/vitest.config.ts \
  src/auth/lead-edit-transport.test.ts \
  src/auth/lead-edit-outbox-integration.test.mjs
```

The live client lane still needs a reviewed server-issued edit/draft/recovery capability, durable immutable outbox admission under that capability, and explicit submission UX. None of those permissions are inferred from the existing lead directory or its read-only snapshot grant. No live workspace or UI has been connected by this stage.
