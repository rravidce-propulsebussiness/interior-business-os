# Business OS Android applications

Two installable Android applications share the existing hosted Next.js application, authorization and database. The Android device migration is required for hybrid notifications; Meta call authorization is unchanged.

| Target     | Package                        | Behavior                                                                                                                                                     |
| ---------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lite / TWA | `com.propulse.businessos.lite` | Chrome/compatible browser session, existing web push and WebRTC                                                                                              |
| Hybrid     | `com.propulse.businessos`      | Origin-restricted Android WebView, runtime microphone permission, native file picker, authenticated HTTPS downloads, native phone dialer, connectivity retry |

Both use Android API 36 and require Android 8 or newer. Default origin is `https://sghomesinterior.in`; override using the bare HTTPS `businessOsOrigin` Gradle property or repository variable `BUSINESS_OS_ANDROID_ORIGIN`. Build from this directory with JDK 17, Gradle 8.13, Android SDK platform 36 and build-tools 35.0.0:

```sh
cd apps/android-app
gradle :twa:assembleDebug :hybrid:assembleDebug :twa:lintDebug :hybrid:lintDebug
```

The Android APKs GitHub Actions workflow builds and uploads separate debug APKs on a PR touching the Android project. Debug APKs are for device testing, not distribution. Build signed APKs and AABs from main with the manual release input and a monotonically increasing version code. Configure GitHub Actions secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. Keep the release key protected and backed up. Do not commit keystores or credentials. If enabling Play App Signing, configure the app-signing certificate in addition to the upload certificate as needed.

## Trusted Web Activity

Configure Hostinger's existing server-side `APP_ORIGIN` and `ANDROID_TWA_SHA256_FINGERPRINTS` (comma-separated colon-delimited SHA-256 signing certificates of the Lite APK, not fingerprints of arbitrary debug builds). Redeploy and check that `/.well-known/assetlinks.json` returns JSON over HTTPS with no redirect. It fails closed without a valid fingerprint and must not be published on unrelated tenant domains. Until Digital Asset Links verifies the installed app, the browser will show its Custom Tab UI rather than a verified full-screen TWA.

Existing web push requires the current VAPID configuration, notification permission and browser support. The browser controls notification delivery and background media lifetime.

## Hybrid scope and release gates

The hybrid wrapper uses the native WebRTC and Android Telecom integration described below. The Lite app uses browser WebRTC. Meta permissions remain enforced by the website and API. Normal `tel:` links open the device dialer without requesting call-log or direct-call privileges. OAuth uses a browser with a PKCE verifier stored in the WebView and a verified HTTPS callback. Firebase delivery, media and Telecom require production configuration and device acceptance; direct camera capture remains a release gate. Browser Web Push is not assumed to work in Android WebView. Blob URLs and redirects (including cross-origin downloads) are not supported by the native downloader. Files are saved using Android's system document picker, without granting broad storage permissions.

Before a production release, test on physical Android devices: signed Lite verification and browser fallback; password login and company switching; existing web push on Lite; normal dialer; incoming and outgoing WhatsApp audio with permission allowed and denied; Bluetooth/speaker and interruptions; app lifecycle/lock-screen behavior; invoice and BOQ downloads; file uploads; offline retry; and tenant isolation. Do not advertise native background calling or FCM delivery until implemented and verified. Backend/website updates are delivered from the existing origin; Android permission or shell changes require a new APK.

## Native notification configuration

Set repository variables FCM_ANDROID_APP_ID, FCM_ANDROID_PROJECT_ID, FCM_ANDROID_SENDER_ID and FCM_ANDROID_API_KEY from the Firebase Android app for com.propulse.businessos. On the server set FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY using a dedicated Firebase Messaging service account. The private key is server-only. Apply the committed Android device migration through the normal database deployment process before enabling alerts. Sign in, open WhatsApp Calling and enable alerts. The hybrid app registers its device to the current company, refreshes registration when the calling screen checks status, and shows generic notifications with a bounded lifetime. Incoming notifications open the existing call answering screen; they do not themselves accept or reject the Meta call. Native background media and OAuth handoff require signed physical-device acceptance.

## Native calling (hybrid)

The hybrid call controls now use the Android WebRTC SDK and a microphone foreground service, while Lite and ordinary browsers retain their existing browser WebRTC path. The service calls the same permission-checked signaling API, gets a short-lived ICE configuration, negotiates audio-only non-trickle SDP, claims incoming calls, polls for remote answers and termination, sends agent presence, and releases media on completion. The foreground notification includes an End Call control; the web page can show native status and mute/speaker controls. Incoming alerts still require an explicit user tap and a fresh authorized call lookup. Native calls are not started automatically by push or on boot. Test real incoming/outgoing calls, media, screen lock, app switching, device audio routing, remote hangup, and authorization on physical devices. Android Telecom is integrated using Core-Telecom for accepted incoming and user-initiated outgoing calls. The app is not a default SIM dialer. System audio endpoints, mute, and disconnect events are linked to the native call service. Incoming push alerts remain notification-based until the agent explicitly answers; no push can silently start microphone capture. Hold is not advertised, and simultaneous calls are not supported.

## Provider sign-in configuration

Set `ANDROID_HYBRID_SHA256_FINGERPRINTS` to the hybrid APK or Play app-signing certificate fingerprints. Add the exact configured origin plus `/auth/android/callback` to the Supabase OAuth redirect allowlist. Signed Android App Links must be verified on a physical device. The code returns to the existing authenticated callback without putting access or refresh tokens in the link.
