# Staging lead creation contract

This slice adds a distinct `lead_create` contract around the existing `crm_save` create transaction. It does not change `lead_edit`, install a second queue, enable any tenant, or claim the universal create UI is complete. The initial target is an unassigned lead with a null branch, using the existing construction or interior intake rules.

## Shared intake and exact original

`@business-os/core/lead-intake` contains the existing quick-add input schema, business validation, requirement-field filtering and canonical mapper. The retained Next quick-add action imports those helpers while keeping its existing authorization, company-industry lookup, source/stage checks, contact preflight and writer. Its existing paginated requirement search is unchanged; the new staging lane uses a complete bounded catalog.

The universal raw capture is deliberately distinct from the submitted payload. `LeadIntakeRawCapture` retains the contact strings, service/source/stage selections, both construction and interior subforms, and custom-answer strings. Incomplete input can be saved locally. Switching service must not erase the other subform. The raw image has a 65,536-byte JSON budget and at most 100 custom answers.

At an explicit submit action, `prepareRawUniversalLeadCreate(raw, catalog)` applies the existing custom-answer conversion and intake mapper once. Custom strings are trimmed for preparation, empty answers omitted, numeric answers converted with `Number`, and boolean answers converted by the existing `answer === 'yes'` rule. The durable raw capture is not modified. `prepareUniversalLeadCreate` remains available for already typed intake input.

The resulting immutable `original.body` is a complete, flat canonical CRM create payload. It has no caller-selected lead ID, existing-record version or assignee. It fixes `branch_id:null` and the existing quick-add defaults. JSON whitespace, property order and escape spelling in that accepted string are retained. The portable parser rejects duplicate decoded object keys at every depth, including nested address/requirements, and rejects unsupported PostgreSQL strings. The SQL boundary independently rejects duplicate keys in every supported object and validates the closed create shape before calling the canonical writer.

Never reconstruct a queued body from a current row, a later catalog, or the raw draft. A draft ID, submission ID and generated lead ID have different meanings.

## Finite admission

Fixed endpoint: `GET /api/universal/leads/create/admission`.

All requests contain `organizationId`, `requestId` and `purpose`. The two capture purposes also require `draftId`; directory purposes reject that parameter.

| Purpose             | Current canonical eligibility                | Exact capability                                             | Response data                                    |
| ------------------- | -------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------ |
| `command`           | Organization `lead.create`, `lead.view`, CRM | Capture-scoped `draft:read`, `draft:write`, `command:create` | Complete intake catalog and exact capture target |
| `receipt-recovery`  | Organization `lead.view`, CRM                | Capture-scoped `receipt:read`                                | No catalog or raw draft                          |
| `draft-directory`   | Organization `lead.create`, `lead.view`, CRM | Organization-scoped `draft:discover`                         | No target or catalog                             |
| `receipt-directory` | Organization `lead.view`, CRM                | Organization-scoped `receipt:discover`                       | No target or catalog                             |

Directory authority permits bounded local identifier discovery only. It cannot expose draft fields, immutable originals or receipts, submit a command, or open a discovered capture without a separate fresh capture-specific proof. Receipt discovery is for attempted historical submissions, not queued dispatch.

Every response binds the exact user/organization, request ID, purpose, nested read-v2 authority, create enrollment generation, configuration epoch and explicit capabilities. Capture targets contain only `draftId`, `branchId:null` and `assignedTo:null`. Directory proofs have no `target` property. Their catalog is null. The exported `universalLeadCreateExpected` and `universalLeadCreateOrigin` helpers refuse directory proofs.

Admission is capped at 300 seconds and expires no later than either the original read authority or the private create review deadline. The HTTP handler checks verified bearer identity, current canonical context and SQL proof before and after the observation, rejects changed identity or an earlier subsequent deadline, and returns the first observation without extending it. Branch-scoped grants are not flattened into organization authority.

The response is a current authenticated observation, not a persisted issuer ticket. Across separate requests the server does not attest that a client actually obtained an earlier handle or that a client-supplied timestamp proves issuance. A future client composition must keep the original installed read owner, exact captured child, foreground lifecycle, monotonic deadline and retirement guards. Cached JSON cannot reopen that authority.

## Complete bounded catalog

The SQL catalog contains only active assigned construction/interior services, active non-Propulse sources, active open stages, and all active requirement fields relevant to those selected industries or to the whole organization. Services are deterministically selected per canonical service key. Arrays are sorted, IDs and requirement keys are unique, and the portable decoder checks each correlation.

There are at most 100 sources, 100 stages and 100 requirement definitions. The catalog is bounded to 196,608 serialized UTF-8 bytes; the admission is bounded to 262,144 bytes. Missing required service/source/stage configuration or overflow fails closed. It never returns a first page labelled complete. Existing built-in versus custom-field validation is preserved, including configured field types, choices and required answers.

The separate retained configuration epoch covers source, stage and requirement-definition insert/update/delete, organization creation, and dependency truncation. Extra changes are queued before calling the existing canonical tenant/global collector. They are drained only after that exact canonical parent has been updated. No independent flusher or extra-before-parent lock is introduced. Relevant own-transaction pending authority/configuration refuses admission.

## Fixed delivery and receipt lookup

Endpoints:

- `POST /api/universal/leads/create/commit`
- `POST /api/universal/leads/create/receipt`

Both use the strict version-1 envelope:

```ts
{
  version: 1,
  original: {
    scope: { userId, organizationId },
    id: submissionId,
    operation: 'lead_create',
    body: exactCanonicalPayloadText
  },
  origin: {
    kind: 'lead-create-v1', draftId, branchId: null,
    readFingerprint, authorityFingerprint, authorizationEpoch,
    catalogEpoch, enrollmentGeneration
  },
  expected: {
    purpose: 'command' | 'receipt-recovery',
    readFingerprint, authorityFingerprint, authorizationEpoch,
    catalogEpoch, enrollmentGeneration
  }
}
```

The origin is immutable submission metadata. `expected` is the fresh current purpose-specific correlation. A command requires the exact current command origin. Fresh receipt recovery may cross authorization, catalog or create-enrollment changes, while retaining the entire historical origin and original unchanged. Recovery never grants queued old-origin dispatch or raw draft access.

The actual UTF-8 request is limited to 131,072 bytes, original text to 65,536 bytes, and response to 262,144 bytes. Requests require JSON and absent/identity content encoding. Error bodies are generic. Every failure, timeout or missing receipt remains unknown; the adapter supplies no non-commit proof or automatic resend.

A confirmed SQL result contains the retained original, retained origin and:

```ts
{
  operation: 'lead_create', submissionId, draftId,
  leadId, leadNumber, committedVersion: 1
}
```

`leadId` and `leadNumber` come from the canonical writer. They cannot be inferred from contact matches or current state. Receipt lookup is STABLE, read-only and never calls commit. Absence becomes `outcome:'unknown', receipt:null`.

## Transaction and identity lifetime

The wrapper retains the canonical organization lock order before its receipt row and `crm_save` call. Current admission is rechecked after waiting. The writer and receipt completion share one transaction. Exact-body/origin conflicts reject; an accepted repeated submission returns its existing receipt without another lead or activity.

The post-writer guard compares current canonical context, read/create enrollment, existing company markers, read-v2 actor/organization/catalog markers and the intake configuration epoch. It rejects pending authority/configuration changes. This private comparison permits this transaction's ordinary lead/feed pending work; it does not weaken public snapshot rules, flush a collector or manufacture a projection grant. The first server deadline remains the bound through the writer and receipt completion.

The wrapper preserves the existing quick-add contact preflight. That check precedes the organization lock and is **not contact uniqueness**: distinct submissions that both pass preflight concurrently can each create a distinct lead, matching the existing canonical behavior. Submission idempotency is separate and writes only once for the same actor/organization/submission. No phone/email unique index or silent merge is added.

Accepted receipt identity belongs to organization, actor and submission. It has no cascading lead foreign key. Canonical lead deletion leaves the receipt intact and cannot make an accepted submission executable again. Receipt rows are complete-once and individual deletion is rejected while their organization exists. Only the existing explicitly guarded owner test-reset flow or parent-organization deletion can remove them. Retained authority/configuration epochs are outside that reset inventory.

The implementation rechecks observable concurrent changes before and after canonical work. It does not claim that every actor/catalog change is locked through a global linearization point. A post-write HTTP identity change may suppress the reply after the database committed; that remains an unknown outcome requiring read-only recovery.

## Staging configuration and validation

The existing universal staging environment and organization allowlist are mandatory, together with:

- `BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ENABLED=true`
- `BUSINESS_OS_UNIVERSAL_LEAD_CREATE_ORGANIZATION_IDS`: unique reviewed organization UUIDs, at most 100.
- Current private read enrollment.
- Current private `universal_staging_lead_create_scopes` enrollment, enabled with a finite `reviewed_until`.

The migration creates an empty create-enrollment table. No tenant, user, provider session or production database is configured by this change.

`packages/database/scripts/test-universal-lead-create.mjs` creates its own new loopback database, applies the real migrations and repeatable seeds, checks the shared portable decoder against actual SQL, and exercises idempotency, contact concurrency, catalog completeness, authorization/configuration ABA, revocation waits, receipt lifetime, deadline and rollback. `verify.mjs` invokes it once inside the existing non-initialization guard. The retained Next action and HTTP boundaries have focused behavior tests. Exact observed test results and source fingerprints belong in the accompanying validation artifact; this document does not substitute for hosted, client/store/UI, process-death or native-device acceptance.
