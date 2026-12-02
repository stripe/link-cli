import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionsResource } from '@/resources/transactions';

const mockFetch = vi.fn();
const getAccessToken = vi.fn();

function mockFetchResponse(status: number, body: Record<string, unknown>) {
  mockFetch.mockResolvedValue({
    status,
    statusText: '',
    headers: new Headers(),
    text: async () => JSON.stringify(body),
  });
}

describe('TransactionsResource', () => {
  let repo: TransactionsResource;

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    vi.clearAllMocks();
    vi.stubEnv('LINK_API_BASE_URL', undefined);
    getAccessToken.mockResolvedValue('test_token');
    repo = new TransactionsResource({ getAccessToken });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('GETs the Link API transactions endpoint with bearer auth', async () => {
    mockFetchResponse(200, {
      data: [
        {
          id: 'lbctxn_123',
          source_id: null,
          amount: -979,
          currency: 'usd',
          created_date: '2026-06-08',
          description: 'Chase',
          origin: 'external_connection',
          category: 'credit_card_payment',
          status: 'succeeded',
        },
      ],
      has_more: true,
    });

    const result = await repo.list();

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, opts] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://api.link.com/transactions');
    expect(opts.method).toBe('GET');
    expect(opts.headers.Authorization).toBe('Bearer test_token');

    expect(result).toEqual({
      data: [
        {
          id: 'lbctxn_123',
          source_id: null,
          amount: -979,
          currency: 'usd',
          created_date: '2026-06-08',
          description: 'Chase',
          origin: 'external_connection',
          category: 'credit_card_payment',
          status: 'succeeded',
        },
      ],
      has_more: true,
    });
  });

  it('encodes optional list params in the query string', async () => {
    mockFetchResponse(200, { data: [] });

    await repo.list({
      limit: 50,
      starting_after: 'cursor_a',
      ending_before: 'cursor_b',
      start_date: '2026-06-08',
      end_date: '2026-06-09',
      category: 'shopping',
      origin: 'link',
      sources: ['csmrpd_a', 'csmrpd_b'],
    });

    const url = new URL(mockFetch.mock.calls[0]![0]);
    expect(url.searchParams.get('limit')).toBe('50');
    expect(url.searchParams.get('starting_after')).toBe('cursor_a');
    expect(url.searchParams.get('ending_before')).toBe('cursor_b');
    expect(url.searchParams.get('date_start')).toBe('2026-06-08');
    expect(url.searchParams.get('date_end')).toBe('2026-06-09');
    expect(url.searchParams.get('category')).toBe('shopping');
    expect(url.searchParams.get('origin')).toBe('link');
    expect(url.searchParams.getAll('sources[]')).toEqual([
      'csmrpd_a',
      'csmrpd_b',
    ]);
    expect(url.searchParams.has('start_date')).toBe(false);
    expect(url.searchParams.has('end_date')).toBe(false);
    expect(url.searchParams.has('transaction_category')).toBe(false);
  });

  it('uses an explicitly configured base URL', async () => {
    repo = new TransactionsResource({
      getAccessToken,
      apiBaseUrl: 'https://api.qa.link.com',
    });
    mockFetchResponse(200, { data: [] });

    await repo.list();

    expect(mockFetch.mock.calls[0]![0]).toBe(
      'https://api.qa.link.com/transactions',
    );
  });

  it('refreshes the token and retries once on 401', async () => {
    mockFetch
      .mockResolvedValueOnce({
        status: 401,
        statusText: '',
        headers: new Headers(),
        text: async () => JSON.stringify({ error: 'expired_token' }),
      })
      .mockResolvedValueOnce({
        status: 200,
        statusText: '',
        headers: new Headers(),
        text: async () => JSON.stringify({ data: [] }),
      });
    getAccessToken
      .mockResolvedValueOnce('test_token')
      .mockResolvedValueOnce('fresh_token');

    const result = await repo.list();

    expect(result).toEqual({ data: [] });
    expect(getAccessToken).toHaveBeenNthCalledWith(1);
    expect(getAccessToken).toHaveBeenNthCalledWith(2, { forceRefresh: true });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1]![1].headers.Authorization).toBe(
      'Bearer fresh_token',
    );
  });

  it('throws API errors with the response message', async () => {
    mockFetchResponse(500, { message: 'boom' });

    await expect(repo.list()).rejects.toThrow(
      'Failed to list transactions (500): boom',
    );
  });

  it('throws when no access token is available', async () => {
    getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

    await expect(repo.list()).rejects.toThrow('Missing access token');
  });

  it('throws when the response shape is invalid', async () => {
    mockFetchResponse(200, { data: [{ id: 'lbctxn_123' }] });

    await expect(repo.list()).rejects.toMatchObject({
      code: 'invalid_response',
      status: 200,
    });
  });
  it.each([
    {
      type: 'reinvest',
      quantity_decimal: '0.1000000001',
      unit_price: 1234,
      fees: 50,
      future: true,
    },
    { type: 'buy' },
    { type: 'sell' },
    { type: 'dividend' },
    { type: 'interest' },
    { type: 'fee' },
    { type: 'transfer' },
    { type: 'contribution' },
    { type: 'withdrawal' },
    { type: 'split' },
    { type: 'cash' },
    { type: 'cancel' },
    { type: 'other' },
    { type: null, quantity_decimal: null, unit_price: null, fees: null },
    {},
    null,
    undefined,
  ])(
    'preserves sparse investment details and exact decimal text: %j',
    async (investment_details) => {
      const transaction = {
        id: 'txn_123',
        source_id: 'csmrpd_123',
        amount: -1200,
        currency: 'usd',
        created_date: '2026-11-16',
        description: 'Purchase',
        origin: 'external_connection',
        category: null,
        status: 'posted',
        ...(investment_details === undefined ? {} : { investment_details }),
      };
      const response = { data: [transaction], has_more: false };
      mockFetchResponse(200, response);
      await expect(repo.list()).resolves.toEqual(response);
    },
  );

  it('rejects numeric decimal quantities instead of coercing them', async () => {
    mockFetchResponse(200, {
      data: [
        {
          id: 'txn_123',
          source_id: null,
          amount: 100,
          currency: 'usd',
          created_date: '2026-11-16',
          description: 'Buy',
          origin: 'link',
          category: null,
          status: 'posted',
          investment_details: { quantity_decimal: 0.1 },
        },
      ],
    });
    await expect(repo.list()).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });
});
