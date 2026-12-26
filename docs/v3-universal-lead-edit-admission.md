# Scoped staging lead edit admission

This stage adds a fresh server observation for editing **one existing lead**. It does not open an editable workspace, publish a production tenant, enqueue a command, or change the existing receipt writer. The authenticated client still needs a current parent read admission, a foreground/session boundary and an immutable command owner before any later integration can use the capability.

## Fixed contract

The endpoint is `GET /api/universal/leads/edit/admission` with exactly `organizationId`, `leadId`, `requestId` and `purpose`. Purpose is either `command` or `receipt-recovery`. The request contains no business mutation or retained command body.

The endpoint invokes only:

```sql
public.universal_lead_edit_admission(
  p_org uuid,
  p_lead uuid,
  p_purpose text
) returns jsonb
```

The portable contract lives in `packages/core/src/universal-lead-edit-admission.ts`. The server wrapper is `apps/business-app/src/lib/universal-lead-edit-admission.ts`; the database implementation is migration `20261225040000_universal_lead_edit_admission.sql`.

Both responses contain a scope, purpose, original observation/deadline, an exact current target (`leadId`, nullable `branchId`, `currentVersion`, `lifecycle`), the original read-v2 authority, a separate edit fingerprint, and the private edit enrollment's generation and review deadline. The HTTP response also echoes the request identity. The parser rejects unknown fields and widened capabilities.

| Purpose            | Explicit capability                                                                                        | Baseline                                                          | Current requirements                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `command`          | `draft:read`, `draft:write`, `command:create`, for the exact lead/branch/base version and four field names | Exact `{leadId, baseVersion, fields:{name,phone,location,notes}}` | Current canonical organization-wide `lead.view` and `lead.manage`, CRM entitlement, membership, active authorized branch, existing non-archived lead, supported current version and field sizes |
| `receipt-recovery` | `receipt:read` for the exact lead/branch                                                                   | `null`                                                            | Current canonical `lead.view`, CRM entitlement, membership and the exact existing authorized lead/branch                                                                                        |

The command capability contains no `draft:recover`. It does not grant draft access across an edit-enrollment incarnation. The receipt capability has no base-version restriction: an immutable original can refer to an older version than the lead currently has. Recovery can remain available after `lead.manage` is removed, or after the current lead becomes archived. It contains neither draft rights nor a right to submit.

The nested read-v2 authority remains the same organization-wide, read-only `lead-root-v1` capability. Adding an edit capability does not replace the shared store's read fingerprint or extend authority to unrelated records, modules, settings, exports or commands.

## Authorization and staging gates

SQL reuses `public.universal_lead_read_v2_authority` for the reviewed authorization guard tuple, complete canonical organization context, scheduled entitlement boundary, private read staging enrollment and pending-transaction checks. It then calls the existing `private.universal_lead_edit_scope` with the requested purpose. That helper repeats the exact canonical lead/branch checks already used by the receipt writer.

Canonical `crm_save` requires organization-wide `lead.manage` and `lead.view`. Branch-only grants therefore remain insufficient for this narrow lane. The returned full context preserves all branch scopes; a client must not infer an edit grant from a directory row, role label or flattened permission list.

The HTTP layer requires the existing general staging switch and organization allowlist, plus the existing lead-edit switch and lead-edit organization allowlist. SQL independently requires both private read enrollment and the existing private write enrollment. The migration enrolls no organization. Production remains unavailable through the shared staging boundary.

## Expiry, enrollment changes and target identity

The server observes the target and authority in one `STABLE` PostgreSQL statement. Its deadline is the earliest of:

1. The original read authority's expiry.
2. The private write enrollment's review deadline.
3. The original observation plus 300 seconds.

The function also rejects a deadline already crossed according to the database clock. The response retains the original read observation. The HTTP boundary verifies the provider and canonical context again, performs a second exact admission observation, and compares all issuance identity fields. It rejects changed actor/org, read fingerprint or epochs, edit generation, target version/branch/lifecycle, raw command fields or capabilities. A final observation at or after the first deadline is rejected. A successful response returns the **first** observation and deadline; the second read cannot extend it.

The additional `generation` column belongs to `private.universal_staging_lead_edit_scopes`. Its trigger generates a fresh UUID on every insert and update, including updates that supply an older generation. Disable/re-enable and delete/recreate therefore cannot silently restore an earlier edit incarnation. A new insert after truncation also receives a new generation. The private configuration's FORCE RLS and privilege restrictions remain in force.

The edit fingerprint binds the read fingerprint/epochs, edit enrollment, purpose, exact target, capability and command baseline. It includes all four raw strings, so changing a field without advancing a version still changes the issued command identity. The fingerprint is an opaque correlation value, not a signature or a reusable credential.

The authenticated client owner must retire affected edit admissions when fresh observations reveal a new edit generation or target identity, including observations made through another purpose. A fresh receipt-recovery observation must not leave an obsolete command admission usable. Same-scope re-enrollment also must not make historical uncertain submissions eligible for replay.

## Raw draft and command boundaries

The baseline passes through the existing strict four-field request parser. It preserves spaces, line breaks and Unicode text. Existing values outside this lane's limits fail closed; they are not truncated or normalized to fit. The command bounds remain name 1–120 Unicode scalar values, phone 3–32, location 0–200, notes 0–2000, and a current base version from 1 through 2147483646. PostgreSQL text restrictions and the existing canonical writer still apply.

The shared draft editor preserves partial or invalid raw user input locally while it is being edited. Draft persistence must not acknowledge a business transaction. Constructing the immutable four-field original and admitting its first dispatch are separate actions. The shared draft rows and command envelopes retain the exact edit enrollment generation and target/base-version metadata. The server observation itself adds no storage rights or old-incarnation draft recovery. The subsequent [workspace integration](v3-lead-edit-workspace.md) documents the live-handle composition, shared persistence and four-field editor.

## Writer and uncertainty remain unchanged

Migration400 does not replace or modify the migration300 functions:

```sql
public.universal_lead_edit_commit(p_org uuid, p_submission uuid, p_original text)
public.universal_lead_edit_receipt_read(p_org uuid, p_submission uuid, p_original text)
```

The existing commit path owns the actor/org/submission identity, exact retained original text, base-version check, canonical `crm_save` call and transactional receipt. The receipt path is read-only and checks the exact immutable original. A missing or uncommitted receipt remains an unknown outcome. Admission, expiry, a new enrollment, a fresh version, matching current field values or a recovery capability is never evidence that the original command did not commit.

This observation is not a bearer token accepted by the writer. The writer still checks current canonical authority transactionally. Connecting a local command owner to this observation is a separate client/store integration step; no automatic replay or worker scheduling is enabled by this stage.

## Transaction and lock boundaries

Admission performs no row mutation, row lock, receipt insertion or queue transition, and works in a read-only transaction. It reads the proven v2 guard rather than introducing a second authorization epoch collector. The new enrollment trigger only changes the row already being inserted or updated. It acquires no canonical parent, source, lead, receipt or extra-epoch lock.

A concurrent change can commit after any observation. `STABLE` means the target, authority and enrollment belong to one consistent statement snapshot; it is not a promise that the world cannot change afterward. The final HTTP observation detects changes between its two reads, and the eventual canonical writer independently rechecks scope/version. Already-issued in-memory authority remains bounded by its original deadline and must retire on authenticated revocation observations, account changes or lifecycle changes.

## Validation scope

Focused core and HTTP tests exercise exact raw fields, purpose separation, all target and enrollment identity checks, permission/account changes, malformed or oversized responses, deadline preservation, explicit staging restrictions and the absence of writer dispatch from the admission endpoint.

`packages/database/scripts/test-universal-lead-edit-admission.mjs` creates a fresh disposable local database from the full canonical migrations and seeds. It checks default-off private gates, RLS/privileges, read-only behavior, enrollment incarnation changes, deadline caps, canonical permissions, bounded baseline failures, historical exact receipt recovery, unchanged row/event/receipt counts after unknown lookup, pending-write rejection, lock independence, and real blocked reads with concurrent committed row/enrollment changes. It restores test-only barriers before removing its disposable database.

These checks are local PostgreSQL and fixture HTTP/contract evidence. They are not hosted-provider acceptance, production enrollment, physical-device SQLCipher proof, or completed offline editing acceptance.

## Authenticated client lifetime boundary

The fixed client admission transport now binds each result to the exact live read parent, authentication epoch and foreground lifecycle. It measures elapsed time from before token acquisition and retains the original server deadline. A copied parent object or saved proof cannot be used as the original runtime parent. Latest-request sequencing is shared across transport instances and purposes. A fresh enrollment or target observation retires earlier affected grants; a changed read admission retires the parent. Fresh 401/409 observations end the captured parent, 403 ends both purposes for the target, and an unsupported command baseline ends its prior command grant. Receipt recovery remains a separately admitted purpose.

This client boundary does not itself install editing rights in the workspace, store a draft, enqueue a command or start a worker. Those operations must retain and repeatedly check the live handle.

The subsequent [shared workspace and editor integration](v3-lead-edit-workspace.md) now composes these handles with the existing encrypted draft/command store and worker. Its local client evidence is separate from this server contract and does not establish hosted or production acceptance.
