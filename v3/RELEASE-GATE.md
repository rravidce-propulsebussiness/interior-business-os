# Business OS V3 release and preview gates

The original production Android package is `com.propulse.businessos`. The
repository audit captured the published Original 1.0.36 release, dated
22 December 2026, alongside three other releases. That is a dated release
snapshot, not a claim about every currently installed device. An in-place
production update requires the existing package and signing identity.

The V3 development application uses `in.sghomes.businessos.v3development` on
Android and iOS, with the `businessosv3dev` URL scheme. Its configuration disables
Expo Updates and Android backup and requests native SQLCipher. It cannot replace
the original installed package and must never enter the production update feed.
The source also contains separately gated staging integration; a development
package identifier alone is not authorization to use production tenant data.

## Verified historical checkpoint

[CI run 51777873748](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51777873748)
completed successfully for source
`37023d18fc4936edad600ea5048fb109ab1ce6a7`. Its two jobs covered the then-existing
foundation tests, candidate dependency resolution, Expo compatibility,
TypeScript, web/Android/iOS JavaScript exports and native prebuild. The run's job
metadata was checked again on 25 December 2026. It contains no native APK compile
job and does not validate later integrated source or the current native preview
workflow.

The current local implementation evidence, including exact test counts and
unverified gates, is in [acceptance-evidence.json](acceptance-evidence.json) and
[README.md](README.md). JavaScript exports, generated native projects and a
successful signature check are separate forms of evidence; none establishes
physical-device behavior on its own.

## Standalone development preview

The application now lives at `apps/universal` in the root workspace. The single
root `pnpm-lock.yaml` and pnpm 10.34.5 are required. There is no independent
application lockfile or secondary candidate dependency resolution.

Ordinary migration commits run V3 development checks, not the expensive
native compilation and browser acceptance pipeline. Their success is not
release evidence. Full validation is triggered by a dedicated change to
`v3/release-checkpoint.json` on `business-os-v3`, a relevant pull request or
manual dispatch when available. The checkpoint push also calls the complete
Foundation checks workflow. Non-migration push and pull-request Foundation
checks are unchanged.

Before release, require successful, non-skipped full universal jobs and
complete Foundation checks for the final integrated source. Preserve each
checkpoint's exact commit, job conclusions and artifacts; a fast-run result
or an older preview cannot substitute for them. Hosted, physical-device,
signing and synchronization gates remain separate and mandatory.

The full `.github/workflows/v3-universal.yml` first validates source
inventories, shared rules, authorization, strict types, scoped data tests,
Expo compatibility and all three JavaScript exports. Its browser command runs
all `apps/universal/src/platform/*.browser.mjs` suites, including encrypted
storage and React scope/lifecycle races, followed by the exported-app Playwright
acceptance suite.

One Android job then builds a standalone preview. It uses JDK 21, the compile
SDK/build-tools/NDK versions extracted from the locked React Native package, and
`:app:assembleRelease` with both `arm64-v8a` and `x86_64`. The current locked SDK
configuration uses compile SDK 37 and target SDK 36. Google's stable package ID
for that compiler is `platforms;android-37.0`; the locked AGP 9.2.1 explicitly
maps integer compile SDK 37 to `android-37.0`. The workflow pins command-line
tools build `17093898` (24.0) and validates the installed platform XML and
properties, non-preview base SDK, build-tools, NDK and tool revisions before
Gradle. An unreviewed SDK change fails the resolver instead of guessing another
package or lowering the target. Sources are Google's
[SDK repository](https://dl.google.com/android/repository/repository2-4.xml) and
[AGP 9.2 compatibility reference](https://developer.android.com/build/releases/agp-9-2-0-release-notes).

The release variant embeds JavaScript so that
the preview does not require a development packager; it is signed only with the
generated development keystore. No production signing secret is provided.

`v3/scripts/verify-android-preview.py` checks the actual APK before copying it
into the artifact directory. It requires all of the following:

- The exact development package and a positive version code.
- The release variant, with no `application-debuggable` manifest flag.
- A valid APK signature whose sole certificate matches the generated
  development keystore; the known production signer is explicitly forbidden.
- A nonempty `assets/index.android.bundle` and native libraries for both
  requested architectures.
- Recorded source commit, binary SHA-256, size, manifest and signer evidence.

Successful output is
`apps/universal/dist/preview/Business-OS-V3-Development-Preview.apk`, accompanied
by `SHA256SUMS`, `android-integrity.json`, `source-commit.txt`, `signer.txt` and
`manifest.txt`. These are development Actions artifacts with seven-day
retention. No GitHub Release, production update record or deployment is created
by the workflow. The verification script deliberately records device runtime
and native encryption as unverified.

The iOS job uses macOS 26/Xcode 26.6, installs the generated pods, and builds an
unsigned simulator application with the isolated bundle ID. It supplies no
Apple distribution signing identity and does not publish an IPA. The native
compile jobs must complete on the integrated commit before a compiled artifact
is claimed. SQLCipher, key loss, wrong-key handling, native Google auth, calling,
notifications and background execution still need device acceptance.

## Current native-tooling fixes

The isolated jobs at facc66541e898b27bd67afb14644a688a288c9f7
(CI run 51786993777) passed the data/rules and universal-export/browser
jobs. Android failed while resolving the published Foojay toolchain plugin
1.0.0; iOS failed resolving Expo from the root while evaluating the Podfile.
The build now runs CocoaPods in the generated iOS directory, checks the
official Gradle plugin marker and implementation metadata, and retries the
specific Android plugin resolution failure once with refreshed dependencies.
Native compilation subsequently succeeded on b701e70b4. Run 51797426743
later hit repeated Maven Central HTTP 429 responses for the pinned Foojay
plugin marker before reaching the official Plugin Portal. A CI-scoped Gradle
initialization script now excludes only the two exact Foojay 1.0.0 coordinates
from the standard Maven Central and Google plugin repositories. The official
Plugin Portal and other dependency routes remain unchanged. This uses
[non-exclusive repository filtering](https://docs.gradle.org/current/userguide/filtering_repository_content.html),
not a new mirror or a dependency downgrade. The corrected build still requires
successful CI. No SDK or dependency version is changed.

## Native compile and signing checkpoint

CI run 51787629842 at 338426afebddd1747e32c5da770cc0109ffc98b9
completed Gradle assembly, with 959 executed tasks. Verification did not
accept the APK because the Build Tools 37 signer label differed from the
previous parser's expected format. The integrated verifier now accepts the
official unrotated V3.0 label while still matching the generated keystore,
rejecting additional or unknown signers, and excluding the production
certificate. No alternate signer or production signing credential is used.

## Offline emulator acceptance

After a successful Android preview compile, an isolated emulator verifies
the artifact identity, source commit and digest, disables the device radios
before first launch, creates a synthetic lead draft, calculates a two-floor
quotation and construction BOQ, force-stops the app, and verifies saved
results while offline without regenerating them. Four harness guard tests
passed locally before integration; CI reruns the guards. Failed emulator
runs preserve failure diagnostics, never a successful acceptance record. Actual Android emulator evidence, all-module offline parity,
physical-device behavior and live synchronization remain required.

### Verified native runtime checkpoints

- [Run 51799421476](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51799421476)
  at `734a007a2c294e782766c677dbe388075794348c`: all five universal
  validation jobs passed, including Android and iOS compilation, browser
  tests and offline emulator acceptance.
- [Run 51802335939](https://github.com/rravidce-propulsebussiness/interior-business-os/actions/runs/51802335939)
  at `c2cc7d323916a61927066d103c6b3e7f00a4fa02`: Android compilation,
  browser, data and offline emulator jobs passed, including the new actual
  default-network absence gate. Its iOS job was cancelled, not passed.

These are exact-commit checkpoints for the synthetic preview, not evidence
of physical-device, live synchronization or production release acceptance.
The later encryption acceptance and new calculator reconnect checks require
their own successful integrated run.

## Connection-state UI parity

The shared frame reserves a fixed-width Online/Offline indicator instead of
replacing or resizing the business interface. Dashboard copy and the admitted
lead submit action are connection-independent. Genuine server-only operations
remain disabled when disconnected; authorization expiry still hides protected
records and fields. Offline submissions retain their local immutable originals
and must not be represented as server-confirmed.

The exported-app browser suite compares navigation, content, controls, input
values, geometry and renderer identity across disconnect/reconnect on mobile
and desktop viewports. The extended fixture coverage includes project and
customer directories, finance, payments, WhatsApp, the module and operations
catalogs, RCC, cutlist, manufacturing settings, documents and settings.
A separate authorized lead editor test verifies the same input elements and
submit action remain mounted. The native emulator gate also toggles actual
connectivity on a recovered synthetic lead draft, comparing the app-owned
accessibility hierarchy and process identity without relaunching. The
extended native test also compares recovered quotation and BOQ results
across reconnect without navigating, regenerating or restarting. These are
required regressions, not evidence of complete production parity until CI
passes. Empty fixture registers do not establish functional transaction or
messaging parity.
The current production website and legacy Android app are separate from the
development candidate; their replacement and full module parity are still
release gates.

### Missing-key preservation correction

Run 51805061025 reached the missing-key negative-open test and correctly
refused the encrypted workspace, but the preservation check detected a
file change. The original synthetic files were restored successfully.
Native key loading now precedes opening SQLite: if a database or journal
already exists and its key is absent, initialization fails before generating
a key or opening the database. First initialization persists its key before
creating the database, so a failed initial open retries the same key.
The preservation gate is unchanged; failure evidence now lists only changed
fixed slot names, not private file contents or hashes. The revised native
acceptance remains required.

## Initial production binary upgrade requirements

1. Complete all reachable modules and action/permission parity, retaining the
   canonical business rules and server transaction authority.
2. Verify login, tenant-owned encrypted storage, exact immutable command
   receipts, synchronization and recoverable local data migration.
3. Test native calling, notifications, permissions, reconnect, process death and
   offline cold start on physical Android and iOS devices.
4. Verify an in-place upgrade from an actual installed original release,
   preserving its package, signing identity, pending work and data.
5. Verify increasing version code, signer continuity and binary digest through
   the existing verified-release process. A development preview signer is
   insufficient.
6. Complete release-specific source verification, hosted staging acceptance and
   production web/backend rollback preparation before publishing an update.
7. Enable signed Expo Updates only after the compatible native update runtime
   has been installed, with reviewed runtime versions, separate channels,
   staged activation and rollback. OTA cannot replace the legacy native binary.

Safe cleanup of preserved obsolete branches was authorized by the task. The
inventory supplies evidence for that work; deletion still requires fresh
per-reference checks for unique changes, open PR bases, deployment/release
references and recoverability. No cleanup is performed by this workflow.
