# WhatsApp Cloud API onboarding

ProPulse Business OS is the software platform. SG Homes and every other company
are separate customer workspaces, each with its own website, leads, projects,
WhatsApp account, numbers and automations. The shared provider app is Propulse
Messaging; using it does not give a customer access to any other workspace.

This integration connects each company workspace to its own WhatsApp Business Account through Meta Embedded Signup. It does not ask customers for a Facebook password or verification code.

## Customer onboarding

1. Register and verify a Business OS account, then create or select the customer's own company workspace.
2. Open **WhatsApp**. A new workspace displays the connection screen immediately. Existing workspaces can open **Settings**, or use `/dashboard/whatsapp?tab=settings`.
3. Confirm the company name shown above **Connect WhatsApp with Meta**.
4. The customer uses their own Facebook administrator account in Meta's popup, verifies their business phone, and selects their own business portfolio and WhatsApp assets.
5. Business OS exchanges the code on its server, checks the selected assets, subscribes to webhooks, and encrypts the customer's token in that company's connection row.
6. Finish phone registration if Meta requires it, configure the payment method in Meta, and test an inbound message and reply before enabling automations.

Do not share SG Homes' login, WhatsApp token, number or connection with another
customer. The signup request includes the initiating workspace ID; the server
rejects it if the selected company changes while the Meta popup is open.

## Server configuration

Set these on the Business OS server only:

- `META_APP_ID`: Propulse Messaging app ID (`1600905461082113` for the verified production provider).
- `META_APP_SECRET`: Meta App Secret. Keep private.
- `META_EMBEDDED_SIGNUP_CONFIG_ID`: WhatsApp Embedded Signup v4 configuration ID (`2157491381506792`, ES Config, as observed in the production app's Integration Helper on 2026-11-28). Keep this distinct from a Lead Ads login configuration.
- `META_GRAPH_API_VERSION`: supported Graph version in the form `vNN.0`.
- `WHATSAPP_TOKEN_ENCRYPTION_KEY`: 32 random bytes encoded as 64 hexadecimal characters. Generate a new value for each environment and store it only in the host's secret/environment settings.
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN`: a separate random verification string; do not reuse the app secret.

The signup route exchanges the one-time Meta code on the server, verifies the WABA and selected phone number with Graph API, subscribes the app to the WABA, and stores the returned token using AES-256-GCM. The browser receives only a success status and safe account metadata. Webhook POST requests are checked against Meta's `X-Hub-Signature-256` before events are stored. Webhook event rows are service-role only and have a 30-day expiry field.

## Meta configuration and release gates

- Use Development mode and app roles for pre-release tests. Customer onboarding requires the app to be Live and the relevant permissions approved for Advanced Access.
- Configure the app webhook callback as `https://sghomesinterior.in/api/webhooks/whatsapp`, use the server verification token, and subscribe the WhatsApp product to `messages` and status fields needed by the product.
- Embedded Signup and Graph API calls require HTTPS.
- On 2026-11-28, Meta showed **Verified Tech Provider**, **Completed Onboarding**, and **You can use this app in production now** for Propulse Messaging. The previously approved WhatsApp permissions are separate from the Lead Ads/Page permission request, which is under review. Recheck these gates in Meta before release; approval does not prove a new customer's signup works end to end.
- App Privacy Policy, Terms, and Data Deletion URLs must be publicly reachable and reviewed against actual data handling before production release. The related Business OS pages are in a separate review pull request.

## Current product boundary

The WhatsApp workspace handles the inbox, templates, and WhatsApp automation replies. The generic automation builder remains separate and does not send WhatsApp messages.

## Connections and numbers

- Each connected phone number has its own row and encrypted token, so one WhatsApp Business Account can hold several numbers.
- A number can be connected to only one company at a time. Disconnect it there before connecting it to another company. Disconnected rows stay so message history keeps its connection.
- Webhook changes go to the number named in `metadata.phone_number_id`. Numbers with no live connection are ignored. Changes with no number are stored as account-level events and never enter an inbox.
- Apply `20261128125937_whatsapp_customer_onboarding_connections.sql` before or with this code. It also upgrades legacy WABA-scoped deployments without deleting disconnected duplicate connection/history rows. The earlier `20261107000000_whatsapp_multi_number_connections.sql` alone cannot upgrade such duplicates.

## Troubleshooting Meta errors

Routes return a plain message and `metaCode` when Meta supplies one, with status 424 for Meta failures and 500 for internal failures. Do not use 502 or 504 here: Cloudflare replaces those with its own HTML page and hides the message. Server logs record `whatsapp_meta_error` with the HTTP status, code, subcode, and `fbtrace_id` only. Meta's own error text and tokens are never logged or returned, because that text can contain account details.

## WhatsApp voice calling

A dedicated `Calls` tab and the contact-header Call action now use the official Meta call-settings, call-permissions and call-signaling endpoints. Calls are not automatically activated on any connected business number.

To run a controlled calling test:

1. In Meta WhatsApp Manager select the target phone number under **Account tools > Phone numbers > Calls**. Verify that the number is eligible (Meta requires the 2,000-conversation messaging tier for production calling) and that the app has the required advanced permissions.
2. In Meta for Developers subscribe the app's **WhatsApp Business Account** webhook to the **calls** field. Keep the existing `https://sghomesinterior.in/api/webhooks/whatsapp` endpoint and signature verification. Do not create an unverified second webhook.
3. Open Business OS > WhatsApp > Calls, choose the exact number, and refresh Meta status. When Meta reports `NOT SET`, `NOT_SET`, `NOT_CONFIGURED` or `DISABLED`, a workspace user with `automation.manage` permission can click **Activate with Meta (private)**. This requests `calling.status=ENABLED` with `call_icon_visibility=DISABLE_ALL`, so it does **not** advertise an untested public call button. If the action is rejected, check the business phone number's Meta eligibility tier and app access. After approval, configure a TURN relay and subscribe the `calls` webhook field, keep an agent online, then explicitly use **Show customer call button**. Use **Hide customer call button** when the team is offline.
4. Open a customer chat, select **Call**, and refresh call permission. Inside the 24-hour window the app sends Meta's interactive request. Outside that window, select an approved `CALL_PERMISSION_REQUEST` template; one can be submitted from the Calls tab and used after Meta approves it. Direct outbound calls without Meta-approved permission are blocked in both the browser and server.
5. Test incoming Answer/Decline, outbound connect, mute, termination and audio in Chrome on HTTPS with microphone access. Incoming signals are polled from the signed, service-role-only webhook queue; the browser never receives Meta tokens. SDP is limited to recent call events and is returned only to callers holding `automation.manage`.
6. Keep at least one Calls tab online. The durable queue uses atomic ownership so only one agent can answer a call, records call history and duration, and supports outcomes/notes. Enable **Closed-app call alerts** on each agent device if background notifications are required.

**Limitations before production launch:** Browser WebRTC still requires an authenticated TURN relay on restrictive networks. Push delivery depends on the browser/OS push service and cannot guarantee that an agent answers; iOS/iPadOS requires the installed web app. Centralized media recording, QoS monitoring and automated end-to-end audio tests are not provided. Do not advertise 24/7 calling until agent coverage, TURN connectivity and Meta eligibility have been validated. Do not turn on the public call button for an unstaffed number.

### Closed-app call alerts

Generate a VAPID key pair once, store it server-side, redeploy, then let each agent enable alerts from the Calls tab:

```dotenv
WHATSAPP_VAPID_PUBLIC_KEY=<URL-safe public key>
WHATSAPP_VAPID_PRIVATE_KEY=<private key>
WHATSAPP_VAPID_SUBJECT=mailto:admin@example.com
```

Subscriptions are scoped to the organization, WhatsApp connection, user and browser endpoint. A signed incoming-call webhook creates the durable call row before notifications are sent. Notification payloads do not contain the customer's number.

### SIP/PBX mode

The Calls tab can configure Meta SIP signaling with a TLS PBX hostname, port (normally 5061), optional trunk group/context and lifecycle webhooks. After enabling it, reveal Meta's generated SIP password and configure the trunk in the PBX. SIP mode is exclusive: Meta's browser/Graph call-signaling endpoints cannot be used for that number until SIP is disabled. PBX reachability, certificates, firewall policy, media handling, recording and emergency routing remain the PBX operator's responsibility.

### WebRTC relay configuration

The Calls workspace first asks its authenticated server endpoint for ICE servers. By
default it uses STUN only, which is **not reliable on restrictive mobile and
office networks**.

**Recommended: Cloudflare Realtime TURN.** Shared hosting cannot run a TURN
server (it needs open UDP ports), so use Cloudflare's managed relay:

1. Cloudflare dashboard → **Realtime** → **TURN Server** → **Create** a TURN key.
2. Copy the **Turn Token ID** (32 hex characters) and the **API Token** shown once.
3. Set these **server-side** variables on Hostinger, then redeploy:

```dotenv
WHATSAPP_TURN_CLOUDFLARE_KEY_ID=<32-hex Turn Token ID>
WHATSAPP_TURN_CLOUDFLARE_API_TOKEN=<API token for that key>
```

For every call the server asks Cloudflare for credentials that expire after
60 minutes; the API token never reaches the browser. Port-53 TURN URLs are
dropped because browsers block them. If Cloudflare is unreachable the call
falls back to STUN (and coturn, if configured) instead of failing outright.

**Alternative: self-hosted coturn.** Provision an external coturn server
(or a compatible managed TURN service using the coturn REST shared-secret
credential scheme). Configure **server-side** environment variables:

```dotenv
WHATSAPP_TURN_URLS=turn:relay.example.com:3478?transport=udp,turns:relay.example.com:5349?transport=tcp
WHATSAPP_TURN_SHARED_SECRET=<long-secret-matching-the-turn-server>
```

The TURN server must use its REST/shared-secret authentication mechanism
(`use-auth-secret` and `static-auth-secret` in coturn). HTTPS/TLS certificate
management and UDP/TCP firewall access remain the relay operator's
responsibility. Credentials issued to browsers expire after 60 minutes. The
shared secret **must not** have a `NEXT_PUBLIC_` prefix or be exposed in
client bundles. Restart the Business OS server after setting these variables.

If a managed provider only supports permanent usernames/passwords or its own
token API, use its supported short-lived credential integration rather than
pasting static TURN credentials into the browser or these variables.

**Operational readiness:** enable the Meta `calls` webhook field, verify the
number's Calling API status, ensure agents are online to answer, configure
TURN, then place a real inbound and outbound call and confirm audio in both
directions. The UI alone cannot establish that Meta has activated calling.
Incoming calls now send `pre_accept` before `accept` with the same complete
(non-trickle) SDP answer.

### Calling shows NOT SET

Meta does not automatically enable Calling API on a new business phone number. A number with a status of `NOT SET` is not yet ready for customer calling; customer permission checks and call attempts will fail until the business number is activated. The Calls tab now displays a deliberate private activation action for this state. Meta currently requires at least the 2,000 business-initiated conversation limit (the _messaging tier_, not that many actual daily messages) for production Calling API access. If Meta refuses activation, check the phone's Calls tab in WhatsApp Manager, its messaging limit, and the app's advanced `whatsapp_business_management` permission. Never bypass these checks or claim eligibility based on a connected messaging number alone.

The public call icon is deliberately **not** turned on by the first activation request. Publishing it requires a configured TURN relay and separate human confirmation that call webhooks and agents are ready. The server cannot establish from a missing call event alone whether Meta's `calls` field is subscribed, and the business number must be tested end-to-end before a production launch.
