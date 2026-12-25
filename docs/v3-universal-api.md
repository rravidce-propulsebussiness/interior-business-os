# Universal application staging API

This request boundary lets the React Native/React Native Web application read
reviewed test-tenant directories using the existing Supabase identity, current
organization authorization and PostgreSQL row-level security. It is deliberately
unavailable in production while the universal release is unverified.

## Required server configuration

All of the following are required on an isolated development or staging server:

```dotenv
APP_ENV=staging
APP_ORIGIN=https://your-reviewed-staging-host.example
BUSINESS_OS_UNIVERSAL_STAGING_ENABLED=true
BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS=<reviewed-test-organization-uuid>
NEXT_PUBLIC_SUPABASE_URL=https://<reviewed-staging-project>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<public-publishable-key>
```

The organization allowlist accepts at most 100 distinct comma-separated UUIDs.
Missing, empty, duplicate or invalid entries make the API unavailable. The
allowlist does not grant membership: each caller must also have an active,
provider-verified session and current canonical organization permissions.

`APP_ENV=development` is also supported; `production`, an unset environment and
arbitrary environment names are rejected even when the feature flag is true.
Use separately provisioned test tenants and accounts. This code does not create
users, tenant data or provider configuration, and does not identify a production
organization as a safe test tenant automatically.

The API needs no service-role key, owner-provisioning key or reusable server
credential in the app. The existing public environment validator rejects
privileged keys passed in the publishable-key setting.

## Authentication and origin handling

Send the current Supabase access token in `Authorization: Bearer <access-token>`.
The server creates a fresh public-key Supabase client with that exact caller
token and explicitly verifies it with `auth.getUser(accessToken)`. It does not
accept identity from decoded token claims, query strings or cookies.

The resulting authorization service uses the verified user and the existing
`organization_context` RPC for each requested organization. There is no process
cache or ambient selected-organization fallback. Existing cookie-authenticated
web routes and canonical transaction writers retain their original behavior.

Native requests may omit `Origin`. Browser requests must use the configured
public origin; cross-site fetch metadata is denied. Forwarded host headers never
select an allowed origin. No wildcard CORS or credentialed cross-origin mode is
enabled. A web staging deployment must serve the universal app and this API under
the same configured origin, for example through its reviewed reverse proxy.

Responses use `Cache-Control: private, no-store, max-age=0` and vary on
`Authorization` and `Origin`. API responses contain no access or refresh tokens.

## Session and organization selection

`GET /api/universal/session`

Optional query parameters:

| Parameter        | Meaning                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `organizationId` | Verify the current membership and return its context. The ID must be in the staging allowlist. |
| `cursor`         | Opaque pagination cursor from the preceding company-directory response.                        |

The response is:

```typescript
{
  version: 1;
  user: { id: string; email?: string };
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    membershipId: string;
  }>;
  pagination: { nextCursor: string | null; hasMore: boolean };
  activeContext: TenantAccessContext | null;
}
```

Memberships are filtered by the verified user, active status and the explicit
test-organization allowlist before the company query. Pages contain at most 50
memberships and use organization-ID keyset pagination. A session cursor from
another user is rejected. A user with no active allowed memberships receives an
empty company directory.

## Directory pages

`GET /api/universal/records?organizationId=<uuid>&entity=leads&pageSize=50`

| Entity       | Canonical table              | Required permission | Accepted module entitlement |
| ------------ | ---------------------------- | ------------------- | --------------------------- |
| `leads`      | `leads`                      | `lead.view`         | `crm`                       |
| `customers`  | `customers`                  | `customer.view`     | `crm` or `quotation`        |
| `projects`   | `projects`                   | `project.view`      | `projects`                  |
| `quotations` | `quotations`                 | `quotation.view`    | `quotation`                 |
| `boq`        | `construction_boq_documents` | `estimate.view`     | `projects`                  |
| `cutlist`    | `interior_cutlist_projects`  | `estimate.view`     | `projects`                  |
| `invoices`   | `invoices`                   | `invoice.view`      | `billing`                   |

`pageSize` is an integer from 1 through 100, defaulting to 50. An optional
`cursor` continues the preceding page. Unknown or duplicate query keys, unknown
entities and invalid cursors are rejected. Caller-selected table names, column
lists, SQL, relationship expansions and write payloads are not accepted.

The response is:

```typescript
{
  version: 1;
  scope: {
    userId: string;
    organizationId: string;
  }
  entity: 'leads' |
    'customers' |
    'projects' |
    'quotations' |
    'boq' |
    'cutlist' |
    'invoices';
  records: Array<{
    id: string;
    organization_id: string;
    [key: string]: unknown;
  }>;
  pagination: {
    nextCursor: string | null;
    hasMore: boolean;
  }
  snapshot: {
    kind: 'directory-page';
    complete: false;
    deletionsAuthoritative: false;
  }
}
```

Records are selected through the existing caller-scoped RLS client, explicitly
filtered by organization and ordered by ID. Each entity uses a fixed, reviewed
column projection. BOQ/cutlist document payloads, quotation line calculations,
credential-bearing configuration and immutable financial snapshots are not in
these directory projections. The returned scope must match the active local
account and organization before any row is cached.

Cursors bind their validated contents to user, organization and entity. They
are pagination hints, not authorization capabilities or signed synchronization
receipts; membership, permission and RLS checks run on every page.

### Synchronization limits

These are directory pages, not a completed synchronization engine. They must be
merged into the current scoped cache without interpreting absent IDs as deleted.
Concurrent changes can move records between page scans. There is no canonical
incremental change cursor, deletion proof, upload acknowledgment, outbox command
delivery or receipt recovery in these endpoints.

Directory permissions currently require organization-scoped access. A user with
only a branch-scoped grant is denied until the corresponding branch-aware feed
is implemented and verified. This restriction must remain visible in module
parity evidence; these endpoints do not establish complete role parity.

## Error contract

| HTTP status | JSON error          | Meaning                                                                                                                |
| ----------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 400         | `VALIDATION_FAILED` | Invalid query or cursor.                                                                                               |
| 401         | `UNAUTHENTICATED`   | Missing/invalid bearer token or expired provider session.                                                              |
| 403         | `FORBIDDEN`         | Disallowed origin, non-test organization, revoked/mismatched membership, missing permission/entitlement or RLS denial. |
| 503         | `UNAVAILABLE`       | Disabled/misconfigured staging API, provider outage/rate limit, unexpected data scope or server/database failure.      |

Provider outages are not represented as sign-out. Private provider errors,
tokens and unexpected tenant rows are not serialized. Permission revocation is
checked through fresh canonical organization context; offline revocation and
token lifetime remain separate acceptance requirements.

## Validation evidence and remaining gates

The targeted Vitest suites cover explicit provider token verification, no cookie
fallback, fresh clients, staging flags, the test-tenant allowlist, organization
and user mismatches, permission changes between requests, fixed projections,
keyset pagination, scoped cursors and safe availability errors. Existing Google,
password-authentication and authorization tests are included in regression runs.

The password endpoint also bounds actual streamed UTF-8 bytes to 4096, accepts a
bounded HTTP/2-style body without Content-Length, and rejects oversized or
misdeclared bodies before authentication.

Mocked boundary tests do not replace hosted multi-tenant RLS acceptance, physical
device sign-in, native keychain/SQLCipher validation, offline permission expiry,
cross-device synchronization or financial transaction idempotency tests. This
change does not deploy a server, publish a build, enable production endpoints or
modify existing transaction writers.
