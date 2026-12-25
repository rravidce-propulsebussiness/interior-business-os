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

The additive `.github/workflows/v3-universal.yml` first validates source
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

## Offline emulator acceptance

The native preview build is followed by an isolated Android emulator job.
It verifies artifact identity, source commit and SHA-256, requires a fresh
emulator without either Business OS package, disables radios before the
first launch, creates a synthetic lead draft, force-stops the app, and
verifies the saved draft after restarting offline. It does not use a physical
phone, production account, or production APK. The two harness guard tests
passed locally; the actual emulator workflow has not yet run. Passing this
smoke test does not establish every module's offline behavior, production
sync, native calling, encryption key loss, or in-place upgrade parity.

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
