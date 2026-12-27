export type AuthErrorCode =
  | 'UNAVAILABLE'
  | 'AUTHENTICATION_FAILED'
  | 'SESSION_CHANGED'
  | 'SESSION_STORAGE'
  | 'NETWORK_UNAVAILABLE'
  | 'INVALID_RESPONSE'
  | 'FORBIDDEN'
  | 'VALIDATION_FAILED'
  | 'CANCELLED';

const descriptions: Record<AuthErrorCode, string> = {
  UNAVAILABLE: 'Sign-in is not configured for this development build.',
  AUTHENTICATION_FAILED: 'Sign-in could not be verified. Please sign in again.',
  SESSION_CHANGED: 'The active account or company changed. Please try again.',
  SESSION_STORAGE: 'The session could not be saved securely. Please try again.',
  NETWORK_UNAVAILABLE:
    'The server could not be reached. Saved work is still available.',
  INVALID_RESPONSE: 'The server returned an unsupported response.',
  FORBIDDEN: 'This account does not have access to the requested information.',
  VALIDATION_FAILED: 'Check the information and try again.',
  CANCELLED: 'Sign-in was cancelled.',
};

/** Never pass provider exceptions, URLs, ID tokens or passwords into UI state. */
export class AuthClientError extends Error {
  constructor(readonly code: AuthErrorCode) {
    super(descriptions[code]);
    this.name = 'AuthClientError';
  }
}

export function safeAuthError(
  error: unknown,
  fallback: AuthErrorCode = 'AUTHENTICATION_FAILED',
): AuthClientError {
  return error instanceof AuthClientError
    ? error
    : new AuthClientError(fallback);
}
