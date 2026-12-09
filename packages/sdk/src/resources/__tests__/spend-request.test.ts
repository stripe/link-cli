import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkApiError } from '@/errors';
import type {
  CreateSpendRequestParams,
  ISpendRequestResource,
} from '@/resources/interfaces';
import {
  getDuplicateSpendRequest,
  SpendRequestResource,
} from '@/resources/spend-request';

const mockFetch = vi.fn();
const getAccessToken = vi.fn();

function mockFetchResponse(status: number, body: Record<string, unknown>) {
  mockFetch.mockResolvedValue({
    status,
    text: async () => JSON.stringify(body),
  });
}

function mockFetchRawResponse(status: number, rawBody: string) {
  mockFetch.mockResolvedValue({
    status,
    text: async () => rawBody,
  });
}

const validParams: CreateSpendRequestParams = {
  payment_details: 'pd_test123',
  merchant_name: 'Test Merchant',
  merchant_url: 'https://example.com',
  context: 'Office supplies',
  line_items: [{ name: 'Widget', unit_amount: 5000, quantity: 1 }],
  totals: [{ type: 'total', display_text: 'Total', amount: 5000 }],
};

const spendRequestResponse = {
  id: 'si_123',
  merchant_name: 'Test Merchant',
  merchant_url: 'https://example.com',
  context: 'Office supplies',
  line_items: [{ name: 'Widget', unit_amount: 5000, quantity: 1 }],
  totals: [{ type: 'total', display_text: 'Total', amount: 5000 }],
  payment_details: 'pd_test123',
  status: 'pending_approval',
  created_at: '2026-03-10T00:00:00Z',
  updated_at: '2026-03-10T00:00:00Z',
};

const sparseSpendRequestResponse = {
  id: 'si_sparse',
  status: 'created',
  created_at: '2026-03-10T00:00:00Z',
  updated_at: '2026-03-10T00:00:00Z',
  shared_payment_token: null,
};

describe('SpendRequestResource', () => {
  let repo: SpendRequestResource;

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    vi.clearAllMocks();
    getAccessToken.mockResolvedValue('test_token');
    repo = new SpendRequestResource({ getAccessToken });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('createSpendRequest', () => {
    it.each([
      1_800_000_000,
      '2027-01-15T08:00:00Z',
      '2027-01-15T08:00:00.999Z',
    ])(
      'converts request expiry %s through the public resource interface',
      async (expires_at) => {
        mockFetchResponse(200, {
          ...spendRequestResponse,
          expires_at: 1_800_000_000,
        });
        const resource: ISpendRequestResource = repo;
        const result = await resource.create({ ...validParams, expires_at });
        expect(JSON.parse(mockFetch.mock.calls[0]![1].body).expires_at).toBe(
          1_800_000_000,
        );
        expect(result.expires_at).toBe('2027-01-15T08:00:00Z');
      },
    );

    it.each([
      '2027-01-15T08:00:00',
      '2027-01-15T08:00:00+00:00',
      '2027-02-30T08:00:00Z',
    ])('rejects invalid or non-Z expiry %s before HTTP', async (expires_at) => {
      await expect(repo.create({ ...validParams, expires_at })).rejects.toThrow(
        'ending in Z',
      );
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'sends buffer_amount and returns buffer fields with delegated approval=%s',
      async (approve) => {
        mockFetchResponse(200, {
          ...spendRequestResponse,
          amount: 8500,
          buffer_amount: 1500,
          buffer_source: 'manually_set',
        });
        const result = await repo.create({
          ...validParams,
          amount: 8500,
          buffer_amount: 1500,
          approve,
        });
        const [url, opts] = mockFetch.mock.calls[0]!;
        expect(url).toBe(
          `https://api.link.com/spend_requests${approve ? '/create_delegated' : ''}`,
        );
        expect(JSON.parse(opts.body).buffer_amount).toBe(1500);
        expect(result.buffer_amount).toBe(1500);
        expect(result.buffer_source).toBe('manually_set');
      },
    );

    it('sends buffer_amount 0 to opt out of automatic buffering', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        buffer_amount: 0,
        buffer_source: 'manually_set',
      });
      await repo.create({ ...validParams, buffer_amount: 0 });
      expect(JSON.parse(mockFetch.mock.calls[0]![1].body).buffer_amount).toBe(
        0,
      );
    });

    it('omits buffer_amount when not set and accepts null buffer fields', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        buffer_amount: null,
        buffer_source: null,
      });
      const result = await repo.create(validParams);
      expect(JSON.parse(mockFetch.mock.calls[0]![1].body)).not.toHaveProperty(
        'buffer_amount',
      );
      expect(result.buffer_amount).toBeNull();
      expect(result.buffer_source).toBeNull();
    });

    it.each([false, true])(
      'passes callback context unchanged with delegated approval=%s',
      async (approve) => {
        mockFetchResponse(200, spendRequestResponse);
        const completion_callback_url =
          'https://agent.example.com/link/callback?return=%2fcheckout';
        const nonce = ' opaque+nonce ';
        await repo.create({
          ...validParams,
          completion_callback_url,
          nonce,
          approve,
        });
        const [url, opts] = mockFetch.mock.calls[0]!;
        expect(url).toBe(
          `https://api.link.com/spend_requests${approve ? '/create_delegated' : ''}`,
        );
        expect(JSON.parse(opts.body)).toEqual({
          ...validParams,
          completion_callback_url,
          nonce,
        });
      },
    );

    it.each(['create', 'retrieve'] as const)(
      'preserves encoded approval and action URLs on %s',
      async (method) => {
        const query =
          '?completion_callback_url=https%3A%2F%2Fagent.example%2Fcallback%3Freturn%3Da%252Fb&nonce=%20opaque%2Bnonce%20';
        const approval_url = `https://app.link.com/approve${query}`;
        const action_url = `https://app.link.com/verify${query}`;
        mockFetchResponse(200, {
          ...spendRequestResponse,
          approval_url,
          status: 'requires_action',
          status_details: {
            requires_action: {
              next_action: {
                type: 'identity_verification',
                display_message: 'Verify identity',
                resolution: 'create_new_spend_request',
                action_url,
              },
            },
          },
        });
        const result =
          method === 'create'
            ? await repo.create(validParams)
            : await repo.retrieve('si_123');
        expect(result?.approval_url).toBe(approval_url);
        expect(
          result?.status_details?.requires_action?.next_action?.action_url,
        ).toBe(action_url);
      },
    );

    it('sends POST to correct endpoint with JSON body and Bearer auth header', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create(validParams);

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests');
      expect(opts.method).toBe('POST');
      expect(opts.headers['Content-Type']).toBe('application/json');
      expect(opts.headers.Authorization).toBe('Bearer test_token');
      expect(opts.body).toBe(JSON.stringify(validParams));
    });

    it('returns SpendRequest on success', async () => {
      mockFetchResponse(200, spendRequestResponse);

      const result = await repo.create(validParams);

      expect(result).toEqual(spendRequestResponse);
    });

    it('includes device_id in approval details', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create({
        ...validParams,
        approval_details: {
          approved_at: 123,
          approval_method: 'programmatic',
          app_name: 'Test app',
          external_user_id: 'user_123',
          device_id: 'device_123',
        },
      });

      const [, opts] = mockFetch.mock.calls[0]!;
      expect(JSON.parse(opts.body).approval_details.device_id).toBe(
        'device_123',
      );
    });

    it('accepts omitted optional fields and a null shared payment token', async () => {
      mockFetchResponse(200, sparseSpendRequestResponse);

      await expect(repo.create(validParams)).resolves.toEqual(
        sparseSpendRequestResponse,
      );
    });

    it('accepts statuses added by newer API versions', async () => {
      const response = {
        ...sparseSpendRequestResponse,
        status: 'pending_merchant_action',
      };
      mockFetchResponse(200, response);

      await expect(repo.create(validParams)).resolves.toEqual(response);
    });

    it('rejects malformed successful responses', async () => {
      mockFetchResponse(200, { status: 'approved' });

      const error = await repo.create(validParams).catch((cause) => cause);
      expect(error.code).toBe('invalid_response');
    });

    it('throws on HTTP error with error message from body', async () => {
      mockFetchResponse(422, { error: { message: 'Invalid payment details' } });

      await expect(repo.create(validParams)).rejects.toThrow(
        'Failed to create spend request (422): Invalid payment details',
      );
    });

    it('throws on non-JSON error body with raw body in message', async () => {
      mockFetchRawResponse(502, 'Bad Gateway');

      await expect(repo.create(validParams)).rejects.toThrow(
        'Failed to create spend request (502): Bad Gateway',
      );
    });

    it('serializes credential_type and network_id in POST body and returns them', async () => {
      const paramsWithCredential: CreateSpendRequestParams = {
        ...validParams,
        credential_type: 'shared_payment_token',
        network_id: 'net_abc',
      };
      const responseWithCredential = {
        ...spendRequestResponse,
        credential_type: 'shared_payment_token',
        network_id: 'net_abc',
      };
      mockFetchResponse(200, responseWithCredential);

      const result = await repo.create(paramsWithCredential);

      const [, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.credential_type).toBe('shared_payment_token');
      expect(sentBody.network_id).toBe('net_abc');
      expect(result.credential_type).toBe('shared_payment_token');
      expect(result.network_id).toBe('net_abc');
    });

    it('serializes the Link Pay Token credential type and returns it', async () => {
      const responseWithCredentialType = {
        ...spendRequestResponse,
        credential_type: 'link_pay_token',
      };
      mockFetchResponse(200, responseWithCredentialType);

      const result = await repo.create({
        context: 'Checkout purchase approved by the user.',
        credential_type: 'link_pay_token',
        merchant_account_id: 'acct_lpt_target',
        amount: 5000,
        currency: 'usd',
      });

      const [, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.credential_type).toBe('link_pay_token');
      expect(sentBody.merchant_account_id).toBe('acct_lpt_target');
      expect(result.credential_type).toBe('link_pay_token');
    });

    it('serializes metadata in POST body', async () => {
      const paramsWithMetadata: CreateSpendRequestParams = {
        ...validParams,
        metadata: { order_id: 'ord_123', team: 'growth' },
      };
      mockFetchResponse(200, spendRequestResponse);

      await repo.create(paramsWithMetadata);

      const [, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.metadata).toEqual({
        order_id: 'ord_123',
        team: 'growth',
      });
    });

    it.each(['month', 'hour'] as const)(
      'serializes %s recurring terms in POST body',
      async (interval) => {
        mockFetchResponse(200, spendRequestResponse);

        await repo.create({
          ...validParams,
          recurring: { interval, interval_count: 2 },
        });

        const [, opts] = mockFetch.mock.calls[0]!;
        const sentBody = JSON.parse(opts.body);
        expect(sentBody.recurring).toEqual({
          interval,
          interval_count: 2,
        });
      },
    );

    it('serializes idempotency_key in the normal create body', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create({
        ...validParams,
        idempotency_key: '550e8400-e29b-41d4-a716-446655440000',
      });

      const [url, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(url).toBe('https://api.link.com/spend_requests');
      expect(sentBody.idempotency_key).toBe(
        '550e8400-e29b-41d4-a716-446655440000',
      );
    });

    it('does not include idempotency_key when it is omitted', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create(validParams);

      const [, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.idempotency_key).toBeUndefined();
    });

    it('does not include metadata in POST body when not set', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create(validParams);

      const [, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.metadata).toBeUndefined();
    });

    it('serializes test flag in POST body when true', async () => {
      const paramsWithTest: CreateSpendRequestParams = {
        ...validParams,
        test: true,
      };
      mockFetchResponse(200, spendRequestResponse);

      await repo.create(paramsWithTest);

      const [, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.test).toBe(true);
    });

    it('does not include test in POST body when not set', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create(validParams);

      const [, opts] = mockFetch.mock.calls[0]!;
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.test).toBeUndefined();
    });

    it('sends delegated requests to /spend_requests/create_delegated when approve is true', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create({
        ...validParams,
        approve: true,
        idempotency_key: 'delegated-key',
      });

      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests/create_delegated');
      const sentBody = JSON.parse(opts.body);
      expect(sentBody.approve).toBeUndefined();
      expect(sentBody.use_approval_policy).toBeUndefined();
      expect(sentBody.idempotency_key).toBe('delegated-key');
    });

    it('includes use_approval_policy in the delegated creation body without the approve routing flag', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create({
        ...validParams,
        approve: true,
        use_approval_policy: true,
        idempotency_key: 'delegated-key',
      });

      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests/create_delegated');
      expect(JSON.parse(opts.body)).toEqual({
        ...validParams,
        use_approval_policy: true,
        idempotency_key: 'delegated-key',
      });
    });

    it('sends use_approval_policy creations to create_delegated without the approve routing flag', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create({ ...validParams, use_approval_policy: true });

      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests/create_delegated');
      expect(JSON.parse(opts.body)).toEqual({
        ...validParams,
        use_approval_policy: true,
      });
    });

    it('keeps an incomplete keyed creation 409 as a LinkApiError', async () => {
      mockFetchResponse(409, {
        error: { message: 'The keyed creation is still in progress' },
      });

      const error = await repo
        .create({ ...validParams, idempotency_key: 'incomplete-key' })
        .catch((cause) => cause);

      expect(error).toBeInstanceOf(LinkApiError);
      expect(error.status).toBe(409);
      expect(error.message).toContain('still in progress');
    });

    it('sends to /spend_requests when approve is not set', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.create(validParams);

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests');
    });

    it('throws when no access token is available', async () => {
      getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

      await expect(repo.create(validParams)).rejects.toThrow(
        'Missing access token',
      );
    });
  });

  describe('updateSpendRequest', () => {
    it('sends buffer_amount in the update body', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        buffer_amount: 500,
        buffer_source: 'manually_set',
      });

      const result = await repo.update('si_123', { buffer_amount: 500 });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.link.com/spend_requests/si_123',
        expect.objectContaining({
          body: JSON.stringify({ buffer_amount: 500 }),
        }),
      );
      expect(result.buffer_amount).toBe(500);
      expect(result.buffer_source).toBe('manually_set');
    });

    it('sends POST to correct endpoint with JSON body', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        payment_details: 'pd_new',
      });

      await repo.update('si_123', { payment_details: 'pd_new' });

      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests/si_123');
      expect(opts.method).toBe('POST');
      expect(opts.headers['Content-Type']).toBe('application/json');
      expect(opts.headers.Authorization).toBe('Bearer test_token');
      expect(opts.body).toBe(JSON.stringify({ payment_details: 'pd_new' }));
    });

    it('sends delegated updates to update_delegated without the approve routing flag', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        amount: 6000,
        approval_url: 'https://app.link.com/approve/si_123',
      });

      await repo.update('si_123', { amount: 6000, approve: true });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.link.com/spend_requests/si_123/update_delegated',
        expect.objectContaining({ body: JSON.stringify({ amount: 6000 }) }),
      );
    });

    it('includes use_approval_policy in the delegated update body without the approve routing flag', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        amount: 6000,
        approval_url: 'https://app.link.com/approve/si_123',
      });

      await repo.update('si_123', {
        amount: 6000,
        approve: true,
        use_approval_policy: true,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.link.com/spend_requests/si_123/update_delegated',
        expect.objectContaining({
          body: JSON.stringify({ amount: 6000, use_approval_policy: true }),
        }),
      );
    });

    it('sends use_approval_policy updates to update_delegated without the approve routing flag', async () => {
      mockFetchResponse(200, { ...spendRequestResponse, amount: 6000 });

      await repo.update('si_123', { amount: 6000, use_approval_policy: true });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.link.com/spend_requests/si_123/update_delegated',
        expect.objectContaining({
          body: JSON.stringify({ amount: 6000, use_approval_policy: true }),
        }),
      );
    });

    it('uses the standard endpoint when approve is false', async () => {
      mockFetchResponse(200, { ...spendRequestResponse, amount: 6000 });

      await repo.update('si_123', { amount: 6000, approve: false });

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.link.com/spend_requests/si_123',
        expect.objectContaining({ body: JSON.stringify({ amount: 6000 }) }),
      );
    });

    it('returns updated SpendRequest on success', async () => {
      const updated = { ...spendRequestResponse, payment_details: 'pd_new' };
      mockFetchResponse(200, updated);

      const result = await repo.update('si_123', {
        payment_details: 'pd_new',
      });

      expect(result).toEqual(updated);
    });

    it('throws on HTTP error', async () => {
      mockFetchResponse(409, {
        error: { message: 'Cannot update request in awaiting_approval status' },
      });

      await expect(
        repo.update('si_123', { payment_details: 'pd_new' }),
      ).rejects.toThrow(
        'Failed to update spend request (409): Cannot update request in awaiting_approval status',
      );
    });

    it('throws when no access token is available', async () => {
      getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

      await expect(
        repo.update('si_123', { payment_details: 'pd_new' }),
      ).rejects.toThrow('Missing access token');
    });
  });

  describe('requestApproval', () => {
    it('sends POST to request_approval endpoint with no body', async () => {
      const approvalResponse = {
        id: 'si_123',
        approval_link: 'https://app.link.com/approve/si_123',
      };
      mockFetchResponse(200, approvalResponse);

      await repo.requestApproval('si_123');

      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe(
        'https://api.link.com/spend_requests/si_123/request_approval',
      );
      expect(opts.method).toBe('POST');
      expect(opts.headers.Authorization).toBe('Bearer test_token');
      expect(opts.body).toBeUndefined();
    });

    it('normalizes approval_link to approval_url', async () => {
      const approvalResponse = {
        id: 'si_123',
        approval_link: 'https://app.link.com/approve/si_123',
      };
      mockFetchResponse(200, approvalResponse);

      const result = await repo.requestApproval('si_123');

      expect(result.id).toBe('si_123');
      expect(result.approval_url).toBe('https://app.link.com/approve/si_123');
      expect(result).not.toHaveProperty('approval_link');
    });

    it('throws on HTTP error', async () => {
      mockFetchResponse(400, {
        error: { message: 'Request already awaiting approval' },
      });

      await expect(repo.requestApproval('si_123')).rejects.toThrow(
        'Failed to request approval (400): Request already awaiting approval',
      );
    });

    it('throws when no access token is available', async () => {
      getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

      await expect(repo.requestApproval('si_123')).rejects.toThrow(
        'Missing access token',
      );
    });
  });

  describe('cancelSpendRequest', () => {
    it('sends POST to cancel endpoint with Bearer auth and no body', async () => {
      const canceledResponse = { ...spendRequestResponse, status: 'canceled' };
      mockFetchResponse(200, canceledResponse);

      await repo.cancel('si_123');

      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests/si_123/cancel');
      expect(opts.method).toBe('POST');
      expect(opts.headers.Authorization).toBe('Bearer test_token');
      expect(opts.body).toBeUndefined();
    });

    it('returns SpendRequest with canceled status on success', async () => {
      const canceledResponse = { ...spendRequestResponse, status: 'canceled' };
      mockFetchResponse(200, canceledResponse);

      const result = await repo.cancel('si_123');

      expect(result.status).toBe('canceled');
      expect(result.id).toBe('si_123');
    });

    it('throws on 404 not found', async () => {
      mockFetchResponse(404, { error: { message: 'Spend request not found' } });

      await expect(repo.cancel('si_nonexistent')).rejects.toThrow(
        'Failed to cancel spend request (404): Spend request not found',
      );
    });

    it('throws on 409 terminal state', async () => {
      mockFetchResponse(409, {
        error: {
          message:
            'Spend request is in a terminal state and cannot be canceled',
        },
      });

      await expect(repo.cancel('si_123')).rejects.toThrow(
        'Failed to cancel spend request (409): Spend request is in a terminal state and cannot be canceled',
      );
    });

    it('throws on 422 expired', async () => {
      mockFetchResponse(422, {
        error: { message: 'Spend request expired' },
      });

      await expect(repo.cancel('si_123')).rejects.toThrow(
        'Failed to cancel spend request (422): Spend request expired',
      );
    });

    it('throws when no access token is available', async () => {
      getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

      await expect(repo.cancel('si_123')).rejects.toThrow(
        'Missing access token',
      );
    });
  });

  describe('getSpendRequest', () => {
    it.each(['requires_action', 'failed'] as const)(
      'preserves all next-action fields on %s without normalization',
      async (status) => {
        for (const next_action of [
          {
            type: 'partner_create_card_enrollment',
            resolution: 'auto_resume',
            display_message: 'Confirm enrollment',
            action_url:
              'https://example.com/verify?callback=%2Fdone&nonce=a%2Bb#step',
            expires_at: '2026-11-05T12:00:00Z',
            additional_field: 'future',
          },
          {
            type: null,
            resolution: 'create_new_spend_request',
            display_message: 'Verify',
            action_url: null,
            expires_at: null,
          },
          {
            type: 'future_action',
            resolution: 'auto_resume',
            display_message: 'Verify',
            action_url: null,
          },
          null,
          undefined,
        ]) {
          const details = {
            [status]: { code: 'verification', failure_code: null, next_action },
          };
          mockFetchResponse(200, {
            ...spendRequestResponse,
            status,
            status_details: details,
          });
          const result = await repo.retrieve('si_123');
          expect(result?.status_details).toEqual(
            JSON.parse(JSON.stringify(details)),
          );
        }
      },
    );

    it.each([undefined, null, {}, { requires_action: null }, { failed: null }])(
      'preserves absent/null status details: %j',
      async (status_details) => {
        mockFetchResponse(200, { ...spendRequestResponse, status_details });
        expect((await repo.retrieve('si_123'))?.status_details).toEqual(
          status_details,
        );
      },
    );

    it('sends GET to retrieve endpoint', async () => {
      mockFetchResponse(200, spendRequestResponse);

      await repo.retrieve('si_123');

      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests/si_123');
      expect(opts.method).toBe('GET');
      expect(opts.headers.Authorization).toBe('Bearer test_token');
    });

    it('returns SpendRequest on success', async () => {
      mockFetchResponse(200, spendRequestResponse);

      const result = await repo.retrieve('si_123');

      expect(result).toEqual(spendRequestResponse);
    });

    it('defaults an omitted recurring interval_count to 1', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        recurring: { interval: 'day' },
      });

      const result = await repo.retrieve('si_123');

      expect(result?.recurring).toEqual({ interval: 'day', interval_count: 1 });
    });

    it('returns SpendRequest with card after approval', async () => {
      const approvedResponse = {
        ...spendRequestResponse,
        status: 'approved',
        card: {
          id: 'card_001',
          brand: 'Visa',
          exp_month: 12,
          exp_year: 2027,
          number: '4000009990001984',
        },
      };
      mockFetchResponse(200, approvedResponse);

      const result = await repo.retrieve('si_123');

      expect(result?.status).toBe('approved');
      expect(result?.card).toEqual({
        id: 'card_001',
        brand: 'Visa',
        exp_month: 12,
        exp_year: 2027,
        number: '4000009990001984',
      });
    });

    it('returns metadata when present in the response', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        metadata: { order_id: 'ord_123', team: 'growth' },
      });

      const result = await repo.retrieve('si_123');

      expect(result?.metadata).toEqual({
        order_id: 'ord_123',
        team: 'growth',
      });
    });

    it('accepts a sparse response', async () => {
      mockFetchResponse(200, sparseSpendRequestResponse);

      await expect(repo.retrieve('si_sparse')).resolves.toEqual(
        sparseSpendRequestResponse,
      );
    });

    it('normalizes legacy string shared_payment_token to object form', async () => {
      mockFetchResponse(200, {
        ...spendRequestResponse,
        status: 'approved',
        credential_type: 'shared_payment_token',
        shared_payment_token: 'spt_legacy123',
      });

      const result = await repo.retrieve('si_123');

      expect(result?.shared_payment_token).toEqual({ id: 'spt_legacy123' });
    });

    it('passes through object shared_payment_token unchanged', async () => {
      const sptObj = {
        id: 'spt_new123',
        billing_address: { name: 'Jane', line1: '1 Main St', country: 'US' },
        valid_until: '2026-12-31T00:00:00Z',
      };
      mockFetchResponse(200, {
        ...spendRequestResponse,
        status: 'approved',
        credential_type: 'shared_payment_token',
        shared_payment_token: sptObj,
      });

      const result = await repo.retrieve('si_123');

      expect(result?.shared_payment_token).toEqual(sptObj);
    });

    it('returns null on 404', async () => {
      mockFetchResponse(404, {});

      const result = await repo.retrieve('si_nonexistent');

      expect(result).toBeNull();
    });

    it('throws on other HTTP errors', async () => {
      mockFetchResponse(500, { error: { message: 'Internal server error' } });

      await expect(repo.retrieve('si_123')).rejects.toThrow(
        'Failed to retrieve spend request (500): Internal server error',
      );
    });

    it('throws when no access token is available', async () => {
      getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

      await expect(repo.retrieve('si_123')).rejects.toThrow(
        'Missing access token',
      );
    });
  });

  describe('listSpendRequests', () => {
    it('converts expiry to ISO while preserving null and omitted values', async () => {
      mockFetchResponse(200, {
        data: [
          { ...spendRequestResponse, expires_at: 1_800_000_000 },
          { ...spendRequestResponse, expires_at: null },
          spendRequestResponse,
        ],
      });
      const result = await repo.list();
      expect(result.map((request) => request.expires_at)).toEqual([
        '2027-01-15T08:00:00Z',
        null,
        undefined,
      ]);
    });

    it('sends GET to correct endpoint with Bearer auth header', async () => {
      mockFetchResponse(200, { data: [spendRequestResponse] });

      await repo.list();

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, opts] = mockFetch.mock.calls[0]!;
      expect(url).toBe('https://api.link.com/spend_requests');
      expect(opts.method).toBe('GET');
      expect(opts.headers.Authorization).toBe('Bearer test_token');
      expect(opts.body).toBeUndefined();
    });

    it('returns array of SpendRequests unwrapped from data envelope', async () => {
      const requests = [
        { ...spendRequestResponse, id: 'si_001', status: 'approved' },
        { ...spendRequestResponse, id: 'si_002', status: 'pending_approval' },
        { ...spendRequestResponse, id: 'si_003', status: 'created' },
      ];
      mockFetchResponse(200, { data: requests });

      const result = await repo.list();

      expect(result).toHaveLength(3);
      expect(result[0]!.id).toBe('si_001');
      expect(result[1]!.id).toBe('si_002');
      expect(result[2]!.id).toBe('si_003');
    });

    it('accepts sparse spend requests in the response', async () => {
      mockFetchResponse(200, { data: [sparseSpendRequestResponse] });

      await expect(repo.list()).resolves.toEqual([sparseSpendRequestResponse]);
    });

    it('returns empty array when no active spend requests', async () => {
      mockFetchResponse(200, { data: [] });

      const result = await repo.list();

      expect(result).toEqual([]);
    });

    it('throws on HTTP error with message from body', async () => {
      mockFetchResponse(403, { error: { message: 'Forbidden' } });

      await expect(repo.list()).rejects.toThrow(
        'Failed to list spend requests (403): Forbidden',
      );
    });

    it('throws when no access token is available', async () => {
      getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

      await expect(repo.list()).rejects.toThrow('Missing access token');
    });
  });
});

describe('getDuplicateSpendRequest', () => {
  const duplicate = {
    id: 'si_duplicate',
    status: 'created',
    amount: 5000,
    currency: 'usd',
    merchant_name: 'Test Store',
    context: 'buying a widget',
    payment_details: 'pd_test123',
    line_items: [],
    totals: [],
    created_at: '2026-03-10T00:00:00Z',
    updated_at: '2026-03-10T00:00:00Z',
  };

  it('extracts the duplicate spend request from a rate-limited error', () => {
    const err = new LinkApiError('Failed to create spend request (429): ...', {
      status: 429,
      details: {
        error: {
          code: 'spend_request_rate_limited',
          message: 'You cannot submit duplicate spend requests...',
          retry_after: 1699999999,
          duplicate_spend_request: { ...duplicate, expires_at: 1_800_000_000 },
        },
      },
    });

    expect(getDuplicateSpendRequest(err)).toEqual({
      ...duplicate,
      expires_at: '2027-01-15T08:00:00Z',
    });
  });

  it('extracts a sparse duplicate spend request', () => {
    const err = new LinkApiError('Failed to create spend request (429): ...', {
      status: 429,
      details: {
        error: {
          code: 'spend_request_rate_limited',
          duplicate_spend_request: sparseSpendRequestResponse,
        },
      },
    });

    expect(getDuplicateSpendRequest(err)).toEqual(sparseSpendRequestResponse);
  });

  it('normalizes a legacy string shared_payment_token on the duplicate', () => {
    const err = new LinkApiError('Failed to create spend request (429): ...', {
      status: 429,
      details: {
        error: {
          code: 'spend_request_rate_limited',
          duplicate_spend_request: {
            ...duplicate,
            credential_type: 'shared_payment_token',
            shared_payment_token: 'spt_legacy',
          },
        },
      },
    });

    expect(getDuplicateSpendRequest(err)?.shared_payment_token).toEqual({
      id: 'spt_legacy',
    });
  });

  it('returns null when the error carries no duplicate', () => {
    const err = new LinkApiError('Failed to create spend request (429): ...', {
      status: 429,
      details: {
        error: { code: 'spend_request_rate_limited', retry_after: 123 },
      },
    });

    expect(getDuplicateSpendRequest(err)).toBeNull();
  });

  it('returns null for a non-LinkApiError', () => {
    expect(getDuplicateSpendRequest(new Error('boom'))).toBeNull();
    expect(getDuplicateSpendRequest(undefined)).toBeNull();
  });
});
