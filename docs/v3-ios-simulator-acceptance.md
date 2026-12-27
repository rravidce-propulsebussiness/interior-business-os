# Isolated iOS simulator preview acceptance

This is a development validation lane. The Release preview and its runtime
checks still require execution on the selected macOS runner. Portable harness
tests and a parsed Xcode project do not establish native compilation or a
successful simulator run.

## Build and artifact boundary

The existing `ios-simulator-compile` job compiles the application once, with
`Release`, `iphonesimulator` and Apple application signing disabled. It retains
the existing Xcode 26.6 selection, Expo configuration checks and native
dependencies. The application bundle identifier remains
`in.sghomes.businessos.v3development`; the production identifier is excluded.
No application source, signing credentials, provider configuration or dependency
versions change for this harness.

The locked React Native bundling script skips its bundle step for a Debug
simulator unless explicitly forced. Its Release path generates the embedded
bundle. This lane therefore uses Release and independently requires a nonempty
`main.jsbundle`. It does not treat earlier Debug compile artifacts as evidence
of a standalone application.

`v3/scripts/ios_simulator_acceptance.py verify` requires exactly one development
application in `Release-iphonesimulator`. It checks the application identifier,
simulator platform in both the property list and Mach-O build metadata, supported
architectures, deployment minimum and embedded bundle. It records every app
file, mode and internal relative link. Links outside the app and special files
are rejected. Entry and cumulative byte limits are checked before hashing the
next file. The source application, copied application and archive must remain
consistent before a final preview ZIP is made available.

The retained files are:

- `Business-OS-V3-Simulator-Preview.zip`, an application for Simulator only.
- `ios-app-manifest.json`, with paths, sizes, modes and file digests.
- `ios-integrity.json`, with the exact source commit, archive and bundle digests,
  architecture and development identity.
- Existing pod and application compile logs and `Podfile.lock`.

The metadata describes the workflow's unsigned simulator build configuration;
it does not make a claim about the absence of every linker or embedded framework
signature. This is not an IPA, a physical-device distribution or a production
release. Build integrity metadata initially keeps runtime and offline acceptance
false. Runtime results are recorded separately against its exact archive digest.

## Owned simulator and runtime boundary

The runtime command selects an available iPhone simulator from the actual Xcode
inventory, checking its runtime against both the app's deployment minimum and
the device type's supported range. Inventory sizes and command outputs are
bounded. It creates one uniquely named device and keeps its returned UUID.
Before every operation that can install, stop or delete a device, it verifies
that UUID's exact name, runtime and expected state. It never operates on a
generic `booted` alias, a physical device, an existing arbitrary simulator or an
`erase all` operation.

After booting that new device, it verifies that neither the development app nor
the production app is installed. The raw application inventory is parsed by
Apple's property-list tool and is not retained. The host must have no listener
on Metro's normal port. The previously verified app is then installed without
rebuilding or modifying it.

`v3/tests/ios/BusinessOSPreviewRuntime.xcodeproj` contains one independent UI test
bundle, with no application target, application dependency or custom build
script. Its Release scheme builds only that small test runner. Apple's
[`XCUIApplication(bundleIdentifier:)` contract](https://developer.apple.com/documentation/xcuiautomation/xcuiapplication/init%28bundleidentifier%3A%29)
allows it to launch the already installed app when the test build products contain
no matching application. Test DerivedData is beneath the newly created runtime
output directory, so a stale sibling build product cannot substitute another
application. The fixed `businessosv3dev` routes use
[`XCUIApplication.open(_:)`](https://developer.apple.com/documentation/xcuiautomation/xcuiapplication/open%28_%3A%29),
which Apple's documentation lists as available from iOS 16.4.
Before launching the application, the test runner also compares its actual
Simulator UUID with the exact UUID supplied in its own generated test-bundle
property list. No such setting or launch flag is supplied to the application.

The single test uses ordinary accessible application controls to check:

1. A foreground standalone launch and a recognized connectivity indicator.
2. Entry of an exact synthetic local draft value in workspace A.
3. The existing two-floor quotation calculation and generated BOQ.
4. A separate synthetic draft in workspace B, with both A/B isolation checks.
5. Termination and relaunch, followed by exact draft and calculation recovery in
   A and exact draft recovery in B.

No login, live writer, provider call, notification registration or automatic
server replay is invoked. There are no app test flags, mock storage hooks or
substituted results. The test's final result has an exact schema and all required
checks must be true. The reported simulator UUID must match the one created by
this run, Xcode must exit successfully, the original host app artifact must
remain unchanged, and owned-device cleanup must succeed before acceptance is
reported. Vertical gestures use the existing `workspace-content` container,
separately from the horizontal mobile navigation strip.

Normal success, assertion failure and bounded command failure all enter the
cleanup path. If ownership or deletion cannot be verified, the run fails and
does not claim cleanup. An abrupt hosted-runner loss can leave its disposable
device to the runner's lifecycle; this script is not a general simulator
recovery utility. It never responds to uncertain ownership by deleting a wider
set of devices.

## Evidence and limits

The runtime artifact contains `ios-runtime.json` on success or
`ios-runtime-failure.json` on failure. It retains only exact source and artifact
identities, selected public runtime/device metadata, allowed stage names,
bounded test-source locations and fixed error categories, and the synthetic
assertion results. It does not export Simulator application containers,
Keychain entries, database bytes, raw app inventories, general system logs or
arbitrary test-process output. Application and pod compile logs remain separate
from runtime data.

The command runner imposes time and output limits and settles its own process
group on failure even if the direct child has already exited. A remaining
descendant also prevents a normal command from succeeding. If group settlement
cannot be established within the bound, all later commands, including simulator
cleanup commands, remain blocked. A local command termination is not treated as proof of a
successful remote operation. Runtime cleanup separately checks the owned
simulator's state and confirms deletion. Unknown results remain failures.

This first iOS lane does **not** assert actual offline use. It records whether
the app shows a network-available or offline indicator, with `offlineVerified`
always false. No independent per-simulator network-disconnection control has yet
been established on the hosted runner. It does not alter the Mac's networking,
substitute status-bar decorations or infer disconnection from a failed HTTP
request. Physical devices, iOS key-loss/wrong-key recovery, hosted staging,
provider acceptance and production release remain separate gates.

The portable Python tests exercise real temporary-file copying, manifest and
archive validation, tampering, byte/time bounds, exact response correlation and
simulator ownership/cleanup with synthetic command responses. The Node guard
parses the actual committed Xcode project using the parser already provided by
the pinned Expo dependency graph. Neither test substitutes for compiling the
Swift target and executing its UI checks on macOS.
