import {
  type AccessTokenProvider,
  type IApprovalPolicyResource,
  type IAttestationsResource,
  type IBalancesResource,
  type IHoldingsResource,
  type IIdentityCredentialsResource,
  type IInsightsResource,
  type IMppResource,
  type IPaymentMethodsResource,
  type IReportResource,
  type IShippingAddressResource,
  type ISourcesResource,
  type ISpendRequestResource,
  type ITaxLotsResource,
  type ITransactionsResource,
  type IUcpResource,
  type IUserInfoResource,
  type IWebBotAuthResource,
  default as Link,
  LinkConfigurationError,
  type LinkOptions,
} from '@stripe/link-sdk';
import { LinkAuthResource } from '../auth/auth-resource';
import { LinkAuthenticationError } from '../auth/errors';
import { createAccessTokenProvider } from '../auth/session';
import type { CliAuthStorage } from '../auth/storage';
import type { IAuthResource } from '../auth/types';
import {
  FixtureSpendRequestSimulationResource,
  type ISpendRequestSimulationResource,
} from '../commands/spend-request/simulation-resource';
import {
  type ITestHelpersSpendRequestResource,
  TestHelpersSpendRequestResource,
} from '../commands/test-helpers/spend-request';
import { sanitizeDeep } from './sanitize-text';

/**
 * Wraps an SDK resource with a Proxy that strips ANSI escape sequences and
 * control characters from all string values in async method return values.
 *
 * This is the single sanitization boundary for all server data entering the CLI.
 * It protects against terminal escape injection regardless of output format
 * (interactive Ink rendering, toon, yaml, md, JSON) because sanitization happens
 * before data reaches either the React components or the incur formatter.
 *
 * Non-function properties and synchronous return values pass through unchanged.
 * Only Promise-returning methods (i.e. all SDK API calls) have their resolved
 * values recursively sanitized via sanitizeDeep.
 */
export function sanitizeResource<T extends object>(resource: T): T {
  return new Proxy(resource, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);

      // Non-function properties (e.g. config fields) pass through as-is.
      if (typeof value !== 'function') {
        return value;
      }

      // Wrap each method call. If the method returns a Promise (all SDK API
      // methods do), pipe its resolved value through sanitizeDeep to strip
      // escape sequences from every string field in the response object.
      return (...args: unknown[]) => {
        const result = value.apply(target, args);
        if (result && typeof result.then === 'function') {
          return result.then(sanitizeDeep);
        }
        return result;
      };
    },
  });
}

interface ResourceFactoryOptions {
  verbose?: boolean;
  defaultHeaders?: Record<string, string>;
  authStorage?: CliAuthStorage;
  envAccessToken?: string;
  envRefreshToken?: string;
  noRefresh?: boolean;
  authResource?: IAuthResource;
  apiBaseUrl?: string;
  spendRequestBaseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

function createProxyFetch(
  baseFetch: typeof globalThis.fetch,
  proxyUrl: string,
): typeof globalThis.fetch {
  let dispatcherPromise: Promise<unknown> | null = null;
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const moduleName = 'undici';
    dispatcherPromise ??= (
      import(moduleName) as Promise<{
        ProxyAgent: new (url: string) => unknown;
      }>
    )
      .then(({ ProxyAgent }) => new ProxyAgent(proxyUrl))
      .catch((error) => {
        throw new LinkConfigurationError(
          'LINK_HTTP_PROXY requires the "undici" package. Install it with: npm install undici',
          { cause: error },
        );
      });
    return dispatcherPromise.then((dispatcher) =>
      baseFetch(input, { ...init, dispatcher } as RequestInit),
    );
  }) as typeof globalThis.fetch;
}

export class ResourceFactory {
  private readonly verbose: boolean;
  private readonly defaultHeaders?: Record<string, string>;
  private readonly authStorage?: CliAuthStorage;
  private readonly envAccessToken?: string;
  private readonly envRefreshToken?: string;
  private readonly noRefresh: boolean;
  private readonly apiBaseUrl?: string;
  private readonly spendRequestBaseUrl?: string;
  private readonly fetch?: typeof globalThis.fetch;
  private _authResource?: IAuthResource;
  private accessTokenProvider?: ReturnType<typeof createAccessTokenProvider>;
  private sdkClient?: Link;
  private attestationsResource?: IAttestationsResource;
  private identityCredentialsResource?: IIdentityCredentialsResource;
  private spendRequestResource?: ISpendRequestResource;
  private spendRequestSimulationResource?: ISpendRequestSimulationResource;
  private testHelpersSpendRequestResource?: ITestHelpersSpendRequestResource;
  private paymentMethodsResource?: IPaymentMethodsResource;
  private shippingAddressResource?: IShippingAddressResource;
  private userInfoResource?: IUserInfoResource;
  private approvalPolicyResource?: IApprovalPolicyResource;
  private transactionsResource?: ITransactionsResource;
  private insightsResource?: IInsightsResource;
  private sourcesResource?: ISourcesResource;
  private balancesResource?: IBalancesResource;
  private holdingsResource?: IHoldingsResource;
  private taxLotsResource?: ITaxLotsResource;
  private webBotAuthResource?: IWebBotAuthResource;
  private reportResource?: IReportResource;
  private ucpResource?: IUcpResource;
  private mppResource?: IMppResource;

  constructor(options: ResourceFactoryOptions = {}) {
    this.verbose = options.verbose ?? false;
    this.defaultHeaders = options.defaultHeaders;
    this.authStorage = options.authStorage;
    this.envAccessToken = options.envAccessToken;
    this.envRefreshToken = options.envRefreshToken;
    this.noRefresh = options.noRefresh ?? false;
    this.apiBaseUrl = options.apiBaseUrl ?? process.env.LINK_API_BASE_URL;
    this.spendRequestBaseUrl = options.spendRequestBaseUrl ?? this.apiBaseUrl;
    const proxyUrl = process.env.LINK_HTTP_PROXY;
    this.fetch =
      options.fetch ??
      (proxyUrl ? createProxyFetch(globalThis.fetch, proxyUrl) : undefined);
    this._authResource = options.authResource;
  }

  private createSdkOptions(getAccessToken: AccessTokenProvider): LinkOptions {
    return {
      verbose: this.verbose,
      defaultHeaders: this.defaultHeaders,
      getAccessToken,
      apiBaseUrl: this.apiBaseUrl,
      spendRequestBaseUrl: this.spendRequestBaseUrl,
      fetch: this.fetch,
      logger: this.verbose
        ? {
            debug(message: string) {
              process.stderr.write(
                message.endsWith('\n') ? message : `${message}\n`,
              );
            },
          }
        : undefined,
    };
  }

  createAuthResource(): IAuthResource {
    if (this._authResource) {
      return this._authResource;
    }

    this._authResource = sanitizeResource(
      new LinkAuthResource({
        verbose: this.verbose,
        defaultHeaders: this.defaultHeaders,
      }),
    );

    return this._authResource;
  }

  getAuthStorage(): CliAuthStorage | undefined {
    return this.authStorage;
  }

  getAccessTokenProvider(): ReturnType<typeof createAccessTokenProvider> {
    return this.createSdkAccessTokenProvider();
  }

  private createSdkAccessTokenProvider() {
    if (this.accessTokenProvider) {
      return this.accessTokenProvider;
    }

    if (this.envAccessToken) {
      // Env tokens are never written to storage, so keep refreshed (and
      // rotated) tokens in memory for the rest of this process.
      let accessToken = this.envAccessToken;
      let refreshToken = this.envRefreshToken;
      let refreshing: Promise<string> | undefined;
      const noRefresh = this.noRefresh;

      this.accessTokenProvider = async ({ forceRefresh } = {}) => {
        if (!forceRefresh) return accessToken;
        if (noRefresh || !refreshToken) {
          throw new LinkAuthenticationError(
            'Access token expired. Update LINK_ACCESS_TOKEN and retry.',
          );
        }
        // Share one refresh between concurrent 401s: a rotated refresh token
        // can only be used once.
        refreshing ??= this.createAuthResource()
          .refreshToken(refreshToken)
          .then((refreshed) => {
            accessToken = refreshed.access_token;
            refreshToken = refreshed.refresh_token || refreshToken;
            return accessToken;
          })
          .finally(() => {
            refreshing = undefined;
          });
        return refreshing;
      };
      return this.accessTokenProvider;
    }

    this.accessTokenProvider = createAccessTokenProvider(
      this.createAuthResource(),
      this.authStorage,
      { noRefresh: this.noRefresh },
    );
    return this.accessTokenProvider;
  }

  private createSdkClient(): Link {
    if (!this.sdkClient) {
      this.sdkClient = new Link(
        this.createSdkOptions(this.createSdkAccessTokenProvider()),
      );
    }
    return this.sdkClient;
  }

  createAttestationsResource(): IAttestationsResource {
    if (this.attestationsResource) {
      return this.attestationsResource;
    }

    const resource = sanitizeResource(this.createSdkClient().attestations);
    this.attestationsResource = resource;
    return resource;
  }

  createIdentityCredentialsResource(): IIdentityCredentialsResource {
    if (this.identityCredentialsResource) {
      return this.identityCredentialsResource;
    }

    const resource = sanitizeResource(
      this.createSdkClient().identityCredentials,
    );
    this.identityCredentialsResource = resource;
    return resource;
  }

  createSpendRequestResource(): ISpendRequestResource {
    if (this.spendRequestResource) {
      return this.spendRequestResource;
    }

    const resource = sanitizeResource(this.createSdkClient().spendRequests);
    this.spendRequestResource = resource;
    return resource;
  }

  createSpendRequestSimulationResource(): ISpendRequestSimulationResource {
    this.spendRequestSimulationResource ??= sanitizeResource(
      new FixtureSpendRequestSimulationResource(),
    );
    return this.spendRequestSimulationResource;
  }

  createTestHelpersSpendRequestResource(): ITestHelpersSpendRequestResource {
    if (this.testHelpersSpendRequestResource) {
      return this.testHelpersSpendRequestResource;
    }

    const resource = sanitizeResource(
      new TestHelpersSpendRequestResource(
        this.createSdkOptions(this.createSdkAccessTokenProvider()),
      ),
    );
    this.testHelpersSpendRequestResource = resource;
    return resource;
  }

  createPaymentMethodsResource(): IPaymentMethodsResource {
    if (this.paymentMethodsResource) {
      return this.paymentMethodsResource;
    }

    const resource = sanitizeResource(this.createSdkClient().paymentMethods);
    this.paymentMethodsResource = resource;
    return resource;
  }

  createShippingAddressResource(): IShippingAddressResource {
    if (this.shippingAddressResource) {
      return this.shippingAddressResource;
    }

    const resource = sanitizeResource(this.createSdkClient().shippingAddresses);
    this.shippingAddressResource = resource;
    return resource;
  }

  createUserInfoResource(): IUserInfoResource {
    if (this.userInfoResource) {
      return this.userInfoResource;
    }

    const resource = sanitizeResource(this.createSdkClient().userInfo);
    this.userInfoResource = resource;
    return resource;
  }

  createApprovalPolicyResource(): IApprovalPolicyResource {
    if (this.approvalPolicyResource) {
      return this.approvalPolicyResource;
    }

    const resource = sanitizeResource(this.createSdkClient().approvalPolicy);
    this.approvalPolicyResource = resource;
    return resource;
  }

  createTransactionsResource(): ITransactionsResource {
    if (this.transactionsResource) {
      return this.transactionsResource;
    }

    const resource = sanitizeResource(this.createSdkClient().transactions);
    this.transactionsResource = resource;
    return resource;
  }

  createInsightsResource(): IInsightsResource {
    if (this.insightsResource) {
      return this.insightsResource;
    }

    const resource = sanitizeResource(this.createSdkClient().insights);
    this.insightsResource = resource;
    return resource;
  }

  createSourcesResource(): ISourcesResource {
    if (this.sourcesResource) {
      return this.sourcesResource;
    }

    const resource = sanitizeResource(this.createSdkClient().sources);
    this.sourcesResource = resource;
    return resource;
  }

  createBalancesResource(): IBalancesResource {
    if (this.balancesResource) {
      return this.balancesResource;
    }

    const resource = sanitizeResource(this.createSdkClient().balances);
    this.balancesResource = resource;
    return resource;
  }

  createHoldingsResource(): IHoldingsResource {
    if (this.holdingsResource) return this.holdingsResource;
    const resource = sanitizeResource(this.createSdkClient().holdings);
    this.holdingsResource = resource;
    return resource;
  }

  createTaxLotsResource(): ITaxLotsResource {
    if (this.taxLotsResource) return this.taxLotsResource;
    const resource = sanitizeResource(this.createSdkClient().taxLots);
    this.taxLotsResource = resource;
    return resource;
  }

  createWebBotAuthResource(): IWebBotAuthResource {
    if (this.webBotAuthResource) {
      return this.webBotAuthResource;
    }

    const resource = sanitizeResource(this.createSdkClient().webBotAuth);
    this.webBotAuthResource = resource;
    return resource;
  }

  createReportResource(): IReportResource {
    if (this.reportResource) {
      return this.reportResource;
    }

    const resource = sanitizeResource(this.createSdkClient().reports);
    this.reportResource = resource;
    return resource;
  }

  createUcpResource(): IUcpResource {
    if (this.ucpResource) {
      return this.ucpResource;
    }

    const resource = sanitizeResource(this.createSdkClient().ucp);
    this.ucpResource = resource;
    return resource;
  }

  createMppResource(): IMppResource {
    if (this.mppResource) return this.mppResource;
    const resource = this.createSdkClient().mpp;
    this.mppResource = resource;
    return resource;
  }
}
