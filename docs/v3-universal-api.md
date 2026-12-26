# Universal application staging API

This request boundary lets the React Native/React Native Web application read
reviewed test-tenant directories and deliver one fixed project-gate command
using the existing Supabase identity, current organization authorization and
canonical PostgreSQL authority. It is deliberately unavailable in production
while the universal release is unverified.

A fixed Android/FCM registration endpoint now reuses the existing server-only
device registry with stricter staging scope isolation. Its exact contract and
remaining delivery gates are in [the notification adapter document](v3-universal-notifications.md).
Registration grants no business data or calling access and is not invoked by
live UI or background listeners.

The next calling slice exposes only incoming metadata and recent events for one
explicit provider call ID. It requires separately reviewed organization,
connection, WABA and phone-ID enrollment and rechecks current authority after
reading. See [the calling observation contract](v3-universal-calling.md). It has
no provider dispatch, call controls, credential issuance or automatic polling.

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

## Fixed project-gate delivery and receipt recovery

Two POST routes share the authentication, origin and test-organization gates
above. They accept only the existing append-only `gate_add` command:

| Route                                 | Canonical RPC                    | Effect                                                                          |
| ------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------- |
| `/api/universal/project-gate/commit`  | `project_site_gate_commit`       | Attempts one canonical gate entry with the retained submission identity.        |
| `/api/universal/project-gate/receipt` | `project_site_gate_receipt_read` | Reads an existing exact receipt; never calls a writer or creates a placeholder. |

Both routes require `Content-Type: application/json` and the following exact
envelope. Query parameters and additional object fields are rejected. The
original body's serialized string is retained and echoed without rebuilding,
trimming or normalizing it.

```typescript
type ProjectGateApiRequest = {
  version: 1;
  original: {
    scope: { userId: string; organizationId: string };
    id: string; // Retained submission UUID, not a newly generated retry ID.
    operation: 'gate_add';
    body: string;
  };
};
```

The `body` string must parse to this exact canonical command shape:

```typescript
{
  operation: 'gate_add';
  projectId: string;
  target: {
  }
  values: {
    kind: 'labour' |
      'curing' |
      'material_delivery' |
      'security_round' |
      'visitor';
    description: string;
    notes: string;
  }
}
```

The user in `scope` must match the provider-verified caller. The organization
must be explicitly allowlisted and have a fresh active canonical membership.
The request-scoped public Supabase client then calls the fixed RPC with this
organization, project, submission UUID and unchanged raw business values.
The existing database function checks current project authority, writer roles,
site state and exact submission identity inside its transaction. Receipt lookup
requires current read authority; it does not require permission to append a
new entry after a previous write has completed. No service-role client,
selected-organization cookie, caller-selected RPC name or new SQL is involved.

The database receipt binds the actor, organization, submission, project and
decoded business-field values, including their exact raw string contents. It
does not store the outer JSON member order, insignificant whitespace or escape
spelling of `original.body`. The HTTP echo correlates the retained local string
with this request; it is not database proof of that string's lexical encoding.
Equivalent JSON encodings of the same decoded fields therefore identify the
same canonical request. The client still keeps its own original string immutable.

The shared `@business-os/core/project-gate` definitions retain the established
canonical limits. Description validation counts Unicode characters after
removing only literal leading/trailing spaces; notes retain whitespace. NUL,
unpaired UTF-16 surrogates and values exceeding the canonical JSONB byte budget
are rejected without rewriting the original. The HTTP envelope also has these
independent bounds:

| Bound                             | Maximum                  |
| --------------------------------- | ------------------------ |
| Actual streamed request body      | 131,072 UTF-8 bytes      |
| Serialized `original.body` string | 65,536 UTF-16 code units |
| Decoded JSON response             | 262,144 UTF-8 bytes      |

`Content-Length` is optional. When present it must be a valid bounded byte
count and match the bytes received. Chunked bodies are bounded while reading;
invalid UTF-8 and compressed request encodings are rejected.

A valid response has exactly four fields and HTTP status 200:

```typescript
type ProjectGateApiResponse =
  | {
      version: 1;
      outcome: 'confirmed';
      original: ProjectGateApiRequest['original'];
      receipt: {
        ok: true;
        operation: 'gate_add';
        projectId: string;
        entryId: string;
        submissionId: string;
      };
    }
  | {
      version: 1;
      outcome: 'unknown';
      original: ProjectGateApiRequest['original'];
      receipt: null;
    };
```

Only an exact canonical receipt confirms delivery. A missing receipt, malformed
response, timeout, disconnect or any non-200 response leaves delivery unknown.
An error response never asserts that the transaction did not commit. Neither
route automatically retries or changes the original. Recovery calls only the
receipt endpoint with the same retained original.

The client transport is bound to the authenticated epoch that created it. It
accepts only a first durable sending claim, checks exact user/organization and
original/receipt echoes, and rejects responses after account or organization
changes. It requires the existing foreground lifecycle adapter. Each public
send or receipt lookup retains its epoch, lifecycle and timeout observers
through the final post-await return check, including a transition during token
acquisition, response-body reading or the terminal promise continuation. A
background/resume cycle cannot revive an interrupted request. Partially
installed observers and completed request observers are removed on settlement.
This adapter does not create a queue, start a synchronization worker or
enable UI submission. The unconfigured live UI remains disabled. Other command
families and production delivery remain unverified.

## Error contract

| HTTP status | JSON error                                                 | Meaning                                                                                                                |
| ----------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 400         | `VALIDATION_FAILED`                                        | Invalid query, cursor, request envelope or canonical command.                                                          |
| 401         | `UNAUTHENTICATED`                                          | Missing/invalid bearer token or expired provider session.                                                              |
| 403         | `FORBIDDEN`                                                | Disallowed origin, non-test organization, revoked/mismatched membership, missing permission/entitlement or RLS denial. |
| 409         | `CONFLICT`                                                 | The canonical gate RPC reported a submission or concurrency conflict.                                                  |
| 413         | `PAYLOAD_TOO_LARGE`                                        | The gate request exceeds the streamed byte limit.                                                                      |
| 415         | `UNSUPPORTED_MEDIA_TYPE` or `UNSUPPORTED_CONTENT_ENCODING` | The gate request is not uncompressed JSON.                                                                             |
| 422         | `VALIDATION_FAILED`                                        | The canonical gate RPC rejected its input.                                                                             |
| 503         | `UNAVAILABLE`                                              | Disabled/misconfigured staging API, provider outage/rate limit, unexpected data scope or server/database failure.      |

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
change does not deploy a server, enable production endpoints or change the
existing SQL transaction writers.

Before introducing the gate adapter, a scratch-only PostgreSQL 17.7 instance
passed all 390 existing migrations and the repository's unchanged verification
suite: 2,153 SQL PASS markers in 898.31 seconds. Separate existing gate harnesses
passed 77 retained-original/receipt checks and five concurrency checks. Database
source fingerprints matched before and after, and both loopback-only test
servers were stopped. These are local database results, not hosted provider
acceptance. The HTTP regression suites separately cover exact wire identity,
revocation, account isolation, read-only recovery, streamed byte limits and the
unchanged legacy cookie wrapper.
