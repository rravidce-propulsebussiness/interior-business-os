// Build-time only. Never import this Node module from a React component or native runtime bundle.
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export default function withSafeNativeUpdates(
  config,
  { projectRoot, now = Date.now() },
) {
  const extra = { ...config.extra };
  // Never trust a manually carried-over marker. Recompute it from the certificate used by CNG.
  delete extra.nativeUpdateSigning;
  const updates = { ...config.updates };
  if (updates.enabled !== true)
    return { ...config, updates: { ...updates, enabled: false }, extra };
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
  let certificate;
  try {
    certificate = new X509Certificate(
      readFileSync(resolve(projectRoot, updates.codeSigningCertificate)),
    );
  } catch {
    throw new Error(
      'The configured native update certificate could not be read or parsed',
    );
  }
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
