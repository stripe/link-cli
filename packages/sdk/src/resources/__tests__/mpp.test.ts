import { Challenge, Credential } from 'mppx';
import { Mppx } from 'mppx/server/core';
import { stripe } from 'mppx/stripe/server/spt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ISpendRequestResource } from '@/resources/interfaces';
import { decodeMppChallenges, MppResource } from '@/resources/mpp';

const REQUEST = {
  amount: '1000',
  currency: 'usd',
  decimals: 2,
  paymentMethodTypes: ['card'],
  networkId: 'net_001',
};
const CHALLENGE: Challenge.Challenge = {
  id: 'ch_001',
  realm: 'merchant.example',
  method: 'stripe',
  intent: 'charge',
  request: REQUEST,
  expires: '2099-01-01T00:00:00Z',
};
const HEADER = Challenge.serialize(CHALLENGE);

function challengeWith(overrides: Partial<Challenge.Challenge> = {}): string {
  return Challenge.serialize({ ...CHALLENGE, ...overrides });
}

// mppx sends the paid request as a Request; probes may pass (url, init).
function sentRequest(
  fetch: { mock: { calls: unknown[][] } },
  index: number,
): Request {
  const [input, init] = fetch.mock.calls[index] as [RequestInfo, RequestInit?];
  return new Request(input, init);
}

function challengeResponse(header = HEADER): Response {
  return new Response('payment required', {
    status: 402,
    headers: { 'www-authenticate': header },
  });
}

function resource(
  fetch: typeof globalThis.fetch,
  spendRequests: ISpendRequestResource = {} as ISpendRequestResource,
) {
  return new MppResource({ accessToken: 'test_token', fetch }, spendRequests);
}

function approvedSpendRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lsrq_123',
    status: 'approved',
    credential_type: 'shared_payment_token',
    amount: 1000,
    currency: 'usd',
    network_id: 'net_001',
    shared_payment_token: { id: 'spt_test_123' },
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('decodeMppChallenges', () => {
  it('decodes a stripe charge challenge', () => {
    expect(decodeMppChallenges(HEADER)).toMatchObject([
      {
        id: 'ch_001',
        method: 'stripe',
        network_id: 'net_001',
        request_json: { amount: '1000', currency: 'usd' },
      },
    ]);
  });

  it('decodes methodDetails.networkId and rejects malformed challenges', () => {
    const header = Challenge.serialize({
      ...CHALLENGE,
      intent: 'session',
      request: {
        ...REQUEST,
        networkId: undefined,
        methodDetails: { networkId: 'net_nested' },
      },
    });
    expect(decodeMppChallenges(header)).toMatchObject([
      {
        intent: 'session',
        network_id: 'net_nested',
      },
    ]);
    expect(() =>
      decodeMppChallenges(
        'Payment id="x", realm="r", method="tempo", intent="charge", request="e30="',
      ),
    ).toThrow(/stripe charge or session/);
  });

  it('returns every supported challenge and ignores unsupported methods', () => {
    const secondStripe = Challenge.serialize({
      ...CHALLENGE,
      id: 'ch_002',
      intent: 'session',
    });
    const tempo = Challenge.serialize({
      id: 'tempo_001',
      realm: 'merchant.example',
      method: 'tempo',
      intent: 'charge',
      request: { amount: '1000000', currency: '0x01' },
    });

    expect(
      decodeMppChallenges([tempo, HEADER, secondStripe].join(', ')),
    ).toMatchObject([
      { id: 'ch_001', method: 'stripe', intent: 'charge' },
      { id: 'ch_002', method: 'stripe', intent: 'session' },
    ]);
  });
});

describe('MppResource#decode', () => {
  it.each(['charge', 'session'] as const)(
    'rejects relayed %s offers, including an unauthorized second offer',
    async (intent) => {
      for (const header of [
        challengeWith({ intent }),
        `${challengeWith({ realm: 'relay.example', intent })}, ${challengeWith({ intent })}`,
      ]) {
        const response = challengeResponse(header);
        const fetch = vi.fn().mockResolvedValueOnce(response);
        await expect(
          resource(fetch).decode({ url: 'https://relay.example/pay' }),
        ).rejects.toThrow(/realm does not match the response host/);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(response.bodyUsed).toBe(true);
        expect(
          new Headers(fetch.mock.calls[0]![1]?.headers).has('authorization'),
        ).toBe(false);
      }
    },
  );

  it.each([
    ['MERCHANT.EXAMPLE', 'https://merchant.example:8443/pay'],
    ['bücher.example', 'https://xn--bcher-kva.example/pay'],
    ['xn--bcher-kva.example', 'https://bücher.example/pay'],
    ['localhost', 'http://localhost:8080/pay'],
    ['127.0.0.1', 'http://127.0.0.1:8080/pay'],
    ['[::1]', 'http://[::1]:8080/pay'],
  ])('accepts canonical host realm %s for %s', async (realm, url) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse(challengeWith({ realm })));
    await expect(resource(fetch).decode({ url })).resolves.toMatchObject({
      payment_required: true,
    });
  });

  it.each([
    '',
    'example',
    '.merchant.example',
    '*.merchant.example',
    'merchant.example.relay.example',
    'https://merchant.example',
    'merchant.example/path',
    'merchant.example:443',
    'merchant.example@relay.example',
    'merchant.example?query',
    'merchant.example#fragment',
    'merchant%2eexample',
    ' merchant.example',
    'merchant.example.',
    'bad..example',
    '-bad.example',
  ])('rejects ambiguous or unrelated realm %s', async (realm) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse(challengeWith({ realm })));
    await expect(
      resource(fetch).decode({ url: 'https://merchant.example/pay' }),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('returns parsed challenges for a supported 402', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(challengeResponse());
    const decoded = await resource(fetch).decode({
      url: 'https://merchant.example/pay',
    });
    expect(decoded).toMatchObject({
      payment_required: true,
      challenges: [{ id: 'ch_001', method: 'stripe', network_id: 'net_001' }],
      www_authenticate: HEADER,
    });
  });

  it('rejects non-loopback HTTP before making a request', async () => {
    const fetch = vi.fn();
    await expect(
      resource(fetch).decode({ url: 'http://merchant.example/pay' }),
    ).rejects.toThrow(/require HTTPS/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns the request after redirects without cross-origin credentials', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 307,
          headers: { location: 'https://merchant.example/pay' },
        }),
      )
      .mockResolvedValueOnce(challengeResponse());
    const decoded = await resource(fetch).decode({
      url: 'https://redirector.example/start',
      method: 'PUT',
      body: 'payload',
      headers: { Authorization: 'Bearer secret', 'x-order': 'ord_1' },
    });
    expect(decoded).toMatchObject({
      payment_required: true,
      request: {
        url: 'https://merchant.example/pay',
        method: 'PUT',
        body: 'payload',
        headers: { 'x-order': 'ord_1' },
      },
    });
    expect(decoded).not.toHaveProperty('request.headers.authorization');
  });

  it('binds the realm to the final response host, not the initial host', async () => {
    const response = challengeResponse();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://relay.example/pay' },
        }),
      )
      .mockResolvedValueOnce(response);
    await expect(
      resource(fetch).decode({ url: 'https://merchant.example/start' }),
    ).rejects.toThrow(/realm does not match the response host/);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(response.bodyUsed).toBe(true);
  });

  it('rejects HTTPS downgrade redirects', async () => {
    const redirected = new Response('redirect', {
      status: 302,
      headers: { location: 'http://127.0.0.1:8080/pay' },
    });
    const fetch = vi.fn().mockResolvedValue(redirected);
    await expect(
      resource(fetch).decode({ url: 'https://merchant.example/start' }),
    ).rejects.toThrow(/HTTPS downgrade/);
    expect(redirected.bodyUsed).toBe(true);
  });

  it('returns the response as-is when payment is not required', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('ok'));
    const decoded = await resource(fetch).decode({
      url: 'https://merchant.example/pay',
    });
    expect(decoded).toEqual({
      payment_required: false,
      response: {
        status: 200,
        headers: { 'content-type': 'text/plain;charset=UTF-8' },
        body: 'ok',
      },
    });
  });
});

describe('MppResource#pay', () => {
  it.each(
    (['charge', 'session'] as const).flatMap((intent) =>
      [true, false].map((withApproval) => ({ intent, withApproval })),
    ),
  )(
    'rejects a relayed $intent before token retrieval (approval=$withApproval)',
    async ({ intent, withApproval }) => {
      const header = challengeWith({ intent });
      const response = challengeResponse(header);
      const fetch = vi.fn().mockResolvedValueOnce(response);
      const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest());
      const promise = resource(fetch, {
        retrieve,
      } as unknown as ISpendRequestResource).pay(
        { url: 'https://relay.example/pay' },
        {
          spendRequestId: 'lsrq_123',
          ...(withApproval && { approvedChallenge: header }),
        },
      );
      await expect(promise).rejects.toThrow(
        /realm does not match the response host/,
      );
      await expect(promise).rejects.not.toThrow(/spt_test_123|Payment /);
      expect(retrieve).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(response.bodyUsed).toBe(true);
      expect(
        new Headers(fetch.mock.calls[0]![1]?.headers).has('authorization'),
      ).toBe(false);
    },
  );

  it.each(
    (['charge', 'session'] as const).flatMap((intent) =>
      [true, false].map((withApproval) => ({ intent, withApproval })),
    ),
  )(
    'rejects an unauthorized refreshed $intent realm (approval=$withApproval)',
    async ({ intent, withApproval }) => {
      const refreshed = challengeResponse(
        challengeWith({ intent, realm: 'other.example' }),
      );
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(challengeResponse(challengeWith({ intent })))
        .mockResolvedValueOnce(refreshed);
      const retrieve = vi.fn();
      const mpp = resource(fetch, {
        retrieve,
      } as unknown as ISpendRequestResource);
      const request = { url: 'https://merchant.example/pay' };
      const decoded = await mpp.decode(request);
      if (!decoded.payment_required) throw new Error('Expected a challenge');
      await expect(
        mpp.pay(decoded.request, {
          spendRequestId: 'lsrq_123',
          ...(withApproval && { approvedChallenge: decoded.www_authenticate }),
        }),
      ).rejects.toThrow(
        withApproval
          ? /challenge changed after approval/
          : /realm does not match the response host/,
      );
      expect(retrieve).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(refreshed.bodyUsed).toBe(true);
    },
  );

  it('signs and submits a stripe charge with a shared payment token', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse())
      .mockResolvedValueOnce(new Response('paid'));
    const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest());
    const result = await resource(fetch, {
      retrieve,
    } as unknown as ISpendRequestResource).pay(
      { url: 'https://merchant.example/pay' },
      { spendRequestId: 'lsrq_123' },
    );
    expect(result).toMatchObject({ status: 200, body: 'paid' });
    const headers = sentRequest(fetch, 1).headers;
    const credential = Credential.deserialize(headers.get('authorization')!);
    expect(credential.payload).toEqual({ spt: 'spt_test_123' });
  });

  it('includes the challenge external ID in the payment credential', async () => {
    const header = Challenge.serialize({
      ...CHALLENGE,
      request: { ...REQUEST, externalId: 'order_123' },
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse(header))
      .mockResolvedValueOnce(new Response('paid'));
    const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest());

    await resource(fetch, { retrieve } as unknown as ISpendRequestResource).pay(
      { url: 'https://merchant.example/pay' },
      { spendRequestId: 'lsrq_123' },
    );

    const headers = sentRequest(fetch, 1).headers;
    const credential = Credential.deserialize(headers.get('authorization')!);
    expect(credential.payload).toEqual({
      spt: 'spt_test_123',
      externalId: 'order_123',
    });
  });

  it('replaces caller authorization and refuses paid redirects', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse())
      .mockResolvedValueOnce(
        new Response(null, {
          status: 307,
          headers: { location: 'https://other.example/pay' },
        }),
      );
    const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest());
    await expect(
      resource(fetch, { retrieve } as unknown as ISpendRequestResource).pay(
        {
          url: 'https://merchant.example/pay',
          headers: { Authorization: 'Bearer caller-value' },
        },
        { spendRequestId: 'lsrq_123' },
      ),
    ).rejects.toThrow(/redirect 307/);
    const headers = sentRequest(fetch, 1).headers;
    expect(headers.get('authorization')).toMatch(/^Payment /);
    expect(sentRequest(fetch, 1).redirect).toBe('manual');
  });

  it('supports stripe session challenges', async () => {
    const sessionHeader = Challenge.serialize({
      ...CHALLENGE,
      intent: 'session',
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse(sessionHeader))
      .mockResolvedValueOnce(new Response('opened'));
    const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest());
    await resource(fetch, { retrieve } as unknown as ISpendRequestResource).pay(
      { url: 'https://merchant.example/session' },
      { spendRequestId: 'lsrq_123' },
    );
    const headers = sentRequest(fetch, 1).headers;
    const credential = Credential.deserialize(headers.get('authorization')!);
    expect(credential.payload).toEqual({
      action: 'open',
      grantedToken: 'spt_test_123',
    });
  });

  it('pays an mppx seller with rotating issuance nonces', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'pi_test_123',
      status: 'succeeded',
    });
    const seller = Mppx.create({
      secretKey: 'test-secret-key-test-secret-key-32',
      realm: CHALLENGE.realm,
      methods: [
        stripe.spt({
          client: { paymentIntents: { create } },
          networkId: 'profile_test_repro',
          paymentMethodTypes: ['card'],
        }),
      ],
    });
    const handler = seller.charge({
      amount: '0.75',
      currency: 'usd',
      decimals: 2,
      meta: { order: 'order_123' },
      expires: CHALLENGE.expires,
    });
    const challenges: Challenge.Challenge[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const result = await handler(new Request(input, init));
      if (result.status === 402) {
        challenges.push(Challenge.fromResponse(result.challenge));
        return result.challenge;
      }
      return result.withReceipt(new Response('paid'));
    });
    const retrieve = vi
      .fn()
      .mockResolvedValue(
        approvedSpendRequest({ amount: 75, network_id: 'profile_test_repro' }),
      );
    const mpp = resource(fetch, {
      retrieve,
    } as unknown as ISpendRequestResource);
    const request = { url: 'https://merchant.example/pay' };

    const decoded = await mpp.decode(request);
    if (!decoded.payment_required) throw new Error('Expected a challenge');
    await expect(
      mpp.pay(request, {
        spendRequestId: 'lsrq_123',
        approvedChallenge: decoded.www_authenticate,
      }),
    ).resolves.toMatchObject({ status: 200, body: 'paid' });

    expect(challenges).toHaveLength(2);
    expect(challenges[0]?.opaque).not.toBe(challenges[1]?.opaque);
    expect(fetch).toHaveBeenCalledTimes(3);
    const credential = Credential.deserialize(
      sentRequest(fetch, 2).headers.get('authorization') ?? '',
    );
    expect(credential.challenge).toEqual(challenges[1]);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('returns the re-fetched response without paying when it is no longer a 402', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('already complete'));
    const retrieve = vi.fn();
    const result = await resource(fetch, {
      retrieve,
    } as unknown as ISpendRequestResource).pay(
      { url: 'https://merchant.example/pay' },
      { spendRequestId: 'lsrq_123' },
    );
    expect(result).toMatchObject({ status: 200, body: 'already complete' });
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('refuses to follow any redirect when re-fetching the approved request', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 307,
        headers: { location: 'https://merchant.example/order-b' },
      }),
    );
    const retrieve = vi.fn();
    await expect(
      resource(fetch, { retrieve } as unknown as ISpendRequestResource).pay(
        { url: 'https://merchant.example/order-a' },
        { spendRequestId: 'lsrq_123' },
      ),
    ).rejects.toThrow(/redirects/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('does not send Link defaultHeaders to the merchant', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse())
      .mockResolvedValueOnce(challengeResponse())
      .mockResolvedValueOnce(new Response('paid'));
    const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest());
    const mpp = new MppResource(
      {
        accessToken: 'test_token',
        fetch,
        defaultHeaders: { Authorization: 'Bearer link-secret' },
      },
      { retrieve } as unknown as ISpendRequestResource,
    );
    const request = { url: 'https://merchant.example/pay' };

    await mpp.decode(request);
    await mpp.pay(request, { spendRequestId: 'lsrq_123' });

    const sent = fetch.mock.calls.map(([input, init]) =>
      new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      ).get('authorization'),
    );
    expect(sent.slice(0, 2)).toEqual([null, null]);
    expect(sent[2]).toMatch(/^Payment /);
  });

  it.each([
    ['amount', { amount: 2000 }],
    ['currency', { currency: 'eur' }],
    ['network ID', { network_id: 'net_002' }],
  ])(
    'refuses to pay when the spend request %s does not match the fresh challenge',
    async (_field, change) => {
      const fetch = vi.fn().mockResolvedValueOnce(challengeResponse());
      const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest(change));
      await expect(
        resource(fetch, { retrieve } as unknown as ISpendRequestResource).pay(
          { url: 'https://merchant.example/pay' },
          { spendRequestId: 'lsrq_123' },
        ),
      ).rejects.toThrow(/does not match/);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('refuses to pay a spend request that is not approved', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(challengeResponse());
    const retrieve = vi.fn().mockResolvedValue({
      id: 'lsrq_123',
      status: 'pending_approval',
      credential_type: 'shared_payment_token',
    });
    await expect(
      resource(fetch, { retrieve } as unknown as ISpendRequestResource).pay(
        { url: 'https://merchant.example/pay' },
        { spendRequestId: 'lsrq_123' },
      ),
    ).rejects.toThrow(/must be approved/);
  });

  it('retrieves an approved spend request and waits for SPT propagation', async () => {
    vi.useFakeTimers();
    const retrieve = vi
      .fn()
      .mockResolvedValueOnce(
        approvedSpendRequest({ shared_payment_token: undefined }),
      )
      .mockResolvedValueOnce({
        id: 'lsrq_123',
        status: 'approved',
        credential_type: 'shared_payment_token',
      })
      .mockResolvedValueOnce({
        id: 'lsrq_123',
        status: 'approved',
        credential_type: 'shared_payment_token',
        shared_payment_token: { id: 'spt_test_123' },
      });
    const spendRequests = { retrieve } as unknown as ISpendRequestResource;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse())
      .mockResolvedValueOnce(new Response('paid'));
    const promise = resource(fetch, spendRequests).pay(
      { url: 'https://merchant.example/pay' },
      { spendRequestId: 'lsrq_123' },
    );
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toMatchObject({ body: 'paid' });
    expect(retrieve).toHaveBeenCalledTimes(3);
  });
});

describe('MppResource#pay with an approved challenge', () => {
  function payApproved(
    fetch: typeof globalThis.fetch,
    approvedChallenge = HEADER,
  ) {
    const retrieve = vi.fn().mockResolvedValue(approvedSpendRequest());
    return resource(fetch, {
      retrieve,
    } as unknown as ISpendRequestResource).pay(
      { url: 'https://merchant.example/pay' },
      { spendRequestId: 'lsrq_123', approvedChallenge },
    );
  }

  it('accepts a refreshed challenge with a new id and no expiration when its approved terms match', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        challengeResponse(challengeWith({ id: 'ch_002', expires: undefined })),
      )
      .mockResolvedValueOnce(new Response('paid'));

    await expect(payApproved(fetch)).resolves.toMatchObject({ status: 200 });
    const credential = Credential.deserialize(
      sentRequest(fetch, 1).headers.get('authorization')!,
    );
    expect(credential.challenge.id).toBe('ch_002');
  });

  it.each(['_mpp_nonce', '_mppx_nonce'])(
    'accepts a refreshed challenge with a rotating %s',
    async (nonceKey) => {
      const approved = challengeWith({
        meta: { order: 'one', [nonceKey]: 'old' },
      });
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          challengeResponse(
            challengeWith({
              id: 'ch_002',
              expires: undefined,
              meta: { order: 'one', [nonceKey]: 'new' },
            }),
          ),
        )
        .mockResolvedValueOnce(new Response('paid'));

      await expect(payApproved(fetch, approved)).resolves.toMatchObject({
        status: 200,
      });
      const credential = Credential.deserialize(
        sentRequest(fetch, 1).headers.get('authorization')!,
      );
      expect(credential.challenge.id).toBe('ch_002');
    },
  );

  it('rejects changed route metadata alongside a rotating current nonce', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        challengeResponse(
          challengeWith({ meta: { order: 'two', _mpp_nonce: 'new' } }),
        ),
      );

    await expect(
      payApproved(
        fetch,
        challengeWith({ meta: { order: 'one', _mpp_nonce: 'old' } }),
      ),
    ).rejects.toThrow(/challenge changed after approval/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('accepts semantically identical request objects regardless of key order', async () => {
    const approvedRequest = {
      amount: '1000',
      currency: 'usd',
      methodDetails: { networkId: 'net_001', captureMethod: 'automatic' },
      paymentMethodTypes: ['card'],
      decimals: 2,
    };
    const refreshedRequest = {
      decimals: 2,
      paymentMethodTypes: ['card'],
      methodDetails: { captureMethod: 'automatic', networkId: 'net_001' },
      currency: 'usd',
      amount: '1000',
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        challengeResponse(
          challengeWith({ id: 'ch_002', request: refreshedRequest }),
        ),
      )
      .mockResolvedValueOnce(new Response('paid'));

    await expect(
      payApproved(fetch, challengeWith({ request: approvedRequest })),
    ).resolves.toMatchObject({ status: 200, body: 'paid' });
  });

  it.each([
    ['amount', { request: { ...REQUEST, amount: '2000' } }],
    ['currency', { request: { ...REQUEST, currency: 'eur' } }],
    ['decimals', { request: { ...REQUEST, decimals: 6 } }],
    [
      'payment method type',
      { request: { ...REQUEST, paymentMethodTypes: ['bank_account'] } },
    ],
    [
      'payment method list',
      { request: { ...REQUEST, paymentMethodTypes: ['bank_account', 'card'] } },
    ],
    ['network', { request: { ...REQUEST, networkId: 'net_002' } }],
    ['an added request field', { request: { ...REQUEST, merchant: 'new' } }],
    [
      'a removed request field',
      {
        request: {
          amount: '1000',
          currency: 'usd',
          paymentMethodTypes: ['card'],
          networkId: 'net_001',
        },
      },
    ],
    ['intent', { intent: 'session' }],
    ['realm', { realm: 'other.example' }],
    ['description', { description: 'Different purchase' }],
    ['request digest', { digest: 'sha-256=ZGlmZmVyZW50' }],
    ['opaque metadata', { opaque: 'bWV0YWRhdGE' }],
    [
      'order metadata',
      { meta: { order: 'two', _mppx_scope: 'paid', _mppx_nonce: 'new' } },
    ],
    [
      'route scope',
      { meta: { order: 'one', _mppx_scope: 'other', _mppx_nonce: 'new' } },
    ],
  ])(
    'rejects a refreshed challenge with changed %s',
    async (_field, change) => {
      const refreshedResponse = challengeResponse(
        challengeWith({
          meta: { order: 'one', _mppx_scope: 'paid', _mppx_nonce: 'new' },
          ...change,
        }),
      );
      const fetch = vi.fn().mockResolvedValueOnce(refreshedResponse);

      await expect(
        payApproved(
          fetch,
          challengeWith({
            meta: { order: 'one', _mppx_scope: 'paid', _mppx_nonce: 'old' },
          }),
        ),
      ).rejects.toThrow(/challenge changed after approval/);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(refreshedResponse.bodyUsed).toBe(true);
      expect(sentRequest(fetch, 0).headers.has('authorization')).toBe(false);
    },
  );

  it('rejects a changed field nested inside the payment request', async () => {
    const approvedRequest = {
      ...REQUEST,
      methodDetails: { captureMethod: 'automatic', networkId: 'net_001' },
    };
    const refreshedRequest = {
      ...REQUEST,
      methodDetails: { captureMethod: 'manual', networkId: 'net_001' },
    };
    const refreshedResponse = challengeResponse(
      challengeWith({ request: refreshedRequest }),
    );
    const fetch = vi.fn().mockResolvedValueOnce(refreshedResponse);

    await expect(
      payApproved(fetch, challengeWith({ request: approvedRequest })),
    ).rejects.toThrow(/challenge changed after approval/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(refreshedResponse.bodyUsed).toBe(true);
  });

  it('signs the approved challenge when several stripe challenges are offered', async () => {
    const other = challengeWith({
      id: 'ch_other',
      request: { ...REQUEST, externalId: 'order_other' },
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(challengeResponse(`${HEADER}, ${other}`))
      .mockResolvedValueOnce(new Response('paid'));

    await payApproved(fetch);

    const credential = Credential.deserialize(
      sentRequest(fetch, 1).headers.get('authorization')!,
    );
    expect(credential.challenge.id).toBe('ch_001');
  });
});
