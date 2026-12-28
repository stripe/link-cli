import { describe, expect, it, vi } from 'vitest';
import { ApprovalPolicyResource } from '../resources/approval-policy';

function resourceWithPolicy(policy: object) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
    async () => Response.json(policy),
  );
  return new ApprovalPolicyResource({ accessToken: 'test', fetch });
}

const valid = {
  rules: [
    {
      action: 'auto_approve',
      limits: { per_purchase: { amount: 5000, currency: 'usd' } },
    },
  ],
};

describe('ApprovalPolicyResource.retrieve', () => {
  it('accepts a well-formed per-purchase limit', async () => {
    const res = resourceWithPolicy(valid);
    await expect(res.retrieve()).resolves.toMatchObject(valid);
  });

  it.each([0, -5000])(
    'rejects a non-positive per-purchase limit of %i instead of silently accepting it',
    async (amount) => {
      const res = resourceWithPolicy({
        rules: [
          {
            action: 'auto_approve',
            limits: { per_purchase: { amount, currency: 'usd' } },
          },
        ],
      });
      await expect(res.retrieve()).rejects.toThrow();
    },
  );
});
