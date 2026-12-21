import { LinkApiError, LinkTransportError } from '@stripe/link-sdk';
import { describe, expect, it } from 'vitest';
import { isDeadSessionError, LinkAuthenticationError } from '../errors';

describe('isDeadSessionError', () => {
  it.each([
    [400, 'invalid_grant'],
    [401, 'invalid_grant'],
    [400, 'invalid_token'],
    [401, 'invalid_token'],
  ])('is true for a %i %s API error', (status, code) => {
    expect(
      isDeadSessionError(new LinkApiError('refresh failed', { status, code })),
    ).toBe(true);
  });

  it.each([
    [500, 'server_error'],
    [503, undefined],
    [429, 'rate_limited'],
    [400, 'invalid_request'],
    [400, 'invalid_client'],
  ])('is false for a %i %s API error', (status, code) => {
    expect(
      isDeadSessionError(new LinkApiError('refresh failed', { status, code })),
    ).toBe(false);
  });

  it('is false for transport errors and other errors', () => {
    expect(isDeadSessionError(new LinkTransportError('network down'))).toBe(
      false,
    );
    expect(
      isDeadSessionError(new LinkAuthenticationError('not authenticated')),
    ).toBe(false);
    expect(isDeadSessionError(new Error('invalid_grant'))).toBe(false);
    expect(isDeadSessionError(undefined)).toBe(false);
  });
});
