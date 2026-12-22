# Local-first Android migration

This branch is a development build. Keep the published Original and Stable channels unchanged.

## Running the validation build

Use the repository's Node and pnpm versions and install dependencies from the lockfile. Gradle runs the frontend bundler before packaging Android assets. From the repository root run the following checks.

```sh
pnpm install --frozen-lockfile
node apps/android-app/runtime/build.mjs
pnpm exec playwright install chromium
node apps/android-app/runtime/check.mjs
node apps/android-app/runtime/check-workspace.mjs
node --test apps/android-app/tests/*.mjs
pnpm exec vitest run
cd apps/android-app
gradle -PbusinessOsCompileOnly=true :hybrid:testDebugUnitTest :hybrid:assembleDebug
```

The compile-only application has a distinct package and no production Firebase registration. For integration testing, point the build at an isolated HTTPS deployment of this branch using the businessOsOrigin Gradle property. Use a test company and a user with quotation creation permission. Enable Sync, allow an authorized workspace refresh, then long-press an empty dashboard area and select **Create quotation on device**. Repeat with Sync disabled and with airplane mode. Never test against live customer phone numbers.

The Android route reads a Keystore-encrypted snapshot and serves bundled React and CSS. The website and device use the same quotation form, lead classification, package selector, SFT calculations and field validation. Only the device route forces local saves. The existing native document worker submits eligible operations. A local draft PDF uses Android printing. Official issuance and custom-brand server actions still require the hosted editor.

## Shared screen validation

The separate validation package enables the APK workspace. After Sync has populated a module, open its default URL on the phone. The native interceptor uses the same signed-in origin and serves an APK script, stylesheet and encrypted view data. It treats unrecognized paths and query parameters as unsupported, retaining the existing application's fallback. Production channels keep their previous navigation while the validation package is under test.

The shared screens cover Dashboard, the first Leads and Quotations pages, Projects directory, construction BOQ, interior cutlist, Finance invoices and expenses, Reports overview, Settings categories and WhatsApp inbox. The local router retains the last five views in memory. The WhatsApp document is separate to preserve call lifecycle. The browser check uses synthetic empty directories and simulated native messages, plus a synthetic WhatsApp contact. It checks network isolation for the directory navigation and retention of Settings search text across Back and Forward. It does not prove full visual parity, data restoration or working calls.

The module endpoint checks the current company and menu before loading each view. The phone checks for changes per module with a two-minute minimum interval and rejects snapshots older than 24 hours on read. Servers recompute view data before comparing content versions. This is page-level synchronization. Changes to a single row can still require a new page payload. Offline WhatsApp access requires a recent server-authorized number grant, so existing users need an authorized sync to populate these grants. Revoked lines retain encrypted data and pending operations for review.

Server-only mutations return an unavailable result in the validation bundle unless the corresponding shared UI already uses a native queue. Posting payments, changing official quotation status and other final approvals require the server. Project details, many filtered pages, settings forms, chat administration, complete media history and several editor workflows still use the existing implementation. Do not promote the validation build until these routes, large histories, draft eviction, local import and recovery are verified.

## Data and recovery

- Before Sync consent, the native identity lookup uses GET /api/mobile/sync. Workspace data requires an enabled scope.
- GET /api/mobile/quotation-options validates the origin, user, company and quotation permission. The server checks permissions on every request. An unchanged content version omits the options payload. The server still loads source records to compute this version.
- Options use the same 25 recent leads as the website. Access is bound to user, company and menu fingerprint. The current options lease expires after 24 hours. Revocation while disconnected cannot be detected immediately.
- SQLite schema 1 contains opaque keys and authenticated ciphertext chunks. Existing encrypted snapshots, histories, editor documents, queued replies and edits migrate on first read. Authentication precedes import. A committed byte comparison precedes removal of the legacy file. A failed write rolls back. Attachments and website caches keep their existing file storage.
- The database indexes documents. Looking up a single message or edit can still decode an entire document. The storage layer does not provide a normalized record feed, row-level delta sync or a complete conflict-resolution UI.
- An unsent contact form is saved after 180 ms of inactivity or on page hide. A successful draft save clears the matching scratch entry in the same document write. Uncommitted floor and specification edits need further recovery work.
- A queued notification reply has a unique operation ID and an account check. Uncertain delivery remains subject to review. A queued item is never proof of provider delivery.

## Release gates

| Scenario                   | Current evidence                                                                                                                               | Required before release                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh install and upgrade  | Isolated build and package inspection                                                                                                          | Upgrade Original 36 and 37 and Stable 31 independently with their own signers. Verify active drafts, attachment bytes and pending edits.     |
| SQLite migration           | Robolectric tests cover large ciphertext, failed authentication, failed replacement, reopen and cleanup                                        | Exercise Android Keystore, low disk space and process termination during migration on physical devices.                                      |
| Session and scope          | Automated scope, consent and API denial tests                                                                                                  | Sign in, rotate tokens, switch users and organizations, remove employee access, sign out and verify push removal and cached access.          |
| Quotation                  | Chromium with simulated bridge exercises contact restore, G+1 calculation, draft print payload, pending save and reopen in both network states | Verify authorized Android bridge, printed PDF, connection loss during editing, process recovery, concurrent edits and server acknowledgment. |
| Connectivity               | Existing queue and network policy tests                                                                                                        | Test Wi-Fi to mobile transitions, weak signal, interrupted uploads, reconnect retries, duplicate delivery and background scheduling.         |
| Calls and alerts           | Simulated Android notification and registration tests                                                                                          | Exercise locked, idle and killed processes, force-stop, both call directions, routing, Bluetooth, interruptions and consent policy.          |
| Remaining business modules | Existing web and hybrid tests                                                                                                                  | Migrate each primary screen and verify local create, edit, delete, restoration, role changes and pending finance validation.                 |
| Performance                | No handset timings                                                                                                                             | Measure cold start, module changes, saved chat open, save latency and frame timing with representative large datasets.                       |

## Rollback boundary

Before installation, hold this branch out of release and keep the current production endpoints. After migration, a build that only understands legacy files cannot read newer SQLite writes. A rollback build must retain the SQLite reader, encryption key alias and queue semantics, use the matching signer and have a higher version code. Verify this recovery path on test devices before rollout. Never uninstall or clear app storage to recover queued work.
