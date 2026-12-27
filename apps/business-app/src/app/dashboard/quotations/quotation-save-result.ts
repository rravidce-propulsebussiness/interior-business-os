import { z } from 'zod';
import { DomainError, safeFailure } from '@business-os/shared';

export type QuotationSaveResult = {
  ok: boolean;
  message: string;
  id?: string;
  version?: number;
  total?: string;
  status?: 401 | 403 | 409 | 422 | 503;
};

/** commit_quotation locks the revision, checks the submitted version, increments
 * it once for save_line, and returns that revision's UUID. A later SELECT could
 * observe somebody else's edit, so it cannot identify this save's receipt. */
export function quotationSaveReceipt(
  id: string,
  version: number,
  committedId: unknown,
): { id: string; version: number } {
  if (
    committedId !== id ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    version >= Number.MAX_SAFE_INTEGER
  )
    throw new DomainError('INTERNAL_ERROR');
  return { id, version: version + 1 };
}

export function quotationSaveFailure(
  error: unknown,
  message?: string,
): QuotationSaveResult {
  const failure = safeFailure(error);
  const code =
    error instanceof DomainError
      ? error.code
      : error instanceof z.ZodError
        ? 'VALIDATION_FAILED'
        : 'INTERNAL_ERROR';
  const status =
    code === 'UNAUTHENTICATED'
      ? 401
      : code === 'FORBIDDEN' || code === 'NOT_FOUND'
        ? 403
        : code === 'CONFLICT'
          ? 409
          : code === 'VALIDATION_FAILED'
            ? 422
            : 503;
  return { ok: false, status, message: message ?? failure.message };
}
