import { describe, expect, it, vi } from 'vitest';
import { LinkAuthResource } from '../../auth/auth-resource';
import { LinkAuthenticationError } from '../../auth/errors';
import type { IAuthResource } from '../../auth/types';
import { ResourceFactory } from '../resource-factory';

function createMockAuthResource(
  refreshResult = {
    access_token: 'at_refreshed',
    refresh_token: 'rt_refreshed',
    expires_in: 3600,
    token_type: 'Bearer',
  },
): IAuthResource {
  return {
    initiateDeviceAuth: vi.fn(),
    pollDeviceAuth: vi.fn(),
    refreshToken: vi.fn(async () => refreshResult),
    revokeToken: vi.fn(async () => {}),
  };
}

describe('ResourceFactory', () => {
  it('caches resource instances', () => {
    const factory = new ResourceFactory();

    expect(factory.createAuthResource()).toBe(factory.createAuthResource());
    expect(factory.createAttestationsResource()).toBe(
      factory.createAttestationsResource(),
    );
    expect(factory.createIdentityCredentialsResource()).toBe(
      factory.createIdentityCredentialsResource(),
    );
    expect(factory.createSpendRequestResource()).toBe(
      factory.createSpendRequestResource(),
    );
    expect(factory.createTestHelpersSpendRequestResource()).toBe(
      factory.createTestHelpersSpendRequestResource(),
    );
    expect(factory.createPaymentMethodsResource()).toBe(
      factory.createPaymentMethodsResource(),
    );
    expect(factory.createBalancesResource()).toBe(
      factory.createBalancesResource(),
    );
    expect(factory.createWebBotAuthResource()).toBe(
      factory.createWebBotAuthResource(),
    );
    expect(factory.createAuthResource()).toBeInstanceOf(LinkAuthResource);
    expect(factory.createAttestationsResource().request).toBeTypeOf('function');
    expect(factory.createIdentityCredentialsResource().issue).toBeTypeOf(
      'function',
    );
    expect(factory.createSpendRequestResource().create).toBeTypeOf('function');
    expect(factory.createTestHelpersSpendRequestResource().approve).toBeTypeOf(
      'function',
    );
    expect(factory.createPaymentMethodsResource().list).toBeTypeOf('function');
    expect(factory.createHoldingsResource()).toBe(
      factory.createHoldingsResource(),
    );
    expect(factory.createHoldingsResource().list).toBeTypeOf('function');
    expect(factory.createTaxLotsResource()).toBe(
      factory.createTaxLotsResource(),
    );
    expect(factory.createTaxLotsResource().list).toBeTypeOf('function');
    expect(factory.createBalancesResource().list).toBeTypeOf('function');
    expect(factory.createWebBotAuthResource().signUrl).toBeTypeOf('function');
  });

  describe('env-based token provider', () => {
    it('returns LINK_ACCESS_TOKEN directly', async () => {
      const factory = new ResourceFactory({ envAccessToken: 'at_env' });
      const provider = factory.getAccessTokenProvider();

      expect(await provider()).toBe('at_env');
    });

    it('throws on forceRefresh when LINK_REFRESH_TOKEN is not set', async () => {
      const factory = new ResourceFactory({ envAccessToken: 'at_env' });
      const provider = factory.getAccessTokenProvider();

      await expect(provider({ forceRefresh: true })).rejects.toThrow(
        LinkAuthenticationError,
      );
    });

    it('throws on forceRefresh when LINK_NO_REFRESH is set', async () => {
      const mockAuth = createMockAuthResource();
      const factory = new ResourceFactory({
        envAccessToken: 'at_env',
        envRefreshToken: 'rt_env',
        noRefresh: true,
        authResource: mockAuth,
      });
      const provider = factory.getAccessTokenProvider();

      await expect(provider({ forceRefresh: true })).rejects.toThrow(
        LinkAuthenticationError,
      );
      expect(mockAuth.refreshToken).not.toHaveBeenCalled();
    });

    it('refreshes using LINK_REFRESH_TOKEN on forceRefresh', async () => {
      const mockAuth = createMockAuthResource();
      const factory = new ResourceFactory({
        envAccessToken: 'at_env',
        envRefreshToken: 'rt_env',
        authResource: mockAuth,
      });
      const provider = factory.getAccessTokenProvider();

      const token = await provider({ forceRefresh: true });

      expect(token).toBe('at_refreshed');
      expect(mockAuth.refreshToken).toHaveBeenCalledWith('rt_env');
    });

    it('keeps the refreshed token and refreshes again with the rotated refresh token', async () => {
      const mockAuth = createMockAuthResource();
      const factory = new ResourceFactory({
        envAccessToken: 'at_env',
        envRefreshToken: 'rt_env',
        authResource: mockAuth,
      });
      const provider = factory.getAccessTokenProvider();

      await provider({ forceRefresh: true });
      expect(await provider()).toBe('at_refreshed');

      await provider({ forceRefresh: true });
      expect(mockAuth.refreshToken).toHaveBeenNthCalledWith(2, 'rt_refreshed');
    });

    it('shares one refresh between concurrent forced refreshes', async () => {
      const mockAuth = createMockAuthResource();
      const factory = new ResourceFactory({
        envAccessToken: 'at_env',
        envRefreshToken: 'rt_env',
        authResource: mockAuth,
      });
      const provider = factory.getAccessTokenProvider();

      const tokens = await Promise.all([
        provider({ forceRefresh: true }),
        provider({ forceRefresh: true }),
      ]);

      expect(tokens).toEqual(['at_refreshed', 'at_refreshed']);
      expect(mockAuth.refreshToken).toHaveBeenCalledTimes(1);
    });
  });
  it('fetches and sanitizes holdings through the shared SDK client', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'fchold_1',
                source_id: 'csmrpd_1',
                description: '\x1b[2JHidden\rText',
                security_name: null,
                total_market_value: { usd: 100 },
                quantity: 1,
                as_of_date: null,
                position_type: 'long',
                type: 'crypto',
              },
            ],
            has_more: false,
          }),
          { status: 200 },
        ),
    );
    const factory = new ResourceFactory({
      envAccessToken: 'test-token',
      apiBaseUrl: 'https://api.example.com',
      fetch,
    });
    const result = await factory
      .createHoldingsResource()
      .list({ source: 'csmrpd_1' });
    expect(result.data[0]?.description).toBe('HiddenText');
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[0]).toBe(
      'https://api.example.com/holdings?source=csmrpd_1',
    );
  });
  it('uses the shared SDK auth and sanitization boundary for tax lots', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'fclot_1',
                purchased_date: '\x1b[2J2026-01-15\r',
                cost_basis: null,
                quantity: 0.25,
              },
            ],
            has_more: false,
          }),
          { status: 200 },
        ),
    );
    const factory = new ResourceFactory({
      envAccessToken: 'test-token',
      apiBaseUrl: 'https://api.example.com',
      fetch,
    });
    const page = await factory
      .createTaxLotsResource()
      .list({ holding: 'fchold_1' });
    expect(page.data[0]?.purchased_date).toBe('2026-01-15');
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[0]).toBe(
      'https://api.example.com/tax_lots?holding=fchold_1',
    );
  });
});
