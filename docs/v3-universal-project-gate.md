# Exact-project staging gate admission and delivery

This contract admits one project header and one explicitly requested gate purpose. It reuses the canonical site authorization, gate writer and receipt reader. It does not enroll a project, create a production permission, provide a project directory or enable a client writer by itself. The existing universal v1 gate endpoint remains separate and unadmitted; new composition must use the constrained v2 endpoints below.

## Fixed interfaces

The portable schemas and decoders are in `packages/core/src/universal-project-gate-admission.ts`. The server helpers are `apps/business-app/src/lib/universal-project-gate-admission.ts` and `universal-project-gate-v2.ts`. Migration `20261225050000_universal_project_gate_admission.sql` supplies the database boundary.

| Endpoint                                      | Request                                                                                     | Result                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /api/universal/project-gate/admission`   | Exactly `organizationId`, `projectId`, `requestId`, and `purpose=command\|receipt-recovery` | Version 1 fresh authority plus exactly one authorized project header            |
| `POST /api/universal/project-gate/v2/commit`  | Version 2 immutable original, retained target origin, current command correlation           | Canonical confirmed receipt, or an error that remains uncertain to the client   |
| `POST /api/universal/project-gate/v2/receipt` | Same original/origin, current receipt-recovery correlation                                  | Confirmed receipt or `{outcome:'unknown',receipt:null}`; never invokes a writer |

`GET /api/universal/project-gate/projects` takes exactly `organizationId` and `requestId`. It returns `{version:1,requestId,scope,projects:[{id,name,code}],limit:50,complete:false}`. This transient picker calls only `public.universal_project_gate_projects(uuid)` and includes current enabled, unexpired reviewed projects that satisfy canonical `site_access`. Results are unique and sorted by UUID, with at most 50 choices; command eligibility is not implied. HTTP repeats provider/context/list observations and hides a changed result. There is no authority, TTL, cursor, total count, local storage grant or completeness claim. Each selection still needs the exact admission endpoint. A project beyond this bounded selection window is not made accessible through invented pagination.

All endpoints require a fresh verified Supabase bearer identity. Cookies do not substitute for that identity. Existing browser-origin checks, active canonical organization membership and the explicit staging organization allowlist apply. The actor is always derived from verified authentication, never an arbitrary request actor.

The admission GET calls only `public.universal_project_gate_admission(uuid,uuid,text)`. Its command capability is exactly `draft:read`, `draft:write`, `command:create`, the operation `gate_add`, the exact project and branch, and the three fields `kind`, `description`, `notes`. Receipt recovery contains only `receipt:read`; it provides neither draft recovery nor dispatch rights.

Both purposes contain a distinct server-defined read parent. Its issuer is `business-os/universal-project-gate-header-read-v1`, its projection is `project-gate-header-v1`, and its only actions are `record:read` and `projection:replace` for the exact project/branch. The purpose-specific issuer is `business-os/universal-project-gate-admission-v1`. A client must preserve the parent fingerprint and verify its exact installed store; it must not create a parent by removing actions from a child proof.

The header contains only `id`, `organization_id`, `branch_id`, `name`, `code`, `status`, and `site_stage`. `recordCount` is exactly 1. `complete:true` and `deletionsAuthoritative:true` apply only to this one-project header projection. They say nothing about a project directory, site journal, project documents, other entities or a multi-project feed. The checkpoint has a UUID generation and a canonical decimal-string bigint revision; converting that revision to a JavaScript number is invalid.

## Canonical site permissions

The database calls the existing `private.project_site_gate_scope` and `public.project_site_gate_context`. It does not infer site eligibility from flattened organization grants, CRM access, `project.view`, or a client role name.

Canonical site access requires active membership, an effective projects entitlement, an active exact project, and the canonical manager/all-rounder/assigned-site-role rule. Owners and organization admins retain the existing all-rounder behavior. Active site-team managers and watchmen can use the command lane without CRM or broad project-directory access. The narrow header reader is a `STABLE SECURITY DEFINER` function after those exact-target checks because direct `public.projects` SELECT RLS intentionally requires broader commercial project-view permission.

The existing site-role precedence is preserved. An explicit non-watchman site-team role takes priority; otherwise a construction quality-inspector or structural-engineer assignment can take priority over a site-team watchman. A construction role merely named watchman or project-manager is not itself the canonical site-team gate assignment. An explicit non-manager site role can suppress the unscoped `project.manage` fallback. Branch metadata is bound to the response and command origin, but no extra branch restriction is invented for site staff where the canonical function has none.

Command admission requires the current canonical gate submit permission and site stage `execution`. Receipt recovery requires current site read access but does not require execution or permission to append another entry. A change to role or enrollment can therefore leave a historical receipt recoverable under a new explicit recovery grant in the **same project incarnation**. It cannot make an old queued command dispatchable.

## Staging enrollment and deadlines

The HTTP boundary requires all of:

- `APP_ENV` set to `staging` or `development`.
- `BUSINESS_OS_UNIVERSAL_STAGING_ENABLED=true`.
- `BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS` containing the explicitly reviewed test organization UUID.
- `BUSINESS_OS_UNIVERSAL_PROJECT_GATE_ENABLED=true`.

SQL independently requires an enabled exact `(organization_id,project_id)` row in private `universal_staging_project_gate_scopes`, a finite future `reviewed_until`, and `lease_seconds` between 1 and 300. Command additionally requires `commands_enabled=true`. The migration inserts no enrollment rows. The table is private, FORCE RLS, and unavailable to direct authenticated reads or writes. Its generation is replaced by a new UUID on every INSERT and UPDATE; supplied old generations cannot survive disable/re-enable or recreation.

The first database observation owns the deadline. It is the earliest of the observation plus configured lease seconds, enrollment review expiry, and the next future entitlement transition in that organization. All entitlement transitions are considered because the canonical effective projects entitlement can come from quotation as well as projects, and the full context is part of the proof. SQL also rejects a deadline already crossed on the actual database clock.

The HTTP admission handler repeats provider verification, canonical organization context and exact admission observation. It rejects changed identity, fingerprint, epochs, configuration, target/header/checkpoint, a backward observation, a shorter new deadline, or a second observation at or after the first deadline. Success returns the first response and deadline unchanged.

These responses are fresh authenticated observations, not signed persisted offline leases. No server issuance ticket is retained. A future client must bind them to the live authentication epoch, foreground lifecycle, original elapsed-time budget, exact installed store and retirement owner. Cached JSON, a later purpose observation or a delivery response cannot extend that original handle.

## Authorization guards and target incarnation

The authorization digest composes existing company settings source/version and global markers **read-only**, plus dedicated retained actor, organization, catalog and exact-project markers. It does not reuse a lead CRM guard as proof of site access and does not use the ordinary project data revision as an authorization epoch.

The dedicated dependencies cover auth users and profiles, organization industry assignments and organization creation, the industry catalog, project identity/status/branch, site-state identity/stage, active site-team assignments, and construction-role identity/user/role/active state. Existing company guards cover the shared organization, membership, role, permission, branch, entitlement and module/plan catalog dependencies. I/U/D and relevant statement TRUNCATE paths invalidate the guard; delete/recreate cannot silently return an older marker. Epoch rows use retained `identity_id`, without source FKs or a `project_id` column vulnerable to the existing guarded fixture sweeper.

Each extra marker has one canonical feed parent. Source triggers insert extra pending work first and explicitly enqueue that parent. An AFTER UPDATE hook drains only the current transaction's pending work for the already-owned parent. It acquires no source, other-parent or domain-head lock. This follows the existing global → tenant → sorted-project flush order and avoids a second deferred lock-ordering system. Snapshot admission rejects its own unflushed canonical data/authority work; delivery permits its own ordinary gate/event append while still rejecting relevant pending authority changes.

Target incarnation is the canonical project head's `source`. Project creation/recreation receives a new source. **Bigint revision overflow also rotates this source**, so rollover conservatively ends otherwise compatible authority and holds historical recovery. This is a documented fail-closed limitation, not an assertion that source changes only when the project is recreated. Ordinary gate entries, site events and header name/code changes advance the projection revision without rotating the authorization extras.

## Version 2 delivery and uncertainty

The request is a strict object:

```ts
{
  version: 2,
  original: {
    scope: { userId, organizationId },
    id: submissionId,
    operation: 'gate_add',
    body: immutableOriginalText,
  },
  origin: { projectId, projectIncarnation },
  expected: {
    purpose: 'command' | 'receipt-recovery',
    readFingerprint,
    authorityFingerprint,
    authorizationEpoch,
    enrollmentGeneration,
    projectIncarnation,
  },
}
```

The body remains the unchanged canonical JSON text with `operation`, `projectId`, empty `target`, and raw `{kind,description,notes}` values. There is no baseVersion. The parser retains original spaces, escapes, key order and line breaks, while applying the existing canonical description/code-point and JSONB UTF8 budgets. Requests require unencoded `application/json`, at most 131072 actual bytes, and original text at most 65536 UTF16 units. Responses are at most 262144 bytes; an admission header is at most 16384 bytes.

The fixed commit route calls only `public.universal_project_gate_commit_v2`; the fixed receipt route calls only `public.universal_project_gate_receipt_v2`. The outer correlation constrains current authorization, enrollment and project incarnation. It is not a credential, a client-selected permission, evidence of original issuance time, or a server-attested cross-request deadline. Current canonical authority is checked independently. A forged timestamp is not part of this protocol.

The commit wrapper takes the exact project row lock before comparing current authority/incarnation and invoking the unchanged canonical gate writer. It repeats the comparison afterward. This preserves the canonical project → receipt → site-command order and serializes project recreation and canonical site/construction assignment mutations. The wrapper adds no epoch SHARE locks ahead of deferred parent locks.

The canonical SQL receipt binds actor, organization, submission, exact project and decoded raw field strings. It does **not** retain the original outer JSON lexical spelling. The HTTP response echoes the request's exact original text; that echo must not be described as database attestation of whitespace/key order. A legitimate confirmed response contains the existing normalized `ProjectGateReceipt`; any missing receipt is `unknown` and provides no non-commit proof. Errors, expired authority, a conflict, timeout or cancellation must not trigger automatic resend.

Canonical receipts cascade when a project is deleted. Therefore every retained local original also needs its original project incarnation. A fresh recovery grant cannot confirm an older-incarnation original even if the submission UUID and all raw strings happen to be reused in a new project. Such history remains held; only a new explicit intent can belong to the new incarnation.

## Observation and concurrency limits

`STABLE` admission and receipt reads use one statement snapshot; they do not freeze subsequent world state. Fresh HTTP rechecks detect observed changes between requests. Project-row locking protects the canonical project mutation order. Organization, actor, catalog or enrollment changes that are not serialized by that row lock may still commit after the final SQL observation; this boundary does not claim transaction-locked revocation of every dependency. The exact delivered receipt can also become unavailable to the HTTP caller after a post-commit provider/context check, leaving the client correctly uncertain until explicit recovery.

The local proof exercises actual PostgreSQL waits and rollback boundaries. It does not establish a blanket absence of every possible legacy deadlock. A future client must repeat live handle checks through durable enqueue, dispatch, body consumption, confirmation and public return. Typed same-store draft/command composition is a separate layer; this server contract does not grant generic project editing, exports, settings, attachments, an all-domain worker or automatic background replay.

## Local validation scope

`packages/database/scripts/test-universal-project-gate-admission.mjs` creates its own disposable loopback database, applies all canonical migrations and seeds, runs the existing canonical gate fixture, and removes the database in `finally`. It validates actual SQL output with the shared portable decoder. It covers default-empty enrollment, canonical assigned staff, purpose separation, exact raw receipts, guard ABA/TRUNCATE/pending work, original deadlines, blocked statement snapshots, project-lock rechecks, independent enrollment retirement inside the canonical writer, concurrent duplicate submission, and guarded reset/recreation. Generated public RPC types come from the applied local catalog.

Core and fixed HTTP tests exercise strict response/request correlation, capability and target consistency, malformed/oversized bodies, original deadline preservation, provider/context retirement, staging allowlists, fixed writer-versus-reader dispatch, and uncertainty. The final audit report records the exact source hashes, observed counts and remaining checks. No hosted enrollment, production apply, live provider call, device acceptance or complete project migration is implied by local fixture evidence.
