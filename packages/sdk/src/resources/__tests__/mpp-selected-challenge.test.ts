import { Challenge } from 'mppx';
import { expect, it, vi } from 'vitest';
import type { ISpendRequestResource } from '@/resources/interfaces';
import { MppResource } from '@/resources/mpp';

const { createCredential } = vi.hoisted(() => ({ createCredential: vi.fn() }));

// Exercise real mppx selection with a different supported offer preference.
vi.mock('mppx/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('mppx/client')>();
  return {
    ...actual,
    Mppx: {
      ...actual.Mppx,
      create: (options: Parameters<typeof actual.Mppx.create>[0]) => {
        const client = actual.Mppx.create({
          ...options,
          orderChallenges: (candidates) => [...candidates].reverse(),
        });
        const preparePayment = client.preparePayment.bind(client);
        return {
          ...client,
          preparePayment: async (
            ...args: Parameters<typeof preparePayment>
          ) => {
            const payment = await preparePayment(...args);
            return {
              ...payment,
              createCredential: (
                ...args: Parameters<typeof payment.createCredential>
              ) => {
                createCredential();
                return payment.createCredential(...args);
              },
            };
          },
        };
      },
    },
  };
});

it.each(
  (['charge', 'session'] as const).flatMap((intent) =>
    [true, false].flatMap((withApproval) =>
      ['metadata', 'realm'].map((change) => ({ intent, withApproval, change })),
    ),
  ),
)(
  'rejects selected $intent with changed $change (approval=$withApproval)',
  async ({ intent, withApproval, change }) => {
    createCredential.mockClear();
    const request = {
      amount: '1000',
      currency: 'usd',
      decimals: 2,
      networkId: 'net_001',
      paymentMethodTypes: ['card'],
    };
    const approved = Challenge.serialize({
      id: 'ch_approved',
      realm: 'merchant.example',
      method: 'stripe',
      intent,
      request,
      meta: { order: 'order_A' },
    });
    const otherOrder = Challenge.serialize({
      id: 'ch_other',
      realm: change === 'realm' ? 'other.example' : 'merchant.example',
      method: 'stripe',
      intent,
      request,
      meta: { order: change === 'metadata' ? 'order_B' : 'order_A' },
    });
    const refreshedResponse = new Response('payment required', {
      status: 402,
      headers: { 'www-authenticate': `${approved}, ${otherOrder}` },
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(refreshedResponse)
      .mockResolvedValueOnce(new Response('paid'));
    const retrieve = vi.fn().mockResolvedValue({
      id: 'lsrq_123',
      status: 'approved',
      credential_type: 'shared_payment_token',
      amount: 1000,
      currency: 'usd',
      network_id: 'net_001',
      shared_payment_token: { id: 'spt_test_123' },
    });

    await expect(
      new MppResource({ accessToken: 'test_token', fetch }, {
        retrieve,
      } as unknown as ISpendRequestResource).pay(
        { url: 'https://merchant.example/pay' },
        {
          spendRequestId: 'lsrq_123',
          ...(withApproval && { approvedChallenge: approved }),
        },
      ),
    ).rejects.toThrow(/challenge changed after approval/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(createCredential).not.toHaveBeenCalled();
    expect(refreshedResponse.bodyUsed).toBe(true);
  },
);
