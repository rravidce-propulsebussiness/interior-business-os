// Build-time only. Never import this Node module from a React component or native runtime bundle.
import { X509Certificate } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { isAbsolute, join, win32 } from 'node:path';

const maximumCertificateBytes = 65_536;

function readCertificate(path) {
  const descriptor = openSync(path, 'r');
  try {
    // Read at most one byte beyond the admitted size, even if the file grows.
    const bytes = Buffer.alloc(maximumCertificateBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(
        descriptor,
        bytes,
        length,
        bytes.length - length,
        null,
      );
      if (read === 0) break;
      length += read;
    }
    return bytes.subarray(0, length);
  } finally {
    closeSync(descriptor);
  }
}

function publicCertificate(bytes) {
  const invalid = () =>
    new Error(
      'The native update file must contain a single public PEM certificate',
    );
  if (bytes.length > maximumCertificateBytes) throw invalid();
  // CNG embeds the complete file verbatim. Parsing its first certificate alone
  // would also admit appended keys, extra certificates or other private text.
  const match = bytes
    .toString('utf8')
    .match(
      /^[ \t\r\n]*-----BEGIN CERTIFICATE-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END CERTIFICATE-----[ \t\r\n]*$/,
    );
  if (!match) throw invalid();
  const base64 = match[1].replace(/[\r\n]/g, '');
  const decoded = Buffer.from(base64, 'base64');
  if (decoded.toString('base64') !== base64) throw invalid();
  let certificate;
  try {
    certificate = new X509Certificate(bytes);
  } catch {
    throw invalid();
  }
  if (!certificate.raw.equals(decoded)) throw invalid();
  return certificate;
}

export default function withSafeNativeUpdates(
  config,
  { projectRoot, now = Date.now() },
) {
  const extra = { ...config.extra };
  // Never trust a manually carried-over marker. Recompute it from the certificate used by CNG.
  delete extra.nativeUpdateSigning;
  const updates = { ...config.updates };
  if (updates.enabled !== true) {
    // CNG embeds these fields even when the update client is disabled.
    // Discard unused signing inputs without reading a file or requiring keys.
    delete updates.codeSigningCertificate;
    delete updates.codeSigningMetadata;
    return { ...config, updates: { ...updates, enabled: false }, extra };
  }
  if (!projectRoot || !Number.isSafeInteger(now))
    throw new Error('Valid build root and clock are required');
  let url;
  try {
    url = new URL(updates.url);
  } catch {
    throw new Error('A valid production update endpoint is required');
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    throw new Error('A secure production update endpoint is required');
  if (!config.runtimeVersion)
    throw new Error(
      'Native runtime compatibility is required before updates can be enabled',
    );
  if (updates.disableAntiBrickingMeasures === true)
    throw new Error('Expo recovery protection must remain enabled');
  if (
    typeof updates.codeSigningCertificate !== 'string' ||
    !updates.codeSigningCertificate.length
  ) {
    throw new Error('A native update verification certificate is required');
  }
  const certificatePath = updates.codeSigningCertificate;
  if (
    isAbsolute(certificatePath) ||
    win32.isAbsolute(certificatePath) ||
    /^[A-Za-z]:/.test(certificatePath) ||
    certificatePath.includes('\\') ||
    certificatePath.includes('\0')
  ) {
    throw new Error('A portable project-relative certificate path is required');
  }
  const metadata = updates.codeSigningMetadata;
  if (
    !metadata ||
    !/^[A-Za-z0-9_.-]{1,80}$/.test(metadata.keyid ?? '') ||
    metadata.alg !== 'rsa-v1_5-sha256'
  ) {
    throw new Error(
      'The native update signing key ID and supported algorithm must be configured',
    );
  }
  let certificateBytes;
  try {
    // Match Expo CNG's path.join semantics; path.resolve can read a different
    // file for an absolute configured path, which is deliberately rejected above.
    certificateBytes = readCertificate(join(projectRoot, certificatePath));
  } catch {
    throw new Error(
      'The configured native update certificate could not be read or parsed',
    );
  }
  const certificate = publicCertificate(certificateBytes);
  if (
    Date.parse(certificate.validFrom) > now ||
    Date.parse(certificate.validTo) <= now
  ) {
    throw new Error(
      'The native update verification certificate is not currently valid',
    );
  }
  if (certificate.publicKey.asymmetricKeyType !== 'rsa')
    throw new Error(
      'The configured native signature algorithm requires an RSA certificate',
    );
  extra.nativeUpdateSigning = {
    certificateSha256: certificate.fingerprint256
      .replace(/:/g, '')
      .toLowerCase(),
    keyId: metadata.keyid,
  };
  // Expo removes codeSigningCertificate/codeSigningMetadata from Constants.expoConfig. The public
  // marker lets the JS coordinator check configuration; native Expo still verifies every signature.
  return {
    ...config,
    extra,
    updates: {
      ...updates,
      checkAutomatically: 'NEVER',
      disableAntiBrickingMeasures: false,
    },
  };
}
