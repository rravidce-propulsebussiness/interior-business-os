# Business OS 3.0 development candidate

The universal React Native / React Native Web application lives in
`apps/universal` and participates in the root pnpm workspace. The application,
canonical backend and shared calculation engines are being integrated on
`business-os-v3`. Production replacement and repository cleanup remain gated on
the acceptance work below.

## What is implemented

The shared lead UI is now connected to the staging-only read snapshot and
module-authority boundary. Its final UI and integrated validation are being run
by the coordinating owner; this new UI stage has not been accepted for hosted
staging or production. The current release acceptance flags remain false.

- Expo SDK 58, the root frozen pnpm lockfile, shared UI, local company workspaces,
  forms and domain calculations are connected to the existing repository.
- The existing quotation engine and extracted cutlist engine serve the universal
  application. Existing server-side writers remain the transaction authority.
- The durable scoped outbox and workspace store preserve local records, drafts,
  revisions, cursors and settings. Browser storage uses authenticated encryption
  and a nonextractable browser key. Native configuration requires SQLCipher and
  SecureStore. Native encryption still requires verification in compiled apps.
- The isolated bearer API verifies Supabase users with the public client,
  rechecks current organization authorization and retains canonical RLS. It
  exposes seven minimal directory projections for explicitly allowlisted test
  organizations. Its environment gate is closed in production. See
  [the API contract](../docs/v3-universal-api.md).
- Native auth exchanges a provider ID token through the public Supabase client.
  The staging client uses bearer requests, rejects late responses after account
  or company changes, and never interprets a directory page as a complete sync
  snapshot. A fixed staging-only project-gate adapter now reuses the existing
  commit and receipt-read RPCs with the exact retained original. It does not
  start a worker, enable UI submission or retry an uncertain delivery. Other
  command families and authoritative incremental synchronization remain pending.
- Local platform adapters and tests cover protected attachments, file/PDF
  actions, device permission policy and browser storage. Their existence does
  not establish physical-device or notification-delivery parity.

The development Android package and iOS bundle identifier are
`in.sghomes.businessos.v3development`; the URL scheme is `businessosv3dev`.
These identifiers are checked in CI before native generation. Production update
channels are disabled and Android backup is disabled.

For project-gate delivery, the SQL receipt binds actor, organization, submission,
project and exact decoded business-field strings. The HTTP body echo preserves
the client's serialized original for request correlation. JSON member order,
insignificant whitespace and escape spelling are not retained by the existing
SQL receipt, so lexical byte retention is not claimed.

## Calling and notification boundaries

A fixed staging Android/FCM registration adapter now uses the existing server
registry and canonical WhatsApp/CRM eligibility checks. It cannot transfer a
registered token between accounts or organizations. Its client is explicitly
invoked, belongs to one authentication epoch and does not enable live UI,
background listeners or automatic retries. See the
[notification contract](../docs/v3-universal-notifications.md) and
[retained native calling inventory](../docs/v3-native-calling-inventory.md).
A separate [calling read boundary](../docs/v3-universal-calling.md) now exposes
incoming metadata and one call's recent events for explicitly reviewed test
provider lines. It rechecks current bearer/RLS/line authority, fences lifecycle
interruptions and exposes no control or provider dispatch. Physical notification
and calling behavior remains unverified.

The latest native validation attempt passed SDK installation and integrity
checks but was cancelled during Android compilation by a later branch push;
iOS did not start. The validation concurrency group now includes the commit
SHA so distinct commits can finish their native gates. Duplicate runs of the
same ref and commit may still cancel each other. This changes no deployment gate.

## Verified evidence at the 25 December 2026 checkpoint

The machine-readable record is [acceptance-evidence.json](acceptance-evidence.json).
Results belong to their stated checkpoint. Concurrent work on the remote branch
must be integrated and revalidated before release; a successful earlier run is
not evidence for later changes.

| Check                              | Observed result                                                                                                            | Limit                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Repository enumeration             | 765 branches, 756 PRs including 48 open, four tags, four releases, 29 active workflow definitions, 3,987 Actions artifacts | Snapshot at the recorded SHAs; provider deployment mappings are not independently verified                   |
| Recovery bundle                    | Bundle verification, fresh mirror restore and full `git fsck` passed; all 770 saved refs matched exactly                   | Covers the captured Git history, not later commits, uncommitted changes or database/provider state           |
| Root Vitest                        | 543 files passed, 43 skipped; 8,114 tests passed, 45 skipped; exit 0                                                       | Predates the latest UI/integration edits; skipped live/database checks are not passes                        |
| Server auth and API regressions    | Seven targeted suites, 134 tests passed                                                                                    | Includes mocked provider boundaries; no live provider or hosted RLS acceptance claim                         |
| Integrated backend gate regression | Twelve test files, 338 tests passed with zero skips; strict TypeScript and lint passed                                     | Includes 66 new gate HTTP cases and 138 existing gate cases; hosted delivery remains unverified              |
| Isolated PostgreSQL baseline       | All 390 existing migrations and the unchanged verifier passed: 2,153 SQL PASS markers in 898.31 seconds                    | Fresh PostgreSQL 17.7 on loopback only; all 533 database-source fingerprints unchanged; no production access |
| Canonical gate receipts            | Existing retained-original harness: 77 SQL PASS markers; existing concurrency harness: five PASS markers                   | Local PostgreSQL transactions; no hosted auth or mobile-device claim                                         |
| Foundation Node tests              | 166 passed, zero skipped                                                                                                   | All data/platform Node tests; preview configuration/artifact guards separately pass nine checks              |
| Browser storage and lifecycle      | 31 real Chromium tests passed                                                                                              | Seventeen storage, six scope lifecycle and eight React UI lifecycle tests; fixture data only                 |
| Exported universal browser UI      | Eleven Playwright tests passed in 47.5 seconds                                                                             | Local exported app with fixture data; no hosted staging acceptance                                           |
| Expo dependencies                  | `expo install --check` passed                                                                                              | Compatibility check, not native runtime acceptance                                                           |
| Universal exports                  | Web, Android and iOS JavaScript exports completed                                                                          | JavaScript exports are not native APK/IPA compilation                                                        |
| Strict types                       | Database package and focused server/API compile passed; universal/shared package checks are recorded by their owners       | Whole existing Business app type/build gates remain separately tracked                                       |
| Existing application builds        | Business, admin and websites production webpack builds completed with exit 0, including TypeScript                         | Predates the new gate seam and latest shared-engine ID additions; those have separate focused checks         |
| Native builds                      | First Android CI attempt stopped at SDK package setup; exact official package mapping and metadata guard now corrected     | Corrected CI native compilation is pending; no APK, IPA or device pass is claimed                            |

The eleven UI checks exercise desktop/mobile layout, persisted lead drafts after
navigation and reload, browser-process/profile reopen while offline, account and
company separation, shared decimal quotation calculations, cutlist draft
preservation, attachment persistence, offline custom-panel CSV downloads, explicit settings/regeneration replacement, seven-page label PDF generation and unconfigured auth/update gates. They do
not establish all-module behavioral parity.

## Parity and retained work

[module-parity.json](module-parity.json) is the current generated inventory of the
canonical Business application. At this checkpoint it discovers 139 screens,
108 route handlers, 273 exported server actions, 73 module feeds, 67 editor
kinds and 13 simple editors. Every route and action keeps its unverified or
pending status until a corresponding workflow has been exercised. Navigation
entries, generic forms, registered feeds and passing fixtures do not constitute
completed parity. `route-parity.json` is the older PR #748 static baseline and
is retained as historical evidence.

[repository-inventory.json](repository-inventory.json) contains every branch
head at the audit snapshot, measured ancestry/patch evidence, PR dependencies
and preservation decisions. The complete report and raw records are saved in
the dedicated audit artifact. The classification contains 645 merged cleanup
candidates, two patch-equivalent candidates, 48 open-PR branches, 61 other
branches with unique work, seven required/recovery refs and two additional
open-PR base refs. These classifications do not establish fresh deletion eligibility. Remote changes
after the recorded snapshot require another comparison before cleanup.

The saved recovery bundle is
`Business_OS_Repository_Recovery_2026-12-25.bundle`, SHA-256
`65f2fefcb7bc9c148580fd1f41c1e689a826f37860e2ca91023ccf608c49ff16`.
It preserves 765 remote branch heads, four tag refs and the local branch ref at
capture. No remote branch, PR, release, tag or Actions artifact was removed by
the audit.

## Validation commands

Use the pinned Node version in `.node-version` and pnpm 10.34.5. Install at the
repository root with `pnpm install --frozen-lockfile`; do not resolve a separate
universal application dependency graph.

```sh
node v3/scripts/extract-module-catalog.mjs --check
node --experimental-strip-types --test apps/universal/src/data/*.test.mjs apps/universal/src/platform/*.test.mjs v3/scripts/*.test.mjs
pnpm --filter @business-os/universal typecheck
pnpm --filter @business-os/universal test:domain
pnpm --filter @business-os/universal exec expo install --check
pnpm --filter @business-os/universal build:web
pnpm --filter @business-os/universal build:android-bundle --output-dir dist/android
pnpm --filter @business-os/universal build:ios-bundle --output-dir dist/ios
pnpm exec playwright install --with-deps chromium
node --experimental-strip-types --test apps/universal/src/platform/*.browser.mjs
node node_modules/@playwright/test/cli.js test -c v3/tests/playwright.config.ts
```

The additive `.github/workflows/v3-universal.yml` runs the frozen workspace,
strict types, domain/auth/foundation suites, all three exports and real browser
tests. It then compiles a standalone Android release-variant preview, signed with the
generated development keystore, using JDK 21 and the SDK
versions from locked React Native metadata, plus an unsigned iOS simulator app
on macOS 26/Xcode 26.6. The jobs verify package identities and retain hashes/logs.
They do not publish an app or deploy a service. The repository's existing full
Foundation workflow remains required for canonical database, recovery and
whole-application checks.

Expo documents SDK 58's toolchain requirements in its
[versioned reference](https://docs.expo.dev/versions/v58.0.0/).
The chosen Apple toolchain is documented by the
[GitHub macOS 26 runner image](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md).

## Remaining release gates

- Integrate any newer remote migration commits while preserving their work,
  refresh source inventories and run the relevant gates on the integrated head.
- Complete the canonical module/action parity matrix, including permission,
  role, branch, organization and device cases. Retain the existing application
  until its replacement passes those cases.
- Preserve the passing isolated PostgreSQL baseline and repeat the affected
  migration, RLS and receipt/concurrency gates when their sources change.
  Verify the fixed project-gate adapter in hosted staging and extend any future
  command family against exact durable receipts and existing transactions before
  enabling delivery.
- Implement and verify incremental feed resets, tombstones, attachment transfer,
  authorization revocation and offline entitlement expiry. A paginated directory
  cursor is never a deletion certificate or proof that synchronization completed.
- Decide the production sync engine from the documented PowerSync feasibility
  evidence. No replication permission, hosted service or billing change follows
  from this development implementation.
- Complete whole-application type/build/lint/format checks and run configured
  native compile jobs on the integrated commit. Test SQLCipher, wrong-key and
  key-loss behavior, secure storage, login/logout, reconnect and background work
  on real Android/iOS devices.
- Provision and verify a separately reviewed staging tenant, provider client
  registrations and same-origin web/API hosting. Run live staging auth/RLS and
  business workflow acceptance without using arbitrary production tenant data.
- Verify notification/call behavior, update channels, signing, artifact hashes,
  hosted acceptance and rollback. Only then assess production cutover and
  deletion of preserved, verified obsolete branches or build artifacts.
