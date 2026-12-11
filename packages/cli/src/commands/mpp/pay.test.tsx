import type {
  IMppResource,
  ISpendRequestResource,
  MppDecodeResult,
} from '@stripe/link-sdk';
import { render } from 'ink-testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildUserAgent } from '../../utils/user-agent';
import {
  buildHeaders,
  buildMppSpendRequestParams,
  MppPay,
  MppPayInputError,
  runMppPayFullFlow,
} from './pay';

const WWW_AUTHENTICATE = 'Payment id="ch_001", realm="merchant.example"';

const DECODED: MppDecodeResult = {
  payment_required: true,
  challenges: [
    {
      id: 'ch_001',
      realm: 'merchant.example',
      method: 'stripe',
      intent: 'charge',
      network_id: 'net_001',
      request_json: { amount: '1000', currency: 'usd' },
    },
  ],
  www_authenticate: WWW_AUTHENTICATE,
  request: { url: 'https://merchant.example/challenge', method: 'GET' },
};

beforeEach(() => {
  vi.stubGlobal('__CLI_VERSION__', 'test');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('buildHeaders', () => {
  it('defaults to JSON when a body is supplied, including an empty body', () => {
    expect(
      buildHeaders('{"hello":"world"}', undefined).get('content-type'),
    ).toBe('application/json');
    expect(buildHeaders('', undefined).get('content-type')).toBe(
      'application/json',
    );
    expect(buildHeaders(undefined, undefined).has('content-type')).toBe(false);
  });

  it.each(['content-type', 'Content-Type', 'CONTENT-TYPE'])(
    'replaces the default with an explicit %s without duplication',
    (name) => {
      const headers = buildHeaders('{}', [`${name}: application/json`]);
      expect(headers.get('content-type')).toBe('application/json');
      const overridden = buildHeaders('{}', [`${name}: text/plain`]);
      expect(overridden.get('content-type')).toBe('text/plain');
    },
  );

  it('preserves the default user agent and case-insensitive explicit overrides', () => {
    expect(buildHeaders(undefined, undefined).get('user-agent')).toBe(
      buildUserAgent('test', process.env),
    );
    expect(
      buildHeaders(undefined, ['user-agent: custom-agent']).get('user-agent'),
    ).toBe('custom-agent');
  });
});

describe('buildMppSpendRequestParams', () => {
  const challenge = DECODED.payment_required ? DECODED.challenges[0] : never();
  const base = {
    context: 'context',
    amountOverride: undefined,
    paymentMethodId: 'pd_test_123',
    test: false,
    approve: false,
    paymentMethodsFactory: vi.fn(),
  };

  it('takes amount, currency and network from the challenge', async () => {
    await expect(
      buildMppSpendRequestParams(challenge, base),
    ).resolves.toMatchObject({
      amount: 1000,
      currency: 'usd',
      network_id: 'net_001',
      payment_details: 'pd_test_123',
    });
  });

  it.each(['0', '-5', '10.5', 'abc'])(
    'rejects a challenge amount of %s',
    async (amount) => {
      await expect(
        buildMppSpendRequestParams(
          { ...challenge, request_json: { amount, currency: 'usd' } },
          base,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    },
  );

  it('reports a missing payment method as NO_PAYMENT_METHOD', async () => {
    const error = await buildMppSpendRequestParams(challenge, {
      ...base,
      paymentMethodId: undefined,
      paymentMethodsFactory: () =>
        ({ list: vi.fn().mockResolvedValue([]) }) as never,
    }).catch((err) => err);
    expect(error).toBeInstanceOf(MppPayInputError);
    expect(error.code).toBe('NO_PAYMENT_METHOD');
  });
});

describe('runMppPayFullFlow', () => {
  it.each([
    { approve: false, useApprovalPolicy: false },
    { approve: true, useApprovalPolicy: false },
    { approve: false, useApprovalPolicy: true },
    { approve: true, useApprovalPolicy: true },
  ])(
    'creates a spend request with approve=$approve and useApprovalPolicy=$useApprovalPolicy',
    async ({ approve, useApprovalPolicy }) => {
      const repository = approvedRepository();

      await runFullFlow(repository, 1000, approve, useApprovalPolicy);

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          approve: approve || useApprovalPolicy || undefined,
          use_approval_policy: useApprovalPolicy || undefined,
        }),
      );
    },
  );

  it('rejects an explicit amount that conflicts with the challenge', async () => {
    const repository = approvedRepository();

    await expect(runFullFlow(repository, 2000)).rejects.toThrow(
      '--amount must match the MPP challenge amount (1000)',
    );
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('returns the decoded response as-is when payment is not required', async () => {
    const mppResource = mpp({
      payment_required: false,
      response: { status: 200, headers: {}, body: 'already complete' },
    });

    await expect(
      runFullFlow(approvedRepository(), 1000, false, false, mppResource),
    ).resolves.toMatchObject({ status: 200, body: 'already complete' });
    expect(mppResource.pay).not.toHaveBeenCalled();
  });

  it('pays the resolved request decode() found the challenge at, not the original URL', async () => {
    const mppResource = mpp({
      ...DECODED,
      request: { url: 'https://merchant.example/resolved', method: 'GET' },
    });

    await runFullFlow(approvedRepository(), 1000, false, false, mppResource);

    expect(mppResource.pay).toHaveBeenCalledWith(
      { url: 'https://merchant.example/resolved', method: 'GET' },
      { spendRequestId: 'lsrq_123', approvedChallenge: WWW_AUTHENTICATE },
    );
  });
});

describe('MppPay', () => {
  it('keeps the approved challenge pin in the interactive continuation', async () => {
    const mppResource = mpp();
    const onComplete = vi.fn();

    render(
      <MppPay
        url="https://merchant.example/challenge"
        spendRequestId="lsrq_123"
        approvedChallenge={WWW_AUTHENTICATE}
        method="GET"
        mpp={mppResource}
        repository={approvedRepository()}
        paymentMethodsFactory={vi.fn()}
        onComplete={onComplete}
      />,
    );

    await vi.waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(mppResource.pay).toHaveBeenCalledWith(expect.anything(), {
      spendRequestId: 'lsrq_123',
      approvedChallenge: WWW_AUTHENTICATE,
    });
  });
});

function mpp(decoded: MppDecodeResult = DECODED) {
  return {
    decode: vi.fn().mockResolvedValue(decoded),
    pay: vi.fn().mockResolvedValue({ status: 200, headers: {}, body: 'paid' }),
  } as unknown as IMppResource;
}

function approvedRepository() {
  return {
    create: vi.fn().mockResolvedValue({
      id: 'lsrq_123',
      status: 'pending_approval',
    }),
    retrieve: vi.fn().mockResolvedValue({ id: 'lsrq_123', status: 'approved' }),
  } as unknown as ISpendRequestResource;
}

function runFullFlow(
  repository: ISpendRequestResource,
  amountOverride = 1000,
  approve = false,
  useApprovalPolicy = false,
  mppResource = mpp(),
) {
  return runMppPayFullFlow({
    url: 'https://merchant.example/challenge',
    method: 'GET',
    data: undefined,
    headers: undefined,
    context:
      'Buy a test item from the merchant after explicit Link approval for this machine payment request.',
    amountOverride,
    paymentMethodId: 'pd_test_123',
    test: true,
    approve,
    useApprovalPolicy,
    mpp: mppResource,
    repository,
    paymentMethodsFactory: vi.fn(),
  });
}

function never(): never {
  throw new Error('unreachable');
}
