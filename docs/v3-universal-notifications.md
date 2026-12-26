# Universal Android notification registration — staging boundary

The universal app now has an explicit Android/FCM registration adapter. It uses
the existing Business app device registry and recipient rules. The adapter itself does not request notification permission, register a device
automatically, receive messages, display call UI or start a background worker. No live device was
registered while implementing or testing this adapter.

The fixed endpoint is:

```text
POST /api/universal/notifications/android-registration
```

## Authentication and eligibility

All [universal API staging configuration](v3-universal-api.md) is mandatory:
`APP_ENV=staging|development`, the explicit feature switch, a valid organization
allowlist, the configured browser origin and a provider-verified bearer token.
The organization must be allowlisted before membership, access or registry
operations. The body user must equal the provider-verified user. Cookie-only
requests and cross-origin browser requests are rejected.

Eligibility follows the retained Android route: the current user must be a
canonical WhatsApp manager or have an assigned shared line, or have current
organization-wide `lead.view` permission **and** the `crm` module entitlement.
Branch-only CRM grants cannot authorize registration for the organization.
The adapter calls the existing `whatsapp_access` RPC through the caller's
public-key bearer client; it does not infer an owner role from a role name.

The registry itself remains server-only. Its existing server credential is used
only after those checks. No service key, FCM credential or device token is
returned to the application. Server FCM configuration remains the existing
`FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL` and `FCM_PRIVATE_KEY`. A reviewed development
package and matching Firebase project must be configured separately before a
physical device test; this work creates neither provider configuration nor real
test accounts.

## Wire contract

Only UTF-8 `application/json` is accepted. The server limits the actual request
stream to 8,192 bytes, rejects compression, and checks any declared length
against the received bytes. No query parameters or additional JSON fields are
accepted. The device token must be 20–4,096 characters from `[A-Za-z0-9:_-]`.

```typescript
type Request = {
  version: 1;
  requestId: string; // UUID; response correlation, not an idempotency receipt
  scope: { userId: string; organizationId: string }; // UUIDs
  action: 'subscribe' | 'unsubscribe' | 'status';
  device: { platform: 'android'; provider: 'fcm'; token: string };
};

type Response = {
  version: 1;
  requestId: string;
  scope: { userId: string; organizationId: string };
  action: 'subscribe' | 'unsubscribe' | 'status';
  subscribed: boolean;
};
```

Successful responses use HTTP 200 and private no-store headers. A subscription
confirms `subscribed:true`; removal confirms `false`; status can return either.
The response echoes the request ID, action and verified scope, never the token.
An unavailable FCM server configuration returns a generic 503 for subscription
or status. Explicit scoped removal remains possible without FCM configuration.
An existing token owned outside the exact scope returns a generic 409 on
subscription. Invalid input, identity and authorization use the standard
400/401/403 boundary; actual size and media failures use 413/415. Database and
provider details are suppressed.

## Preventing a staging token from changing another scope

The existing registry has one globally unique token. Its retained cookie route
can transfer that token with a normal upsert, and its unsubscribe operation is
bound to the user. The new staging route deliberately uses stricter operations:

1. Subscription inserts only if the token is absent. A uniqueness conflict does
   not overwrite the existing owner or organization.
2. Refresh updates only the exact token, user and organization. If the token is
   not present in that scope, registration is not confirmed.
3. Status and removal use the same exact three filters.

The refresh is a conditional database statement, so a legacy caller transferring
ownership between insert and refresh cannot cause the staging request to update
the new owner. The operations are not a new multi-statement business transaction
or an immutable registration receipt. A later legacy operation may change the
registry again. The caller must not treat a response as perpetual permission to
show customer data.

`androidDeviceRegistration` implements both policies explicitly. The retained
cookie route selects `legacy`; the new route selects `scope-bound`. Existing
cookie origin, context, response and error behavior are preserved.

## Client ownership and uncertainty

`AndroidNotificationRegistration` consumes the `NativePushToken` already
produced by the explicit Expo device-token API. It accepts only Android/FCM;
iOS/APNs tokens do not cause authentication or network work. The ordinary
telephone dialer remains independent.

A constructed transport belongs to one authentication epoch. Login, logout or
organization changes retire that owner, including a change away and back to the
same account. It checks ownership before dispatch and after each asynchronous
boundary; it validates the entire response shape and its exact scope, action
and request ID. Cookies are omitted and redirects are forbidden. The shared
bounded HTTP reader limits responses to 8,192 bytes. A 20-second deadline settles
provider, network or response reads even when a platform adapter ignores abort.

The result is `confirmed` or `unknown`. Non-200 responses, invalid responses,
timeouts and retired sessions do not prove that a registration or removal did
not happen. The transport does not automatically retry, unregister another
scope, persist a success across sessions or start token-refresh listeners.
An explicit staging-account UI invokes it on a physical Android device only.
Registration requests OS permission through the native platform; status and
removal use the current token without requesting permission. The HTTP transport
starts only in the foreground, after any permission prompt, and aborts on every
subsequent lifecycle transition. Confirmed display text is cleared on lifecycle
changes. Results remain transient; a retired authentication epoch cannot display
or dispatch a late result. This is not a receiver or delivery implementation.
Logout, token rotation, stale-delivery rejection,
background execution and process-restart behavior still require an explicitly
reviewed integration and physical device acceptance.

## Delivery remains independently authorized

The existing Android WhatsApp sender filters recent device rows by organization
and asks `whatsapp_push_recipients` for current active managers or members
assigned to the relevant connected line. It sends data-only hints without
customer identity or message text. The existing private preview endpoint
checks current organization/line access before returning a bounded preview.
CRM refresh sends only `{kind:'workspace_refresh'}`; an authenticated CRM read
on the receiving device must decide whether any notification can be displayed.
Registration alone grants neither of those reads.

The universal app has not yet ported the legacy Android cold-start owner checks,
incoming-call OS services, preview budgets or token-repair jobs. There is no
universal CallKit/PushKit or APNs registration/delivery implementation in this
stage. Source reuse and remaining work are recorded in
[the native calling inventory](v3-native-calling-inventory.md).

## Verification scope

The new server boundary has 39 focused tests. The four retained cookie-route
tests and 66 fixed gate tests also pass after sharing the bounded JSON reader:
109 tests across those three files. The new client has 32 tests covering exact
correlation, account/organization retirement, uncertain outcomes, unsupported
tokens, body bounds and adapters that ignore cancellation. Full universal
TypeScript, the focused backend strict configuration and focused ESLint pass.
These tests use fixtures and a scoped registry model. They do not establish live
FCM delivery, hosted staging behavior or a physical Android/iOS acceptance pass.
