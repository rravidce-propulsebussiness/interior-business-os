# Business OS Android applications

Two installable Android applications share the existing hosted Next.js application, authorization and database. The Android device migration is required for hybrid notifications; Meta call authorization is unchanged.

| Target     | Package                          | Behavior                                                                                                                                                     |
| ---------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lite / TWA | `com.propulse.businessos.lite`   | Chrome/compatible browser session, existing web push and WebRTC                                                                                              |
| Hybrid     | `com.propulse.businessos.stable` | Origin-restricted Android WebView, runtime microphone permission, native file picker, authenticated HTTPS downloads, native phone dialer, connectivity retry |

Both use Android API 36 and require Android 8 or newer. Default origin is `https://sghomesinterior.in`; override using the bare HTTPS `businessOsOrigin` Gradle property or repository variable `BUSINESS_OS_ANDROID_ORIGIN`. Build from this directory with JDK 17, Gradle 8.13, Android SDK platform 36 and build-tools 35.0.0:

```sh
cd apps/android-app
gradle :twa:assembleDebug :hybrid:assembleDebug :twa:lintDebug :hybrid:lintDebug
```

The Android APKs GitHub Actions workflow builds and uploads separate debug APKs on a PR touching the Android project. Debug APKs are for device testing, not distribution. A normal hybrid APK requires valid Firebase Android configuration. With no configuration, CI explicitly builds `com.propulse.businessos.validation`, labelled **Business OS Build Check**, and names its artifacts `build-check`. That application cannot update the normal Business OS installation. Local compilation without Firebase also requires `-PbusinessOsCompileOnly=true`. Build signed APKs and AABs from main with the manual release input and a monotonically increasing version code. Configure GitHub Actions secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. Keep the release key protected and backed up. Do not commit keystores or credentials. If enabling Play App Signing, configure the app-signing certificate in addition to the upload certificate as needed.

## Stable Android updates

Business OS Stable starts at 1.0.31. Keep the old test app installed until every unsynced edit and file has been checked. The two Android packages have separate private storage. Sign in and enable sync in Stable. Test builds use a separate application ID. Stable checks the latest GitHub release once a day while the dashboard is online with sync enabled. Long-press a blank area and use **Check for updates** in Sync settings to check immediately. Android requires user confirmation and may ask you to allow installation from this source.

For each update, increase `businessOsVersionCode`, review the build and sign the unsigned hybrid release offline with the same permanent key. Never put the signing key or password in the repository, the release directory or the release notes. With Android build tools 35.0.0 installed, run the following from `apps/android-app` on the signing machine. Use a fresh output directory and substitute the actual release version and reviewed commit.

```sh
apksigner sign --ks "$PRIVATE_KEYSTORE" --ks-key-alias business-os-stable --out signed.apk hybrid-release-unsigned.apk
python3 checks/stable-release.py signed.apk public-release
gh release create business-os-android-31 public-release/Business-OS-Android.json public-release/Business-OS-Stable-1.0.31.apk --latest --target "$REVIEWED_SHA" --title "Business OS Stable 1.0.31" --notes "Android direct installation"
```

Keep the current Android version marked latest. Download both public assets again and verify the SHA-256 digest, version and signing certificate before sharing. The current production Firebase project maps the original repository app ID to the registered Stable Android client. Other projects must provide their own matching client.

## Trusted Web Activity

Configure Hostinger's existing server-side `APP_ORIGIN` and `ANDROID_TWA_SHA256_FINGERPRINTS` (comma-separated colon-delimited SHA-256 signing certificates of the Lite APK, not fingerprints of arbitrary debug builds). Redeploy and check that `/.well-known/assetlinks.json` returns JSON over HTTPS with no redirect. It fails closed without a valid fingerprint and must not be published on unrelated tenant domains. Until Digital Asset Links verifies the installed app, the browser will show its Custom Tab UI rather than a verified full-screen TWA.

Existing web push requires the current VAPID configuration, notification permission and browser support. The browser controls notification delivery and background media lifetime.

## Hybrid scope and release gates

The hybrid wrapper uses the native WebRTC and Android Telecom integration described below. The Lite app uses browser WebRTC. Meta permissions remain enforced by the website and API. Normal `tel:` links open the device dialer without requesting call-log or direct-call privileges. OAuth keeps its PKCE verifier in the WebView and returns through an HTTPS callback. A capable browser uses an authentication-only Auth Tab and verifies the app-domain association itself before returning the result. When no capable browser is installed, the existing Custom Tabs flow requires Android supported links. The released 1.0.14 APK uses browser-based Google account selection; version 1.0.15 uses Android Credential Manager when the native picker is enabled as described below. Firebase delivery, media and Telecom require production configuration and device acceptance; direct camera capture remains a release gate. Browser Web Push is not assumed to work in Android WebView. Blob URLs and redirects (including cross-origin downloads) are not supported by the native downloader. Files are saved using Android's system document picker, without granting broad storage permissions.

Before a production release, test on physical Android devices: signed Lite verification and browser fallback; password login and company switching; existing web push on Lite; normal dialer; incoming and outgoing WhatsApp audio with permission allowed and denied; Bluetooth/speaker and interruptions; app lifecycle/lock-screen behavior; invoice and BOQ downloads; file uploads; offline retry; and tenant isolation. Do not advertise native background calling or FCM delivery until implemented and verified. Backend/website updates are delivered from the existing origin; Android permission or shell changes require a new APK.

## Native notification configuration

Save the Firebase Android configuration for `com.propulse.businessos.stable` as the ignored `apps/android-app/hybrid/google-services.json`, or select a private local file with `-PgoogleServicesFile=/absolute/path/google-services.json`. For GitHub Actions, set `ANDROID_GOOGLE_SERVICES_JSON` as a repository secret, or set repository variables FCM_ANDROID_APP_ID, FCM_ANDROID_PROJECT_ID and FCM_ANDROID_SENDER_ID together with the FCM_ANDROID_API_KEY repository secret. A legacy FCM_ANDROID_API_KEY variable remains supported. A complete environment configuration takes precedence over the file; partial values, a different Android package and mismatched sender/application IDs stop the build. Never use a Firebase service-account file in the APK. On the server set FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY using a dedicated Firebase Messaging service account. The private key is server-only. Apply the committed Android device migration through the normal database deployment process before enabling alerts. Sign in, open WhatsApp Calling and enable alerts. The hybrid app registers its device to the current company, refreshes registration when the calling screen checks status, and shows generic notifications with a bounded lifetime. Incoming notifications open the existing call answering screen; they do not themselves accept or reject the Meta call. Native background media and OAuth handoff require signed physical-device acceptance.

## Native calling (hybrid)

The hybrid call controls now use the Android WebRTC SDK and a microphone foreground service, while Lite and ordinary browsers retain their existing browser WebRTC path. The service calls the same permission-checked signaling API, gets a short-lived ICE configuration, negotiates audio-only non-trickle SDP, claims incoming calls, polls for remote answers and termination, sends agent presence, and releases media on completion. The foreground notification includes an End Call control; the web page can show native status and mute/speaker controls. Incoming alerts still require an explicit user tap and a fresh authorized call lookup. Native calls are not started automatically by push or on boot. Test real incoming/outgoing calls, media, screen lock, app switching, device audio routing, remote hangup, and authorization on physical devices. Android Telecom is integrated using Core-Telecom for accepted incoming and user-initiated outgoing calls. The app is not a default SIM dialer. System audio endpoints, mute, and disconnect events are linked to the native call service. Incoming push alerts remain notification-based until the agent explicitly answers; no push can silently start microphone capture. Hold is not advertised, and simultaneous calls are not supported.

## Business OS 2.0 physical-device Google sign-in test (temporary)

The isolated v38 debug APK is `com.propulse.businessos.stable.test` with the local-first workspace runtime. The verified [v38 QA build](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51602751965) reports signer SHA-1 `59:58:4E:CC:02:9E:37:18:5D:41:BD:7E:6B:19:78:93:5C:D7:60:32` and SHA-256 `C7:00:EB:65:A2:AA:F6:3D:D5:E6:D2:5C:49:02:10:5D:9C:60:C6:62:03:C2:A1:34:F7:A9:19:30:2E:E8:1F:B1`.

For **native** Credential Manager sign-in, register a separate Android OAuth client in the same Google Cloud project as the existing Supabase **Web** client, with this exact test package and SHA-1. Keep `ANDROID_GOOGLE_WEB_CLIENT_ID` on the website set to the existing **Web** client ID; do not replace it with the Android client or change the existing Original/Stable registration. An `enabled:true` response from `/auth/android/google` confirms only server readiness, not that the test APK was registered in Google Cloud.

For **browser/Auth Tab fallback**, Android must verify the HTTPS callback association. Only when explicitly testing this reviewed APK, set `ANDROID_STABLE_TEST_SHA256_FINGERPRINTS` on the website's trusted server to the exact SHA-256 shown above and deploy the website. The `/.well-known/assetlinks.json` route deliberately excludes the test package by default, validates every SHA-256, and never associates the test certificate with the production packages. The production host and release fingerprints remain unchanged. Do not set this variable for unrelated debug builds. Debug certificates can differ across CI runs: verify the actual installed APK fingerprint first. Remove the temporary variable after device acceptance.

Verify the deployed response contains a statement for `com.propulse.businessos.stable.test` with that SHA-256, then on the phone run `adb shell pm verify-app-links --re-verify com.propulse.businessos.stable.test` and `adb shell pm get-app-links com.propulse.businessos.stable.test`. The app already has an HTTPS callback intent filter for `/auth/android/callback`. Test both native selection and explicit **Continue in browser** fallback. Neither route should be considered validated until a Google login actually returns an authenticated dashboard on the physical device.

## Provider sign-in configuration

Use `ANDROID_STABLE_SHA256_FINGERPRINTS` to override the production Stable association. The original package still uses `ANDROID_HYBRID_SHA256_FINGERPRINTS`. Add the exact configured origin plus `/auth/android/callback` to the Supabase OAuth redirect allowlist. Verify the installed APK's HTTPS association and sign-in return on a physical device. The certificate must belong to the actual installed APK; a local test signer and a production signer may differ. Preserve the original signing key to update an existing installation without uninstalling it. The code returns to the existing authenticated callback without putting access or refresh tokens in the link.

Version 1.0.14 selects Auth Tab by browser capability before checking Android's supported-links setting. It prefers the default browser when supported, then checks other installed Custom Tabs providers. Auth Tab verifies the HTTPS domain association in the browser and returns the authorization result directly to the Activity; it does not depend on Android routing an App Link. The legacy Custom Tab flow still requires supported links on Android 12 and newer. A failed Auth Tab verification does not grant a session or silently switch to that legacy flow. PKCE and the exact callback origin, path and pending-flow checks apply to both paths.

### One WhatsApp workspace online and offline (1.0.18)

The WhatsApp tab, Chats button and message notifications all open the existing website workspace. Previously issued intents to `NativeChatsActivity` forward to that same route, preserving the selected business line and conversation. There is no separate plain Android inbox. Cached base documents reconcile validated conversation parameters on the client, including a notification opened while the workspace is already visible, without replacing an active call's document.

The hybrid stores authorized dashboard documents and their static assets, scoped to the signed-in user, company and module permissions. Offline link and client-router navigation use the saved document at the original HTTPS address; a React Server Component request is never given HTML to parse. A transient connection failure does not make cached data a sign-in failure. A successful authenticated cookie refresh preserves the verified cache identity; an unrelated session change cannot reuse another account's saved data.

Saved conversations use the same inbox, message cards and composer. Mobile history retains the original rich-message body for the web renderer, while the older readable `body` remains compatible with earlier APKs. Downloaded documents open through their existing phone copy. Opening a conversation prioritizes its history sync; background sync continues the remaining conversations. Data that has never reached the phone still requires an initial connection.

An offline text send is acknowledged only after the encrypted local queue saves it. Its stable local ID remains visible as queued and is reconciled when connectivity returns. The serialized uploader retains its existing authorization and uncertain-delivery protections; a network failure after a possible send is not blindly replayed. Calls, first-time downloads and server-only operations still require a connection.

Notification registration distinguishes a confirmed subscription from a pending network retry and from Android presentation permissions. Loss of connectivity preserves an already confirmed, session-scoped registration; new registrations wait for reconnection. Genuine authentication, authorization and server-configuration errors remain visible. Returning to the foreground or reconnecting retries eligible pending registration without a false success or repeated enable prompts.

Release checks cover the real web components with isolated network/native bridges, offline router and queue behavior, saved inbox translation, legacy notification intents, registration state and existing call-notification regressions. Physical-device acceptance must still exercise cold launch, switching between dashboard and WhatsApp while disconnected, opening a saved conversation/document, queued text and reconnect, and account/company switching. Automated tests do not place customer calls or send customer messages.

### Incoming call alerts (1.0.17)

Incoming calls use one unsilenced, high-importance notification for both the ringing foreground service and its notification fallback. Android owns ringtone and vibration playback; there is no second background ringtone player. Repeated delivery keeps the original call deadline, and Answer, Decline, remote termination or expiry removes the ringing notification. The previous service notification used `setSilent(true)`, which also suppresses heads-up and full-screen presentation.

The main app's alert notice and WhatsApp Settings show the current Android presentation requirements separately from the server push subscription. **Enable full-screen calls** opens Android's app-specific special-access page when needed. Blocked notifications and reduced call-channel importance open their corresponding settings. Returning reads the actual local capabilities again; opening settings never grants access, re-enables alerts, or changes the user's channel choices.

With the required access and high-importance call channel, Android normally opens the incoming screen while locked or screen-off, and shows a heads-up call alert while the phone is in use. DND and device notification settings still apply. Validate both states on the release device; automated notification-object and service-lifecycle tests cannot verify an OEM's SystemUI rendering.

References: [Android full-screen intent limits](https://source.android.com/docs/core/permissions/fsi-limits) and [NotificationCompat.Builder.setSilent](<https://developer.android.com/reference/androidx/core/app/NotificationCompat.Builder#setSilent(boolean)>).

### Native call screens (1.0.16)

Incoming, outgoing and active native calls use a dedicated caller screen with a large default avatar, caller name, status or connected duration, and mute/speaker/end controls. Incoming notification actions open the native answer/decline screen; microphone access begins only after Answer and the existing authorized offer checks. Android decides whether an incoming call may appear over the lock screen. When full-screen call access is unavailable, the actionable notification still opens the same screen. WhatsApp Settings provides the call-notification settings entry.

An outgoing Call tap first invokes the server's `prepare` operation. The app creates no media until the server returns both `state: ready` and `ready: true`; the existing connect operation independently checks Meta again. Waiting uses read-only permission checks, never automatic repeat permission messages. Cancelling, leaving the screen, a changed session, or the two-minute continuation deadline prevents a late response from starting audio. Readiness can reflect Meta's applicable calling eligibility and does not always mean a customer explicitly approved a request. Call records in native conversations show actual direction, outcome and duration and support an explicit call-back action through the same readiness flow.

Physical-device acceptance remains required for incoming calls while locked/unlocked, Android full-screen access allowed/denied, microphone allowed/denied, cancel during preparation, late permission responses, call duration, mute/speaker/Bluetooth, and call termination. No automated test places a real customer call.

### Native Google account picker (1.0.15)

The hybrid implementation can use Android Credential Manager for an explicit Google sign-in tap. The hosted `/auth/android/google` endpoint advertises this capability only when `ANDROID_GOOGLE_WEB_CLIENT_ID` is configured. Keep that setting empty until the Google registration below is complete. An absent or disabled endpoint preserves the released browser sign-in flow. Cancelling the native picker stays in the app; a native error offers an explicit browser alternative. The ProPulse OAuth provider continues to use Auth Tab.

The Google ID token goes directly from the Android activity to the fixed HTTPS application endpoint in a JSON POST. A fresh cryptographically random nonce binds the request: Google receives its SHA-256 hash and Supabase receives the raw value for verification. Supabase verifies the token and creates the normal website session. The endpoint sets the existing SSR cookies, which the app installs in its WebView before loading the permission-selected dashboard or client portal. Tokens do not appear in a navigation URL, a JavaScript bridge, logs or saved instance state. Website sign-in, account membership and project authorization continue using the existing Supabase rules.

Complete these steps before enabling the endpoint or distributing a native-picker APK:

1. In Google Auth Platform, select the project containing the **existing Web application OAuth client used by Supabase Google sign-in**. Firebase Messaging configuration alone does not register a Google sign-in client; the Firebase project may be different.
2. Create or verify an **Android** OAuth client for `com.propulse.businessos.stable` with the SHA-1 fingerprint of the actual distributed APK. Use the Google Play app-signing certificate if distributing through Play App Signing, rather than assuming the upload certificate is the app signer. Register separate debug certificates only when testing those builds.
3. Use the existing **Web** client ID as `ANDROID_GOOGLE_WEB_CLIENT_ID` on the Business App server. Preserve the current Google provider and secret in Supabase. If the deployment uses additional client IDs, follow Supabase's Google provider configuration and retain the existing Web client first; keep nonce verification enabled.
4. Deploy the endpoint and confirm its response is `{ "enabled": true, "clientId": "<web-client-id>" }`. Never put the Google client secret, a service-account key, or a Firebase server credential in this response or in the APK.
5. Build a new monotonically versioned APK with the existing signing key. Test the native picker, consent, cancellation, retry, the resulting authenticated dashboard, client-portal routing, sign-out/account changes and explicit browser fallback on a physical device before calling the release complete.

The privately distributed 1.0.13 and 1.0.14 APKs share signing SHA-1 `8D:8B:17:51:A6:E1:F3:A7:51:32:97:91:21:81:05:B5:4E:7E:D5:EE`. The certificate fingerprint is public identification, not the signing key. Keep the private signing backup private. Verify Google registration and physical-device login for each release; compilation alone does not establish that either succeeded. Version 1.0.15 uses the same signing key and can update the privately distributed 1.0.13 or 1.0.14 installation in place.

References: [Android Credential Manager](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation), [Google client authentication](https://developers.google.com/android/guides/client-auth), and [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).
