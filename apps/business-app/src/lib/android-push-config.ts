import 'server-only';
import { createPrivateKey, createSign } from 'node:crypto';

type Credentials = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

export function androidPushCredentials(): Credentials | null {
  const projectId = process.env.FCM_PROJECT_ID?.trim() ?? '';
  const clientEmail = process.env.FCM_CLIENT_EMAIL?.trim() ?? '';
  const privateKey = (process.env.FCM_PRIVATE_KEY ?? '').replace(/\\n/g, '\n');
  if (
    !/^[a-z][a-z0-9-]{4,62}$/.test(projectId) ||
    !/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/.test(clientEmail) ||
    !privateKey
  )
    return null;
  try {
    if (createPrivateKey(privateKey).asymmetricKeyType !== 'rsa') return null;
  } catch {
    return null;
  }
  return { projectId, clientEmail, privateKey };
}

const tokenUrl = 'https://oauth2.googleapis.com/token';
let cached: { project: string; token: string; expires: number } | null = null;

export async function androidPushAccessToken(credentials: Credentials) {
  if (
    cached?.project === credentials.projectId &&
    cached.expires > Date.now() + 60_000
  )
    return cached.token;
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    encode({
      iss: credentials.clientEmail,
      aud: tokenUrl,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      iat: now,
      exp: now + 3600,
    });
  const signature = createSign('RSA-SHA256')
    .update(unsigned)
    .sign(credentials.privateKey, 'base64url');
  const response = await fetch(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: unsigned + '.' + signature,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  const result = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!response.ok || !result.access_token) throw new Error('FCM_AUTH_FAILED');
  cached = {
    project: credentials.projectId,
    token: result.access_token,
    expires: Date.now() + Math.min(result.expires_in ?? 3600, 3600) * 1000,
  };
  return cached.token;
}
