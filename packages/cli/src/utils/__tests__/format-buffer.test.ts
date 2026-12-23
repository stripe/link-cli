import { describe, expect, it } from 'vitest';
import { formatLinkAmount } from '../format-amount';
import { formatBuffer } from '../format-buffer';

describe('formatBuffer', () => {
  it('returns null when no buffer is returned', () => {
    expect(formatBuffer({})).toBeNull();
    expect(
      formatBuffer({ buffer_amount: null, buffer_source: null }),
    ).toBeNull();
  });

  it('shows the amount and source', () => {
    expect(
      formatBuffer({ buffer_amount: 1500, buffer_source: 'manually_set' }),
    ).toBe('1500 (manually_set)');
    expect(
      formatBuffer({ buffer_amount: 1300, buffer_source: 'automatic' }, (v) =>
        formatLinkAmount(v, 'usd'),
      ),
    ).toBe('$13.00 (automatic)');
  });

  it('shows a zero buffer without a source', () => {
    expect(formatBuffer({ buffer_amount: 0 })).toBe('0');
  });
});
