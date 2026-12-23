import { createHash } from 'node:crypto';

export function billingFileRequest(
  request: Request,
  context: { userId: string; organizationId: string },
  version: number,
) {
  const revision = request.headers.get('X-Billing-Version');
  if (revision === null) return 'website';
  if (
    request.headers.get('X-Workspace-Scope') !==
      context.userId + ':' + context.organizationId ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    String(version) !== revision
  )
    return 'denied';
  return 'phone';
}
export function billingDigest(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}
