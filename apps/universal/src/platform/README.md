# Device services and release updates

The native and browser adapters are selected by Metro. Import `createDeviceServices` from `./device-services` and types from `./device-types`. Create one service per active user/organization with the same `WorkspaceOptions` as the workspace store. A verified scope needs a current caller-verified access lease; local biometrics never establish or renew that lease. Explicit fixtures use a separate storage namespace.

Native SQLite operations use `workspace-connection.ts` to serialize reads, writes and `BEGIN IMMEDIATE` transactions on the same private keyed connection. Expo's `withExclusiveTransactionAsync` opens a different connection and is deliberately not used: a SQLCipher key must not be assumed to carry across connections. Real SQLite tests cover serialization and rollback; a compiled SQLCipher device build is still required to verify the native key path.

```ts
const devices = createDeviceServices(workspaceOptions);
const attachments = await devices.pickDocuments(); // from a user gesture
await workspace.saveDraft('documents', newDraftId, { attachments }, null); // new identity
// Existing forms use getDraftState(...).revision, including retained deletion revisions.
await devices.printDocument({
  title: 'Quotation',
  sections: [
    {
      heading: 'Items',
      columns: ['Description', 'Amount'],
      rows: [['Cabinet', 'INR 20,000']],
    },
  ],
});
```

`DeviceServices` exposes `pickDocuments`, `capturePhoto`, `generatePdf`, `printDocument`, `printAttachment`, `shareAttachment`, `deleteAttachment`, `openPhoneDialer`, `requestDevicePushToken`, `authenticateLocally`, and `close`. `capabilities` determines whether native camera, direct PDF generation, native push, and local authentication should be shown. Store returned `LocalAttachment` handles in an encrypted workspace draft; the vault deliberately does not expose local file URIs. There is no upload or remote attachment registration in this adapter.

## Attachment boundaries

- At most ten files per selection and 10 MiB per file; accepted types are explicit in `device-policy.ts`. HTML and SVG are not accepted. Print operations accept PDFs or an escaped structured `DocumentSpec`, not caller HTML or arbitrary URLs.
- Native bytes use Expo Crypto AES-GCM, one random 256-bit key per file, and a key in SecureStore with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Scope, mode, ID, name, MIME type and length are authenticated metadata. A missing key or damaged ciphertext causes an error; files are never reset to plaintext.
- Browser bytes use AES-GCM and non-extractable CryptoKeys stored by IndexedDB structured clone. Account and organization isolation is enforced by the API and separate database names. This does not protect against hostile scripts executing in the same origin or a compromised browser/device. Browser storage can be evicted; a tested storage and recovery policy is still a real-tenant release requirement.
- Native OS print/share requires a temporary decrypted cache file. Exports expire after fifteen minutes, are removed when the service closes, and are cleaned on the next vault open. The OS or a receiving application may retain a user-exported copy. Print/share resolution means handoff, not verified printing or delivery.
- Web `printDocument` opens the browser print dialog, where the user can choose Save as PDF. `generatePdf` intentionally rejects on web because Expo Print does not return a PDF file there. Existing PDF attachments open in the browser PDF viewer. Web sharing uses Web Share when supported, otherwise an explicit download.
- Vault file creation and saving its handle in the workspace are separate operations. A process crash between them can leave an encrypted orphan; remote synchronization, quota management and orphan reconciliation need a dedicated attachment lifecycle before production.

## Push, phone and local authentication

`requestDevicePushToken` requests OS notification permission only when invoked. It returns `{provider: 'fcm', platform: 'android'}` or `{provider: 'apns', platform: 'ios'}` with a device token. It never calls `getExpoPushTokenAsync`, never logs a token, and never registers it with an application backend. iOS native APNs tokens are not FCM registration tokens. The backend must bind a token to authenticated scope and handle token rotation, sign-out and revocation before delivery is enabled. Browser push is unconfigured.

`openPhoneDialer` accepts ordinary 7–15 digit numbers with an optional leading `+`, validates them, and opens `tel:`. It has no WhatsApp availability, billing or call-eligibility dependency. It does not report a completed call.

`authenticateLocally` uses the enrolled native device authentication flow. Its result explicitly carries `serverAuthorization: false`. It neither performs login nor extends offline access.

## Safe native updates

```ts
const updates = createExpoUpdateCoordinator({
  getActivity: () => ({ activeCall, activeTransaction, dirtyForms }),
  flushLocalWrites: async () => {
    await workspace.flush();
    // Also await the immutable command queue's pending persistence, if any.
  },
  onStatus: setUpdateStatus,
});
const stopAutomaticChecks = startAutomaticUpdateChecks(updates);
```

The coordinator requires enabled Expo Updates, an HTTPS endpoint, native runtime version, release channel, signing certificate metadata, native anti-bricking protection, and `updates.checkAutomatically: 'NEVER'`. It only checks/downloads or activates when the app is in the foreground and no call, transaction, or dirty form is active. It checks those conditions again after each asynchronous stage. It flushes accepted local writes immediately before activation and checks the gates again. It does not clear drafts, local databases, or the immutable outbox. Native Expo Updates performs signature verification; the JavaScript gate only verifies required configuration and runtime equality. Native signature enforcement must still be proved on the built release binary.

When creating the production `app.config`, pass its Expo config through the build-only `withSafeNativeUpdates` default export from `release-config.mjs`, with `{projectRoot}`. It reads the exact certificate configured for native CNG, checks certificate validity and signing metadata, keeps native recovery protection enabled, selects manual launch checks, and generates only its public SHA-256 fingerprint/key ID under `extra.nativeUpdateSigning`. Expo removes `updates.codeSigningCertificate` and `updates.codeSigningMetadata` from public runtime config, so reading those fields in `Constants.expoConfig` would incorrectly keep every release blocked. Do not manually set the generated marker or treat it as proof of a signed binary. The helper leaves updates disabled unless explicitly configured and has no private-key generation or publishing behavior.

The certificate file must contain exactly one public PEM certificate, at most 64 KiB, with no additional PEM blocks, surrounding text or decoded trailing bytes. This prevents a combined certificate/private-key file from being accepted and then embedded verbatim by Expo CNG. LF and CRLF files and surrounding ASCII whitespace are supported. The configured path must be portable and relative to the project root; absolute paths, Windows drive paths, backslash separators and NUL bytes are deliberately rejected. Relative parent paths remain supported using the same `path.join` resolution as the pinned Expo CNG helper. When updates are disabled, the helper strips carried certificate and signing-metadata fields without reading a file, because CNG would otherwise embed them even in a disabled build. The helper does not modify the certificate file or publish credentials. Keep the file stable through native generation; native signature enforcement and installed-package signing continuity remain separate release acceptance requirements.

Automatic checks run at startup/foreground and are throttled to one hour by default. When a previously dirty form becomes clean, a caller may invoke `activateWhenSafe()` to activate an already staged update. Stop the coordinator when its workspace is retired. Background-task timing is not a guaranteed delivery mechanism.

At implementation time `apps/universal/app.json` has `updates.enabled: false`, development bundle identifiers, no update URL, runtimeVersion, release channel, signing certificate or EAS project. Consequently this adapter performs no production update check. Native camera/Face ID permission descriptions, notification plugins, FCM/APNs credentials, a signed release binary and physical-device tests are not supplied by this module. No production update or push project has been created or accessed.

## Verification

Run pure policy tests with:

```sh
node --experimental-strip-types --test apps/universal/src/platform/*.test.mjs
```

Run real Chromium IndexedDB/WebCrypto tests separately with:

```sh
node --experimental-strip-types --test apps/universal/src/platform/browser-storage.browser.mjs
node --experimental-strip-types --test apps/universal/src/platform/scope-lifecycle.browser.mjs
```

The browser suite uses a private test context, a local fixture server, and blocks non-local requests. It requires a Playwright Chromium install or `BUSINESS_OS_BROWSER_EXECUTABLE` pointing at a working binary. These tests do not validate Android SQLCipher, iOS Keychain, permission dialogs, printing hardware, native token delivery, signed OTA activation, Safari eviction, or service-worker update behavior.

The scope lifecycle suite runs the actual React workspace provider and draft hook against real IndexedDB. It verifies record-ID changes cannot expose another record's form data, failed settled saves refuse account switching while preserving the mounted form, and a print operation awaiting persistence cannot export after switching begins. `printDocument(spec, beforePrint)` reserves its browser window during the original user gesture and runs the optional persistence/scope guard before inserting any content.

## Official API references

- [Expo SDK 58 DocumentPicker](https://docs.expo.dev/versions/v58.0.0/sdk/document-picker/): cache copies and platform picker behavior.
- [Expo SDK 58 ImagePicker](https://docs.expo.dev/versions/v58.0.0/sdk/imagepicker/): camera permission and capture.
- [Expo SDK 58 FileSystem](https://docs.expo.dev/versions/v58.0.0/sdk/filesystem/): modern `File` and `Directory` APIs.
- [Expo SDK 58 Crypto](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/): AES-GCM library APIs.
- [Expo SDK 58 Print](https://docs.expo.dev/versions/v58.0.0/sdk/print/): native PDF generation and browser print limitations.
- [Expo SDK 58 Sharing](https://docs.expo.dev/versions/v58.0.0/sdk/sharing/): local native-file sharing and browser limitations.
- [Expo SDK 58 Notifications](https://docs.expo.dev/versions/v58.0.0/sdk/notifications/): FCM/APNs device tokens versus Expo tokens.
- [Expo SDK 58 LocalAuthentication](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/): biometric/device authentication.
- [Expo SDK 58 Updates](https://docs.expo.dev/versions/v58.0.0/sdk/updates/): runtime compatibility, check/fetch/reload and configuration.
- [Expo Update code signing](https://docs.expo.dev/eas-update/code-signing/): certificate configuration and native signature enforcement.
