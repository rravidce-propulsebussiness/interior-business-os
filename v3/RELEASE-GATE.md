# Business OS V3 update release gate

The original production application is com.propulse.businessos. The most
recent inspected original release is 1.0.36. A different package ID or
signing certificate cannot update it in place.

The V3 development application remains in.sghomes.businessos.v3development.
Its application config disables OTA, disallows Android backup and requires
SQLCipher. Its data is synthetic and it must never be inserted into the
production in-app update feed.

## Verified baseline and preview

CI run 51777873748 (source 37023d18fc4936edad600ea5048fb109ab1ce6a7)
passed data tests, dependency resolution, Expo compatibility, TypeScript,
web/Android/iOS bundle exports and native prebuild. That run does not prove
APK compilation or runtime behavior. Later decoder commits require fresh CI.

The committed isolated pnpm-lock.yaml is required by the updated workflow.
Successful data and bundle checks gate the standalone test-signed Android
preview build. The preview APK is an Actions artifact, with recorded source,
digest, package and signer; it is not a GitHub Release and cannot replace
the original app. Both native architectures and the embedded bundle must
be present. No production signing credentials are used.

## Initial production binary upgrade requirements

1. Complete all reachable modules and action/permission parity.
2. Implement verified login, safe tenant-owned encrypted storage, exact
   command receipts, synchronization, and recoverable data migration.
3. Test native calling, notifications, permissions and offline cold start.
4. Verify an in-place upgrade from an actual installed original release,
   preserving its package, signing identity, pending work and data.
5. Verify increasing versionCode, signer continuity and binary digest using
   the existing verified-release process. A preview signer is insufficient.
6. Complete release-specific source verification, device acceptance and
   production web/backend deployment before publishing to the original feed.
7. Only after installing the compatible native update runtime, enable
   signed Expo Updates with compatible runtime versions, dedicated channels,
   staged activation and rollback. OTA cannot replace a legacy native binary.

The separate ancestry audit produces a read-only report. It neither deletes
branches nor authorizes deleting references. Unique changes, deployment and
release dependencies, and recovery must be verified first.
