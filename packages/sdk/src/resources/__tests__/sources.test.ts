import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SourcesResource } from '@/resources/sources';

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

describe('SourcesResource', () => {
  let repo: SourcesResource;

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    vi.clearAllMocks();
    vi.stubEnv('LINK_API_BASE_URL', undefined);
    getAccessToken.mockResolvedValue('test_token');
    repo = new SourcesResource({ getAccessToken });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('GETs the Link API sources endpoint with bearer auth', async () => {
    mockFetchResponse(200, {
      data: [
        {
          id: 'csmrpd_123',
          name: 'Checking 1234',
          type: 'bank_account',
          capabilities: {
            transactions: { status: 'eligible' },
          },
        },
      ],
      has_more: true,
    });

    const result = await repo.list();

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, opts] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://api.link.com/sources');
    expect(opts.method).toBe('GET');
    expect(opts.headers.Authorization).toBe('Bearer test_token');

    expect(result).toEqual({
      data: [
        {
          id: 'csmrpd_123',
          name: 'Checking 1234',
          type: 'bank_account',
          capabilities: {
            transactions: { status: 'eligible' },
          },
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
    });

    const url = new URL(mockFetch.mock.calls[0]![0]);
    expect(url.searchParams.get('limit')).toBe('50');
    expect(url.searchParams.get('starting_after')).toBe('cursor_a');
    expect(url.searchParams.get('ending_before')).toBe('cursor_b');
  });

  it('uses an explicitly configured base URL', async () => {
    repo = new SourcesResource({
      getAccessToken,
      apiBaseUrl: 'https://api.qa.link.com',
    });
    mockFetchResponse(200, { data: [] });

    await repo.list();

    expect(mockFetch.mock.calls[0]![0]).toBe('https://api.qa.link.com/sources');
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
      'Failed to list sources (500): boom',
    );
  });

  it('formats nested API error messages', async () => {
    mockFetchResponse(401, {
      error: {
        message: 'Access token is missing required scopes: source_details:read',
      },
    });
    getAccessToken
      .mockResolvedValueOnce('test_token')
      .mockResolvedValueOnce('fresh_token');

    await expect(repo.list()).rejects.toThrow(
      'Failed to list sources (401): Access token is missing required scopes: source_details:read',
    );
  });

  it('throws when no access token is available', async () => {
    getAccessToken.mockRejectedValueOnce(new Error('Missing access token'));

    await expect(repo.list()).rejects.toThrow('Missing access token');
  });

  it('throws when the response shape is invalid', async () => {
    mockFetchResponse(200, { data: 'not an array' });

    await expect(repo.list()).rejects.toMatchObject({
      code: 'invalid_response',
      status: 200,
    });
  });
  it('sends a category without restricting the evolving taxonomy', async () => {
    mockFetchResponse(200, { data: [] });
    await repo.list({ category: 'future category&value' });
    expect(
      new URL(mockFetch.mock.calls[0]![0]).searchParams.get('category'),
    ).toBe('future category&value');
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it.each([
    { category: 'investment', subcategory: 'brokerage' },
    { category: null, subcategory: null },
    {},
  ])('preserves category omission and null: %j', async (fields) => {
    const response = { data: [{ id: 'csmrpd_123', ...fields }] };
    mockFetchResponse(200, response);
    await expect(repo.list()).resolves.toEqual(response);
  });

  it.each([
    { category: 'cash', subcategory: 'checking' },
    { category: 'cash', subcategory: 'savings' },
    { category: 'credit', subcategory: 'mortgage' },
    { category: 'credit', subcategory: 'line_of_credit' },
    { category: 'credit', subcategory: 'credit_card' },
    { category: 'investment', subcategory: 'brokerage' },
    { category: 'investment', subcategory: 'trust' },
    { category: 'investment', subcategory: 'retirement' },
    { category: 'investment', subcategory: 'pension' },
    { category: 'investment', subcategory: 'cd' },
    { category: 'investment', subcategory: 'crypto' },
    { category: 'investment', subcategory: 'hsa' },
    { category: 'investment', subcategory: 'employee_stock' },
    { category: 'investment', subcategory: '401a' },
    { category: 'investment', subcategory: '401k' },
    { category: 'investment', subcategory: '403b' },
    { category: 'investment', subcategory: '529' },
    { category: 'investment', subcategory: 'ira' },
    { category: 'investment', subcategory: 'roth' },
    { category: 'investment', subcategory: 'sarsep' },
    { category: 'investment', subcategory: 'ugma' },
    { category: 'investment', subcategory: 'utma' },
    { category: 'other', subcategory: 'other' },
    { category: 'future_category', subcategory: 'future_subcategory' },
  ])(
    'preserves known and future account classifications: %j',
    async (fields) => {
      const response = { data: [{ id: 'csmrpd_123', ...fields }] };
      mockFetchResponse(200, response);
      await expect(repo.list()).resolves.toEqual(response);
    },
  );

  it('rejects a nonstring category', async () => {
    mockFetchResponse(200, { data: [{ category: 1 }] });
    await expect(repo.list()).rejects.toMatchObject({
      code: 'invalid_response',
    });
  });
});
