# Native calling and notification source inventory

## Source preservation

This is a read-only source audit of the current main head and the retained heads
of PRs 748, 755, 756 and 757. The main ref was checked again through GitHub on
2026-12-25. No branch, PR, native dependency or production configuration was
changed for this inventory.

| Reference | Commit                                     | Kotlin files in repository | Swift files in repository |
| --------- | ------------------------------------------ | -------------------------: | ------------------------: |
| main      | `2162fc05c75f2950621a34c6f14dd3403b1cb20d` |                         67 |                         0 |
| PR 748    | `63a98e194595b4f1194a90f97ecbf9553ab0707f` |                        440 |                         0 |
| PR 755    | `155014513de439de29d2c129a756825f5e8d9d61` |                        443 |                         0 |
| PR 756    | `64a87ea82990af8786702609f530df3a57d898bf` |                        445 |                         0 |
| PR 757    | `3b8522b77cf66c5c98e465d981df020676fa2ef5` |                        453 |                         0 |

The accompanying `native-call-notification-source-inventory.json` audit artifact
records exact Git blob IDs for 52 selected Android call, notification, session
dependency and canonical backend files. Fifty-one selected files have identical
blobs across all four PR heads. The Android manifest is the exception. Thirty-five
selected files also match main exactly. Counts concern this stated selection;
they are not an assertion that every file or every feature in the PRs is
equivalent. No existing Swift calling implementation was found in those refs.

## Reusable Android behavior

The retained implementations are under
`apps/android-app/hybrid/src/main/java/com/propulse/businessos/hybrid/`.

| Source                                                                       | Existing responsibility                                                                                         | Universal reuse boundary                                                                                                                                              |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NativeCallMedia.kt`                                                         | Audio-only WebRTC peer, SDP negotiation, audio capture/playout and recording hooks                              | Native media implementation can be adapted; preserve its `SalesAudio`/recording-notice dependencies and consent/policy checks rather than silently enabling recording |
| `NativeTelecomCall.kt`                                                       | AndroidX Telecom call lifecycle, answer/end/hold, mute and audio endpoint controls                              | OS integration should become a narrow native module with scoped events and command IDs                                                                                |
| `NativeCallService.kt`                                                       | Foreground microphone, one-call ownership, signaling poll/heartbeat, media and cleanup                          | Preserve the service lifecycle, but supply an explicit bearer signaling port before reusing it                                                                        |
| `IncomingRingService.kt`, `IncomingCallActivity.kt`, `CallActionActivity.kt` | Incoming-ring lifetime, OS affordances and action routing                                                       | Reuse required system behavior; keep ordinary business screens in the shared React application                                                                        |
| `BusinessMessagingService.kt`                                                | FCM token events, current-owner checks, hint expiry, generic call alerts, private preview budget and stop hints | Preserve account/registration generation checks and redacted lock-screen handling before adding universal background delivery                                         |
| `AndroidAlertRegistration.kt`, `AlertRegistrationJob.kt`                     | Authenticated registration generations, deferred repair and identity-bound refresh                              | Policy is reusable; the existing CookieManager/WebView transport is not the new bearer transport                                                                      |
| `NativeSessionBinding.kt`, `PhoneSync.kt`, `ChatFiles.kt`                    | Session-to-scope association and ownership retirement                                                           | Compare behavior with the universal auth epoch and scoped storage; do not maintain a second independent account owner                                                 |
| `CallPermissions.kt`, notification readiness/settings tests                  | Explicit microphone/notification readiness and user-driven settings                                             | Port policy and tests; verify actual OS behavior on physical devices                                                                                                  |

The retained `NativeCallApi.kt` is not a portable bearer client. Its request
method reads CookieManager, supplies Cookie/Origin headers, validates
`X-Workspace-Scope`, inspects Set-Cookie transitions and coordinates WebView
session adoption. Copying it into the universal app would reintroduce an ambient
browser session. Its fixed server contracts can be reused through an explicit
request-context port instead.

The old Android Gradle file pins `androidx.core:core-telecom:1.0.0`,
`io.github.webrtc-sdk:android:150.7871.10`, Firebase Messaging `24.1.2` and
Kotlin coroutines `1.10.2`. These are inventory facts, not a recommendation to
add them unchanged to Expo SDK 58. Their native ABI, autolinking, manifest and
device behavior must be checked against the locked React Native toolchain
before dependency changes. The retained app's compile SDK is 36; the universal
app correctly retains its independently required compile SDK 37.0 / target 36.

## Existing server authority and signaling

The canonical route is `apps/business-app/src/app/api/whatsapp/calling/route.ts`.
Read actions include ICE configuration, events, history, queue, permissions and
settings. Fixed mutations include permission requests, preparation, connection,
pre-accept/accept/reject/terminate, claim/release, heartbeat and disposition.
Configuration and SIP administrative actions require stronger manager access.

`whatsappContext` obtains the current canonical organization context and the
`whatsapp_access` RPC result. A non-manager must have the relevant assigned
line. Configuration actions use the `accounts` check. The existing POST route
also enforces same origin; supplied workspace headers must match the current
user and organization. Connection lookups remain organization-bound and
server-only provider credentials are decrypted only on the server.

The underlying role-line migration is
`20261221153000_whatsapp_role_lines.sql`. Its manager and shared-line functions
check active profile, membership and organization status; shared lines must be
connected and branch-restricted memberships/roles cannot become organization
managers. `whatsapp_push_recipients` is service-role-only and evaluates those
rules for the current line's recipients. The registry migration
`20261218093329_android_push_devices.sql` denies ordinary client table access.

The incoming endpoint returns only recent, eligible incoming-call metadata.
The notification-preview endpoint independently verifies organization and line,
then returns a bounded call/message preview for the identified recent event.
Android push delivery contains generic data hints, not customer text. CRM's
`workspace_refresh` wake-up contains no tenant, lead, user or link and requires
a fresh authorized CRM read on the device before display.

These existing cookie endpoints remain in place. The new fixed
[Android registration boundary](v3-universal-notifications.md) is the first
staging bearer seam; a fixed read-only calling observation boundary is now documented in
[v3-universal-calling.md](v3-universal-calling.md). There is no generic bearer
forwarding route or new call-control adapter.

## Smallest next shared adapter

The registration seam reuses the installed Expo notifications device-token API
without adding native dependencies. It is explicit, scope-bound, staging-only
and currently disconnected from live UI and background delivery. The ordinary
telephone dialer remains independently available through the existing platform
service.

For actual WhatsApp audio calls, the next backend step should extract a fixed
set of signaling operations behind a freshly verified request context, retaining
the same organization, line, claim, heartbeat and recording-policy checks. It
must keep call owner, operation and response identity explicit; a timed-out
signaling mutation must not be retried automatically as though it did not occur.

Once that contract is tested, an Android native module can adapt the preserved
media/Telecom/service code and publish scoped call-state events to one shared
React calling screen. It should expose the necessary OS actions and lifecycle,
not a second business UI, independent data store or authentication owner.
Incoming notification handling needs its own account/registration ownership and
stale-event tests before that module is enabled.

The audited PRs contain no Swift/CallKit/PushKit counterpart to reuse. iOS call
and VoIP notification support is therefore a separate missing native adapter,
with explicit lifecycle, provider and physical-device acceptance work. An APNs
device token from Expo is not proof of CallKit/VoIP delivery support.

## Acceptance still outstanding

No physical call, notification delivery, token rotation, cold-start incoming
call, process death, Bluetooth/audio routing, microphone permission, background
execution, CallKit/PushKit, provider configuration or production rollout was
verified by this source inventory. Existing code and equal blobs establish
preservation, not universal runtime parity. All affected module parity rows
remain unverified until their specific acceptance tests pass.
