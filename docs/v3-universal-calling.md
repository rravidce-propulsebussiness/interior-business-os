# Universal calling observations — staging only

The first bearer calling boundary exposes two explicit, read-only observations
from the existing WhatsApp calling implementation. It does not place, answer,
claim, release, reject or terminate a call, update agent presence, obtain TURN
credentials, poll automatically or enable live call controls. No real calls or
provider requests were made while implementing this boundary.

The ordinary `tel:` dialer remains a separate platform service. This API adds no
WhatsApp permission dependency to ordinary telephone dialing.

## Required isolation

The existing universal staging configuration, provider-verified bearer identity
and organization allowlist remain mandatory. Calling reads require an additional
explicit switch and a reviewed provider-line enrollment:

```dotenv
BUSINESS_OS_UNIVERSAL_STAGING_CALLING_ENABLED=true
BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_LINES=[{"organizationId":"22222222-2222-4222-8222-222222222222","connectionId":"33333333-3333-4333-8333-333333333333","wabaId":"10000000000001","phoneNumberId":"20000000000001"}]
```

These are illustrative identifiers, not a configured tenant or real line. The
JSON must contain 1–50 exact tuples, without additional fields, duplicate
connection IDs or duplicate WABA/phone pairs. Every organization must also be
in the universal staging organization allowlist. Missing, disabled or malformed
configuration fails closed. Enabling the general universal staging API alone
does not enable calling reads.

Enrollment must name a separately reviewed test tenant and test provider line.
The code does not create a provider account, relabel a production connection as
a test line, or decide that a line is safe from its display name. The WABA and
provider phone IDs are included because a connection UUID alone does not prove
that its provider mapping has remained unchanged.

For each request the server performs the following checks:

1. Match the requested organization and connection to the reviewed tuple before
   accessing tenant or calling data.
2. Verify the bearer identity and active canonical organization membership.
3. Call the existing `whatsapp_access` RPC with the caller's public-key client.
   The user must be a manager or assigned to this exact line. CRM access does
   not grant WhatsApp calling access.
4. Read only `id,organization_id,waba_id,phone_number_id,status` from the
   connection using the caller's canonical RLS. Require a connected row matching
   the entire reviewed tuple. No provider token columns are selected or decrypted.
5. Read the fixed canonical calling projection with explicit organization and
   line/provider filters.
6. Verify the bearer identity, membership, line access, enrollment and current
   RLS connection mapping again before returning the body. Revocation or drift
   suppresses the response.

The legacy cookie routes keep their existing origin, workspace, authorization
and response behavior. Their recent-event and incoming-call readers were
extracted into `whatsapp-calling-read.ts`, which both wrappers now use. The new
facade does not inject an Authorization shortcut into ambient cookie services.

## Endpoint and typed contract

```text
GET /api/universal/calling/read
```

Call-specific requests supply `organizationId`, `connectionId`, `requestId` and
`action`. The identifiers are UUIDs. `action` is `incoming`, `events` or the separate `lines` directory operation;
`events` additionally requires an explicit opaque provider `callId`. The call ID
retains its exact characters, including valid Base64 `+`, `/` and `=` characters,
and must be URL-encoded by the caller. Duplicate or unknown query parameters are
rejected. There is no POST export or generic action dispatch.

The separate `lines` operation accepts only `organizationId`, `requestId` and
`action=lines`. It returns at most 50 distinct opaque connection UUIDs. It
checks canonical manager or assigned-line access and connected caller-RLS
metadata against the reviewed tuples twice, suppressing changes between reads.
It returns no provider IDs, customer details or credentials. The staging
account screen can explicitly refresh these choices and inspect incoming-call
availability for one choice. Each check obtains a fresh server observation;
results are cleared on scope or lifecycle changes and observed ring windows
expire locally. Nothing is persisted, polled automatically or callable from
these controls.

Both responses include the exact version, request ID, verified user/organization
scope, connection ID and action:

```typescript
type Base = {
  version: 1;
  requestId: string;
  scope: { userId: string; organizationId: string };
  connectionId: string;
};

type Incoming = Base & {
  action: 'incoming';
  call: { id: string; remainingMs: number } | null;
};

type Events = Base & {
  action: 'events';
  callId: string;
  events: Array<{
    id: string;
    event: string;
    direction: 'USER_INITIATED' | 'BUSINESS_INITIATED';
    from: string;
    to: string;
    timestamp: number;
    session?: { sdp_type: 'offer' | 'answer'; sdp: string };
  }>;
  window: {
    seconds: 180;
    complete: false;
    deletionsAuthoritative: false;
  };
};
```

The strict executable schema is shared through
`@business-os/core/universal-calling-read`. Responses are limited to 1 MiB and
50 selected events. SDP remains bounded by the retained 150,000-character limit.
All responses are private/no-store and contain no provider access token or TURN
credential.

### Incoming metadata

The retained query selects the latest unclaimed, unended, ringing,
user-initiated call in the explicit organization/connection and its remaining
60-second window. The new boundary additionally requires the same call's recent
provider offer under the reviewed WABA/phone mapping. An observed accept, reject
or terminate event suppresses the hint. It returns only opaque call identity and
remaining milliseconds, without customer name, number or SDP.

### Per-call events

The retained reader examines its bounded recent webhook window and applies the
existing `eventForConnection` projection. The new facade selects only the
requested call ID. The three-minute window concerns received webhook rows; it
does not assert a complete lifetime history or that every provider timestamp is
recent. An empty list does not prove that a call ended, never existed or was not
started by an earlier request.

Local synthetic `outbound_call` tracking rows are omitted from the new facade.
They identify a connection but do not retain provider phone metadata, so they
cannot independently prove the historical test-line mapping. The retained
cookie routes continue to consume those rows as before. This distinction is
covered by regression tests.

## Client lifecycle

`CallingReadTransport` is constructed for one authenticated epoch and one
explicit connection. It requires the shared `AdmissionLifecycle` implementation.
The client refuses to start outside the foreground and aborts any request that
spans background, focus/visibility, page lifecycle or resume events. This covers
suspended execution even when elapsed clocks or JavaScript timers cannot account
for the whole interruption.

The transport validates scope, line, action, request ID and every event's call
ID; it omits cookies and forbids redirects. It uses the shared bounded HTTP
reader and a 20-second cancellation deadline. An incoming hint loses the entire
observed request lifetime conservatively; a consumed ring window becomes null.
Missing/invalid timing, a retired owner, lifecycle transition, malformed response
or HTTP failure returns `unknown`.

The result is a transient observation, not a retained workspace admission, call
control grant or mutation receipt. It must not be persisted or reused after a
lifecycle/account change. Future live UI must own its request/result lifecycle;
this stage does not implement an incoming-ring service, foreground microphone,
media session, CallKit/PushKit or background notification handler.

## Why controls are excluded

| Existing operation                                           | Recovery/ownership boundary still missing from a universal control adapter                                                                                                                                |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connect`                                                    | Meta supplies the call ID after the outbound POST. Local event tracking and claim occur later; the caller has no immutable original/receipt pair proving a timed-out request's exact outcome.             |
| `pre_accept`, `accept`, `reject`, `terminate`                | A provider call ID is available, but the provider operation precedes local persistence and there is no retained per-operation receipt. A failed response cannot prove non-execution or authorize a retry. |
| `claim`, `release`                                           | Existing SQL conditional transitions bind tenant, line, call and user, but expose no claim/session generation token that distinguishes a later same-user incarnation from a delayed request.              |
| `heartbeat`                                                  | Presence is keyed by tenant, line and user; a delayed older offline/busy update has no session-generation comparison against a newer call session.                                                        |
| `prepare`, permission request, configuration and SIP actions | These may send messages or modify provider state and need their own explicit provider/test-scope and outcome contracts.                                                                                   |
| `ice`                                                        | Credential issuance needs a separately reviewed test TURN resource configuration; it is not part of this metadata read boundary.                                                                          |

The existing cookie operations and canonical state transitions are preserved.
This work does not manufacture idempotency or recovery evidence for them. A
later control adapter must define and test that boundary before exposing those
operations or using them in a retry/replay mechanism.

## Verification limits

Focused server tests cover reviewed tuple enforcement, caller-RLS metadata,
historical provider filtering, fresh post-read checks, strict query/response
bounds, origin rules and the absence of control/provider dispatch. The retained
calling/incoming cookie suites exercise unchanged behavior after extraction.
Client tests cover exact correlation, account/organization retirement,
paused-clock lifecycle interruption, bounded reads, deadlines and consumed ring
windows. These are fixture tests, not a real call, hosted provider, physical
device or production acceptance result.

The recorded local run passed 68 server tests: 48 new boundary cases and 20
retained cookie-route regressions. The client passed 32 cases after the
independent lifecycle finding was corrected. Full universal and core TypeScript,
the focused 31-root backend strict configuration and focused ESLint passed.
The independent reviewer closed the lifecycle finding from source inspection;
its independent rerun is recorded separately when reported. Concurrent shared
UI work and the final repository-wide run have their own acceptance checkpoints.

## Staging conversation reads

The related `GET /api/universal/whatsapp/read` boundary additionally requires
`BUSINESS_OS_UNIVERSAL_STAGING_WHATSAPP_READ_ENABLED=true` and the same reviewed
test-line enrollment. It invokes the existing caller-authorized
`whatsapp_workspace_read` RPC for an exact line, rechecks the authorization
before returning, and projects bounded inbox pages (25 contacts) and recent
threads (100 events). Thread reads bind both the internal contact ID and WhatsApp
ID. Provider IDs, raw payloads, quote metadata and structured call metadata
are not returned. Message bodies are rendered as text; media retrieval,
submission, read receipts, durable storage and background synchronization are
not enabled. No complete-history or deletion-authority claim is made.
The staging account screen offers explicit line discovery, conversation pages
and thread reads; disconnects, account changes and lifecycle transitions retire
the pending observations. This is not production WhatsApp module acceptance.
