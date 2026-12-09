import type { SpendRequest } from '@stripe/link-sdk';

/**
 * Format a spend request's buffer for display, e.g. "1500 (manually_set)".
 * Returns null when the API did not return a buffer.
 */
export function formatBuffer(
  request: Pick<SpendRequest, 'buffer_amount' | 'buffer_source'>,
  formatValue: (amount: number) => string = String,
): string | null {
  if (request.buffer_amount == null) return null;
  const value = formatValue(request.buffer_amount);
  return request.buffer_source ? `${value} (${request.buffer_source})` : value;
}
