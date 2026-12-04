import { describe, expect, it } from 'vitest';
import { isExperimentalInvestmentsEnabled } from '../experimental-investments';

describe('experimental investments switch', () => {
  it.each(['1', 'true'])('enables investments for %j', (value) => {
    expect(isExperimentalInvestmentsEnabled(value)).toBe(true);
  });

  it.each([undefined, '', '0', 'false', 'TRUE', 'True', 'yes', ' 1', 'true '])(
    'disables investments for %j',
    (value) => {
      expect(isExperimentalInvestmentsEnabled(value)).toBe(false);
    },
  );
});
