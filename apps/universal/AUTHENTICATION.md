# Universal authentication and directory boundary

This development implementation supplies native Google credentials, password sign-in, secure session persistence, scoped reads of reviewed staging tenants, and a fixed canonical project-gate transport. It does not enable production, authorize offline writes, or connect directory pages or the gate transport to the live workspace UI.

## Configuration

Expo replaces explicit `EXPO_PUBLIC_*` references at bundle time. These values are public configuration, never server secrets.

| Client variable                            | Requirement                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `EXPO_PUBLIC_APP_ENV`                      | `staging` or `development`. `production` is disabled.                                                        |
| `EXPO_PUBLIC_API_ORIGIN`                   | HTTPS origin only, with a staging/preview/test/dev hostname label; no credentials, path, query, or fragment. |
| `EXPO_PUBLIC_SUPABASE_URL`                 | Exact HTTPS origin of the declared staging Supabase project.                                                 |
| `EXPO_PUBLIC_STAGING_SUPABASE_PROJECT_REF` | Reviewed staging project reference matching the Supabase hostname.                                           |
| `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`     | Supabase public publishable key or legacy anon key. Secret/service-role keys are rejected.                   |
| `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`         | Optional Google Web OAuth client ID used as native backend audience. Required for Google sign-in.            |
| `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`         | Optional Google iOS OAuth client ID for this development bundle identifier. Required on iOS.                 |

For explicit `development` configuration only, both API and Supabase origins may be HTTP loopback. A staging hostname label is a configuration guard, not proof that a project contains no production data. The server's separate reviewed tenant allowlist remains mandatory.

The isolated backend additionally requires `BUSINESS_OS_UNIVERSAL_STAGING_ENABLED=true`, `APP_ENV=staging` or `development`, and `BUSINESS_OS_UNIVERSAL_STAGING_ORGANIZATION_IDS` containing the reviewed test tenant UUIDs. Missing/invalid gates return 503. An authenticated user requesting an unlisted or inaccessible tenant receives 403. Browser requests must use the configured same origin; no permissive CORS exception is provided for arbitrary preview sites.

The Expo config must include `./plugins/with-business-google.mjs`. With valid iOS configuration, this adds the exact reversed-client-ID callback scheme without replacing existing schemes. Development identity remains `in.sghomes.businessos.v3development`. An Android OAuth client must match that package and the actual development signing certificate. Do not replace the identity or register a production signer based on this implementation alone.

## Native credential providers

`modules/business-google-credentials` is a local Expo module discovered by the default `./modules` autolinking scan. It needs a development build; Expo Go does not include it. No JavaScript Google sign-in package or browser OAuth fallback is used on mobile.

Android retains the existing repository's `CredentialManager` / `GetSignInWithGoogleOption` approach, using the current foreground Activity and the nonce digest. Dependencies match the preserved implementation: credentials 1.6.0, credentials-play-services-auth 1.6.0, googleid 1.2.0, and coroutines-android 1.10.2. Destroying the module cancels its coroutine; ordinary Activity pause while the Google picker covers it must not cancel selection.

iOS uses GoogleSignIn 10.1.0's explicit nonce overload and an Expo AppDelegate subscriber that forwards the Google callback to the SDK. The callback scheme must already be present or sign-in reports unavailable. GoogleSignIn uses Apple's system authentication presentation as required by its native SDK. It does not use an embedded Business OS WebView. The provider session is cleared after the ID-token handoff so the application persists only its Supabase session. GoogleSignIn 10.1.0 is Google's final CocoaPods release; upgrading beyond it requires the documented Swift Package Manager migration.

Every attempt creates a fresh 32-byte random nonce. Its SHA-256 digest goes to Google, and the raw nonce plus ID token goes to Supabase `signInWithIdToken`. Supabase verifies the provider credential; client-side parsing never authorizes a user. Nonces and Google tokens are not saved to app storage, included in application URLs, or logged. Errors are mapped to fixed UI-safe messages. `+native-intent.tsx` removes Google callback URLs, query strings, and fragments before Expo Router receives a screen destination. A link cannot select a company or account.

Google sign-in on the web intentionally reports unavailable. A separate, reviewed Google Identity Services integration is still required. Password sign-in uses the same Supabase controller on all platforms.

## Session lifetime and account isolation

`authController` is exported from `src/auth/client.ts`. It exposes `getSnapshot`, `subscribe`, `restore`, `signInPassword`, `signInGoogle`, `selectOrganization`, `getAccessToken`, and `signOut`, plus the `SessionEpoch` used by the API transport.

The Supabase client has persistence, URL-session detection, and automatic refresh disabled. The controller serializes its own storage writes and stores only access token, refresh token, expiry, and minimal user identity. Provider tokens and user metadata are discarded. Native storage uses Expo SecureStore with device-only keychain accessibility. Sessions larger than the secure provider's per-value limit are split into UTF-8 bounded encrypted chunks. New chunks are written before an atomic generation manifest; an uncertain acknowledgement never destroys chunks that might have committed. Logout removes the manifest first. Crash-created orphan chunks can remain encrypted but cannot restore a session. Native storage never falls back to plaintext files. Web uses browser origin storage and therefore retains the normal browser XSS trust boundary.

Restoring an identity requires no network and does not restore a permission lease or selected tenant. Token refresh happens only when an explicit API request needs it. A refresh network error keeps the offline identity and saved work; the controller does not reschedule it. The installed Supabase SDK itself retries transient refresh transport errors with its established backoff; this provider behavior is distinct from business command replay. Switching companies invalidates the request epoch. A token rotation for the same account may still be saved so the new company does not lose that account's refresh token. Logout or another account invalidates the entire authentication operation, including late password responses and late native picker results.

Logout invalidates the in-memory scope immediately and removes saved session credentials in the serialized queue. The caller must await it and show any storage failure. Local business drafts are separate from credentials and are not deleted by sign-out. The workspace owner must retire the old database/store when its authenticated scope changes.

## Read API contract

`universalApi.session({ organizationId?, cursor? })` reads `/api/universal/session`. Organization selection must first be explicit in `authController.selectOrganization`. The response contains version 1, the verified minimal user, up to 50 organization choices per page, opaque pagination, and an optional server-resolved `TenantAccessContext` for the requested company.

`universalApi.records({ organizationId, entity, pageSize?, cursor? })` reads `/api/universal/records`. Supported entities are leads, customers, projects, quotations, boq, cutlist, and invoices. Page size is 1–100. The response contains version 1, exact user/company scope, entity, explicitly projected rows, opaque pagination, and:

```json
{ "kind": "directory-page", "complete": false, "deletionsAuthoritative": false }
```

Each row must have an ID, matching `organization_id`, safe integer `version`, and parseable `updated_at`. Those columns are non-null in the existing seven table schemas and are included in every server projection. The client rejects duplicates, wrong scopes, unsafe versions, unsupported snapshots, and JSON above 2 MiB. Browser streams are bounded during reading; React Native fetch implementations that expose only `text()` are bounded after reading but before parsing or caching.

Directory requests use only bearer Authorization, omit cookies, reject redirects where fetch supports that option, and have a 20-second abort deadline. Waiting for a Supabase refresh can take longer because it uses the SDK's separate transport; an expired directory deadline is checked before any directory request or result is accepted. An epoch change aborts a pending fetch and rejects late results even if the platform completes it. There are no POST methods, automatic directory request retries, arbitrary endpoint URLs, or mutation replay facilities in this transport.

## Fixed project-gate delivery and receipt recovery

`createProjectGateTransport()` in `src/auth/client.ts` creates a `ProjectGateTransport` for one authenticated account/company epoch. Create it only for an explicitly admitted workspace owner; the returned instance remains retired after a company switch, logout, or account replacement, even if the same IDs later return. The factory is not called by the sign-in screen or synthetic workspace. It does not create a permission lease, queue, worker, or submission UI.

The adapter implements the existing `CanonicalTransport` interface for `gate_add` only. `send(entry)` accepts the first durable `sending` claim with `attempts === 1` and no receipt. It takes an immutable copy of the original scope, submission ID, operation, and serialized body before any asynchronous work. It never rebuilds that body from a form or trims its values. A repeated dispatch of the same submission through that transport instance is blocked before token access. Durable protection across restarts remains the outbox's responsibility.

The only delivery endpoint is `POST /api/universal/project-gate/commit`. Recovery calls only `POST /api/universal/project-gate/receipt`; this POST is a read that carries the same exact original. The fixed request is `{ version: 1, original: { scope, id, operation: 'gate_add', body } }`. Shared wire types and limits are exported by `@business-os/core/project-gate`:

| Boundary                          | Limit               |
| --------------------------------- | ------------------- |
| Actual UTF-8 request body         | 131,072 bytes       |
| Retained serialized original body | 65,536 UTF-16 units |
| Decoded JSON response             | 262,144 bytes       |

The parsed original must have exactly `operation`, `projectId`, an empty `target`, and `values` containing `kind`, `description`, and `notes`. The client reuses the existing core gate validators: description length counts Unicode code points after trimming only literal spaces; notes retain all raw whitespace; NUL, unpaired surrogates, and the canonical three-field JSONB byte-budget overflow are rejected. These checks do not replace server authorization or canonical SQL validation.

A successful response has exactly `version`, `outcome`, `original`, and `receipt`. The echoed original must match every retained field, including the serialized body string. A confirmed receipt must contain exactly `{ ok: true, operation: 'gate_add', projectId, entryId, submissionId }`, with the requested project/submission IDs and a valid entry UUID. Receipt serialization uses stable field ordering so a later read of the same receipt compares consistently in local storage.

`send` returns only `confirmed` or `unknown`. HTTP errors, lost acknowledgements, timeouts, redirects, unsupported responses, absent receipts, and retired scopes never produce `proven-uncommitted`. The existing outbox worker holds uncertain delivery as `unknown`; it cannot schedule a resend from these results. `lookup` returns only an exact receipt or `null`, never writes to the server, and never creates a new submission ID. It remains a manual read/recovery operation without automatic polling.

Both fixed requests use bearer authorization, omit cookies, reject redirects, and share a 20-second deadline across token access, dispatch, and response reading. Epoch retirement aborts outstanding work. The deadline and retirement also settle the adapter if a platform ignores its abort signal; a later completion cannot become a receipt. Responses are bounded while streaming, or after `text()` but before JSON parsing on a platform without response streams. Raw errors, tokens, and payloads are not logged or returned as UI errors.

The locked React Native runtime selects Hermes `hermes-v260318099.0.5`, whose core extension installer provides `TextEncoder`. Expo SDK 58 documents Hermes-provided `TextEncoder` and `TextDecoder` for React Native 0.88 in its [encoding API reference](https://docs.expo.dev/versions/v58.0.0/sdk/expo/#encoding-apis). The transport checks both codecs at invocation and fails before token access or dispatch if a custom runtime omits them; there is no alternative byte-budget calculation.

## Deliberately unfinished integration

The session context is an online membership result, not an offline signed lease. Paginated directory reads are not an authoritative incremental feed. The current fixture workspace and staging identity remain visibly separate. Do not construct `VerifiedLease` values from client clocks/permissions, feed directory cursors into `applyChangeBatch`, invent row revisions, or delete cache rows absent from a page.

Connecting real offline work requires a server-issued, scope-bound authorization lease with defined expiry/revocation semantics; normalized initial snapshots with pagination completeness guarantees; authoritative change and deletion receipts; attachment authorization; and durable command admission bound to that authority. The fixed gate adapter is one canonical delivery/receipt seam and does not establish those missing contracts or enable other operations.

## Verification and remaining release evidence

Run `node node_modules/vitest/vitest.mjs run --config apps/universal/vitest.config.ts` from repository root for domain/auth tests, and `node apps/universal/node_modules/typescript/bin/tsc --noEmit -p apps/universal/tsconfig.json` for the universal typecheck.

The tests exercise missing/invalid/production configuration, stale account/company completions, late Google credentials after logout, refresh rotation across a company switch, secure-storage interrupted writes, no automatic request retries, and response scope/size/schema checks. Plugin tests verify exact iOS callback registration without replacing existing schemes. Native intent tests prevent callbacks and query tokens reaching navigation. The fixed gate tests also exercise immutable originals, exact receipt matching, ignored-abort deadlines, epoch changes during token/body waits, missing codecs, and real SQLite outbox hold/recovery without another commit request.

`native-google-package.test.mjs` copies the module and app manifest exclusively from Git `HEAD` into a temporary directory, reusing installed dependencies only. Android and Apple autolinking must resolve the local Kotlin module, Swift pod/module, and AppDelegate subscriber from that tracked copy. The test also confirms that `/android/` and `/ios/` ignore generated application projects without hiding the module's nested native implementations. A separate tracked-only snapshot of commit `f3a81aee5e5d3cdefbb64e6b7492c72398f705ca` passed both autolinking checks and Android prebuild.

Expo Android and iOS prebuilds with `--no-install` and Android/Apple module autolinking succeeded in an isolated scratch copy. The iOS prebuild used synthetic public test client IDs and confirmed the exact reversed callback while retaining the Business OS scheme. Autolinking identified the Kotlin class, Apple pod, Swift module, and AppDelegate subscriber. A Gradle compile attempt failed before compilation: the Gradle 9.4.1 distribution download reported `Network is unreachable`. The execution host also has no Android SDK, javac, or Xcode toolchain. This is not native compile, device, signer-continuity, or release evidence. CI must compile the generated native apps; signed physical-device tests must cover picker cancellation, missing Play services, iOS callback return, cold restart, account switching, offline restore, and logout persistence failures before production acceptance.

Primary integration references:

- [Android Credential Manager Google sign-in](https://developer.android.com/identity/sign-in/credential-manager-siwg)
- [Google iOS setup and callback scheme](https://developers.google.com/identity/sign-in/ios/start-integrating)
- [GoogleSignIn iOS releases and nonce support](https://github.com/google/GoogleSignIn-iOS/releases)
- [Supabase Google ID-token sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- [Expo local modules](https://docs.expo.dev/modules/get-started/)
