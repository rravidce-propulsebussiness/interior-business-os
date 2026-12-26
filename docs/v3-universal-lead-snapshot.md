# Staging lead root snapshot and read authority

This boundary supplies a complete, bounded `lead-root-v1` projection for a
reviewed staging organization. It reuses the canonical lead table, RLS,
organization grants, entitlement rules, and existing feed epochs. It does not
enable a live workspace, authorize an editor, or create a second synchronization
engine.

The initial protocol supports complete snapshots only. The ordinary
`/api/universal/records` directory remains incomplete and must not be used to
delete cached records or manufacture an authoritative cursor.

## Required staging configuration

All existing universal HTTP gates still apply:

- `APP_ENV` must be `staging` or `development`.
- `BUSINESS_OS_UNIVERSAL_STAGING_ENABLED` must be exactly `true`.
- `BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS` must explicitly contain the
  reviewed test organization. Missing, invalid, or duplicate values fail closed.
- Requests use a provider-verified Supabase bearer token. Cookies do not select
  the user or organization. Browser requests must use the configured same origin.

The database adds a separate private enrollment gate so direct RPC calls cannot
bypass the HTTP staging allowlist:

| Private configuration                                   | Meaning                                                                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `private.universal_staging_read_scopes.organization_id` | The reviewed disposable organization; one row per organization.                                                     |
| `enabled`                                               | Must be true. Defaults to false.                                                                                    |
| `reviewed_until`                                        | Required finite database timestamp. Enrollment expires at this instant.                                             |
| `lease_seconds`                                         | Explicit reviewed read duration, from 1 through 86,400 seconds. There is no default duration.                       |
| `generation`                                            | Database-issued UUID; every update rotates it, including disable/re-enable or an otherwise identical policy update. |

The migration inserts **no enrollment rows**. Authenticated and anonymous clients
cannot read or write this table. Enrollment is an administrative action for a
reviewed staging database, not an endpoint or a client configuration option.
Neither the migration nor this work applies anything to production or enrolls
a live tenant.

## Request

```http
GET /api/universal/leads/snapshot?organizationId=<uuid>&requestId=<uuid>
Authorization: Bearer <access token>
```

Both query values are required lowercase UUIDs. Repeated or extra query keys
are rejected. There is no domain selector, page cursor, project selector,
branch selector, or delta parameter. `requestId` binds the HTTP response to one
caller request; it is not a command submission or a durable replay identity.

The actor must currently have an active membership, an organization-wide
`lead.view` grant, and the `crm` entitlement. A branch-only lead grant does not
authorize this organization-wide projection. Additional branch grants remain
present with their original scope in the returned context.

## Successful response

```ts
type Scope = { userId: string; organizationId: string };
type GrantScope =
  { kind: 'organization' } | { kind: 'branch'; branchId: string };

type LeadSnapshotResponse = {
  version: 1;
  requestId: string;
  scope: Scope;
  authority: {
    issuer: 'business-os/universal-lead-read-v1';
    scope: Scope;
    context: {
      userId: string;
      organizationId: string;
      membershipId: string;
      membershipStatus: 'active';
      roles: { id: string; name: string; branchId: string | null }[];
      grants: { permission: string; scope: GrantScope }[];
      entitlements: string[];
      industryKeys: string[];
    };
    fingerprint: string;
    epochs: { tenant: string; global: string; staging: string };
    observedAt: string;
    expiresAt: string;
    nextEntitlementTransitionAt: string | null;
    capabilities: [
      {
        domain: 'lead';
        projection: 'lead-root-v1';
        scope: { kind: 'organization' };
        read: true;
      },
    ];
  };
  snapshot: {
    kind: 'snapshot';
    domain: 'lead';
    projection: 'lead-root-v1';
    complete: true;
    deletionsAuthoritative: true;
    cursor: { generation: string; revision: string };
    floorRevision: string;
    recordCount: number;
    records: LeadRoot[];
  };
};

type LeadRoot = {
  id: string;
  organization_id: string;
  version: number;
  updated_at: string;
  lead_number: string;
  name: string;
  phone: string;
  email: string;
  location: string;
  lifecycle: string;
  stage_id: string;
  source_id: string;
  assigned_to: string | null;
  branch_id: string | null;
  priority: string;
  next_follow_up_at: string | null;
  notes: string;
};
```

The implemented schemas are strict: unknown fields are rejected. UUIDs are
lowercase, timestamps include an offset, and the fingerprint is 64 lowercase
hexadecimal characters. Revisions are canonical nonnegative decimal strings
within PostgreSQL's signed 64-bit range. They are never converted to JavaScript
numbers. `version` is the existing positive row version and must be a safe
integer; no version or timestamp default is invented.

The portable constants, strict RPC/HTTP schemas, and types live in
`@business-os/core/universal-lead-snapshot`. Its decoder checks the wire
contract; parsing an object does not issue authority or open a workspace.

Rows are ordered by UUID, have unique IDs, and all belong to the exact response
organization. `recordCount` equals the number of rows. The floor is not greater
than the head revision. An empty projection still includes the actual committed
generation and revision; absence of rows is not absence of authority.

## Scope and bounds

| Limit                                           | Behavior on overflow                                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 5,000 canonical lead rows                       | The database reads at most one extra row to detect overflow, then rejects the entire snapshot.             |
| 65,536 UTF-8 bytes per serialized root row      | The whole snapshot is rejected.                                                                            |
| 2,097,152 UTF-8 bytes for the complete response | The database and HTTP boundary both reject overflow, including authority metadata and the HTTP request ID. |
| 86,400 seconds maximum database read duration   | The configured duration may be shorter and is further capped by enrollment and entitlement deadlines.      |

These limits define a single atomic projection, not a page size. There is no
truncated-success response, partial deletion authority, or fallback to directory
pages. A larger tenant requires a separately proven staged multi-page activation
protocol before it can use this projection.

The projection includes only the listed columns from `public.leads`. It excludes
assignee names, stage/source labels, activities, attachments, follow-ups,
industry fields, quotations, and other joined metadata. Their dependencies are
not covered by this root projection's feed proof. The capability authorizes only
reading and replacing this confirmed lead projection. It grants no generic
draft read/write, attachment access, export, command delivery, receipt recovery,
or permission for another domain.

## Database proof and freshness

`public.universal_lead_snapshot(uuid)` is a `STABLE SECURITY INVOKER` function.
The invoking statement's MVCC snapshot covers all of the following together:

1. Fresh canonical actor, membership, grant, and entitlement checks.
2. Private staging enrollment and canonical tenant/global epoch markers.
3. The actual lead-domain generation, head, and floor from
   `mobile_domain_feed_since`.
4. The RLS-visible fixed lead body set, row count, and byte checks.

The body read remains subject to the caller's canonical lead SELECT policies.
The function does not reconstruct bodies from metadata feed heads. In
particular, a table truncate can leave historical metadata heads while the
authoritative current body set is empty.

`public.universal_lead_authority(uuid)` is a tightly scoped `STABLE SECURITY
DEFINER` helper for protected enrollment and epoch metadata. It independently
requires the exact actor, current active membership, organization-wide
`lead.view`, and `crm`. Missing epochs, uncommitted pending feed work in the
caller transaction, expired enrollment, or incomplete proof cause failure.
Both public RPCs deny anonymous execution. Ordinary clients have no access to
private policy configuration.

The fingerprint covers the exact actor/organization, full canonical context
with branch scopes preserved, projection capability, tenant/global/staging
epochs, and the reviewed policy inputs. Observation time and the resulting
rolling expiry are excluded, so a mere fresh observation does not change it.
The retained tenant/global epochs may invalidate conservatively for changes
beyond this narrow projection; no permission is inferred from an arbitrary
project.

The deadline is the earliest of the configured duration, enrollment expiry,
and the next scheduled entitlement transition for the organization. Every
timestamp is observed by the database. The HTTP handler then verifies the
bearer identity again, obtains fresh organization context, and reads a new
authority observation. A changed fingerprint, epoch, context, backwards
observation, or an already expired original deadline rejects the response.
The second observation never extends the first snapshot's expiry.

The fingerprint is an equality token issued by the server, **not a digital
signature or a bearer credential**. A stored copy is not independently
verifiable authority after a process restart. Future client admission must
authenticate the configured server origin, bind the exact request/actor/org
and captured session epoch, and retain the original server deadline. It must
not accept a locally constructed fingerprint or turn a paginated directory
digest into a feed cursor.

## Failure behavior

| HTTP status | Public error        | Meaning                                                                                                                  |
| ----------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 400         | `VALIDATION_FAILED` | Missing, invalid, repeated, or unsupported query fields.                                                                 |
| 401         | `UNAUTHENTICATED`   | No valid verified bearer identity, or the verified actor changed during the read.                                        |
| 403         | `FORBIDDEN`         | Organization is not allowlisted, origin is rejected, or current scope/permission/entitlement/enrollment is insufficient. |
| 409         | `SNAPSHOT_CHANGED`  | Authority changed or the snapshot could not prove a stable committed state.                                              |
| 503         | `UNAVAILABLE`       | Staging is disabled, proof is missing/malformed, a bound is exceeded, or a provider/database dependency failed.          |

Failures expose no row bodies or internal database details. All responses use
private `no-store` caching and the existing universal origin policy. This is a
read-only request, so a failure makes no claim about command delivery.

## Verification and remaining integration

The SQL proof harness is
`packages/database/scripts/test-universal-lead-snapshot.mjs`. It requires an
explicit loopback `TEST_DATABASE_URL` and `PSQL_PATH`, creates its own uniquely
named disposable database, applies all migrations and repeatable seeds, checks
generated RPC types, and drops that database in `finally`. It never targets a
hosted database or reuses a live tenant. Its checks cover default-deny RPCs,
branch-only rejection, current membership/profile/entitlement revocation,
deadline and policy generation changes, unsafe integer cursors, incomplete
feed state, row/UTF-8 byte overflow, authoritative empty snapshots after
truncate, and a real concurrent writer during a blocked RLS body read.

The ordinary database verifier imports this harness once inside its existing
`!initializeOnly` block. The harness's nested schema initializer uses
`--initialize-only`, preserving all existing suites and avoiding recursion.

The HTTP suite is
`apps/business-app/src/app/api/universal/leads/snapshot/route.test.ts`; its 63
regressions passed before shared-schema extraction, together with focused
strict TypeScript and ESLint checks. The isolated PostgreSQL 17.7 proof passed
all nine grouped checks in 66.71 seconds after verifier integration, including the real competing writer
and a single compressible canonical row larger than the 64 KiB row limit.
The harness reported no source changes and stopped its local server. These
results do not substitute for a hosted staging deployment, device exercise,
or production acceptance.

No production migration, staging enrollment, live sign-in, or UI admission is
part of this server stage. The existing unified storage engine must receive a
separate verified authority adapter that binds confirmed projection metadata
to the fingerprint and `lead-root-v1`, repeats access checks inside durable
transactions, retires on authority change, clears confirmed rows/checkpoints,
and preserves unauthorized drafts without exposing or deleting them. Delta
and tombstone delivery remain unimplemented until a single atomic body/head
protocol is proven; this complete snapshot's deletion authority applies only
to this exact actor/organization/projection.
