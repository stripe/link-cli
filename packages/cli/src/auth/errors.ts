import { LinkApiError, LinkSdkError } from '@stripe/link-sdk';

export class LinkAuthenticationError extends LinkSdkError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, { code: 'not_authenticated', ...options });
  }
}

export interface ScopeEligibility {
  eligible: boolean;
  ineligibility_reasons: string[];
  description?: string;
}

export class LinkAuthorizationDeclinedError extends LinkSdkError {
  readonly scopeEligibility: Record<string, ScopeEligibility>;

  constructor(scopeEligibility: Record<string, ScopeEligibility>) {
    super(
      'Authorization declined: account is not eligible for requested scopes',
      { code: 'authorization_declined' },
    );
    this.scopeEligibility = scopeEligibility;
  }
}

// OAuth error codes meaning the refresh token is known to be unusable (revoked,
// expired, or otherwise rejected by Link). Only these justify discarding stored
// credentials; any other failure (network, 5xx, 429, unknown) leaves the session
// state unknown, so it must not be cleared or revoked.
const DEAD_SESSION_ERROR_CODES = new Set(['invalid_grant', 'invalid_token']);

export function isDeadSessionError(error: unknown): boolean {
  return (
    error instanceof LinkApiError && DEAD_SESSION_ERROR_CODES.has(error.code)
  );
}
