import { Challenge, Credential, Method } from 'mppx';
import { Mppx, stripe } from 'mppx/client';
import * as Link from 'mppx/extensions/identity/link';
import { Methods as StripeMethods } from 'mppx/stripe';
import { type LinkOptions, requireFetchImplementation } from '@/config';
import type {
  DecodedStripeChallenge,
  IMppResource,
  ISpendRequestResource,
  MppDecodeResult,
  MppPaymentResult,
  MppPayOptions,
  MppRequest,
} from '@/resources/interfaces';

type StripeChallenge = Challenge.Challenge<
  Record<string, unknown>,
  'charge' | 'session',
  'stripe'
>;

interface NormalizedMppRequest {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
}

type PaymentClient = ReturnType<MppResource['createPaymentClient']>;
type PreparedPayment = NonNullable<
  Awaited<ReturnType<PaymentClient['prepareRequest']>>['payment']
>;

interface MppProbeResult {
  url: string;
  method: string;
  headers: Headers;
  body?: string;
  response: Response;
  payment?: PreparedPayment;
}

function isRedirectResponse(response: Response): boolean {
  return response.status >= 300 && response.status < 400;
}

function normalizeRequest(options: MppRequest): NormalizedMppRequest {
  // mppx's `requireHttps` refuses plain HTTP (except loopback) before sending.
  return {
    url: new URL(options.url).href,
    method: (
      options.method ?? (options.body !== undefined ? 'POST' : 'GET')
    ).toUpperCase(),
    headers: new Headers(options.headers),
    body: options.body,
  };
}

function getString(value: unknown, path: string): string {
  if (value == null) {
    throw new Error(`Invalid stripe challenge request: ${path}: missing`);
  }
  if (typeof value !== 'string') {
    throw new Error(
      `Invalid stripe challenge request: ${path}: expected string, received ${typeof value}`,
    );
  }
  return value;
}

function isSupportedStripeChallenge(
  challenge: Challenge.Challenge,
): challenge is StripeChallenge {
  return (
    challenge.method === 'stripe' &&
    (challenge.intent === 'charge' || challenge.intent === 'session')
  );
}

function parseStripeChallenge(
  challenge: StripeChallenge,
): DecodedStripeChallenge {
  if (
    typeof challenge.request !== 'object' ||
    challenge.request == null ||
    Array.isArray(challenge.request)
  ) {
    throw new Error(
      'Invalid stripe challenge request: request: expected object',
    );
  }

  const request = challenge.request as Record<string, unknown>;
  const amount = getString(request.amount, 'amount');
  const currency = getString(request.currency, 'currency');
  const methodDetails = request.methodDetails;
  if (
    methodDetails != null &&
    (typeof methodDetails !== 'object' || Array.isArray(methodDetails))
  ) {
    throw new Error(
      'Invalid stripe challenge request: methodDetails: expected object',
    );
  }
  const details = methodDetails as Record<string, unknown> | undefined;
  // mppx signs only methodDetails.networkId, so decode accepts nothing else.
  const networkId = getString(details?.networkId, 'methodDetails.networkId');

  return {
    id: challenge.id,
    realm: challenge.realm,
    method: 'stripe',
    intent: challenge.intent,
    ...(challenge.description !== undefined && {
      description: challenge.description,
    }),
    ...(challenge.digest !== undefined && { digest: challenge.digest }),
    ...(challenge.expires !== undefined && { expires: challenge.expires }),
    network_id: networkId,
    request_json: { ...request, amount, currency },
  };
}

function getStripeChallenges(
  challengeHeader: string,
): [StripeChallenge, ...StripeChallenge[]] {
  const challenges = Challenge.deserializeList(challengeHeader).filter(
    isSupportedStripeChallenge,
  );
  if (challenges.length === 0) {
    throw new Error(
      'WWW-Authenticate header does not include a stripe charge or session challenge',
    );
  }
  return challenges as [StripeChallenge, ...StripeChallenge[]];
}

export function decodeMppChallenges(
  challengeHeader: string,
): DecodedStripeChallenge[] {
  return getStripeChallenges(challengeHeader).map(parseStripeChallenge);
}

function getChallengeHeader(response: Response): string {
  const challengeHeader = response.headers.get('www-authenticate');
  if (!challengeHeader) {
    throw new Error('URL returned 402 but no WWW-Authenticate header');
  }
  return challengeHeader;
}

/** The terms `stripe.charge` gives its `spt` callback, built the same way for a session challenge. */
function sessionTerms(challenge: Challenge.Challenge): Link.Client.spt.Terms {
  const decoded = parseStripeChallenge(challenge as StripeChallenge);
  return {
    amount: decoded.request_json.amount,
    currency: decoded.request_json.currency,
    networkId: decoded.network_id,
    expiresAt: challenge.expires
      ? Math.floor(Date.parse(challenge.expires) / 1000)
      : Math.floor(Date.now() / 1000) + 3600,
    challenge: {
      id: challenge.id,
      ...(challenge.expires !== undefined && { expires: challenge.expires }),
    },
  };
}

/** Machine Payment Protocol flows backed by Link shared payment tokens. */
export class MppResource implements IMppResource {
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly spendRequests: ISpendRequestResource;

  constructor(options: LinkOptions, spendRequests: ISpendRequestResource) {
    // Merchant requests skip defaultHeaders, which are meant for Link's API.
    this.fetchImpl = requireFetchImplementation({
      fetch: options.fetch ?? globalThis.fetch,
    });
    this.spendRequests = spendRequests;
  }

  async decode(request: MppRequest): Promise<MppDecodeResult> {
    const probe = await this.probe(request, 10);
    if (probe.response.status !== 402) {
      return {
        payment_required: false,
        response: await this.readResult(probe.response),
      };
    }
    try {
      const challengeHeader = getChallengeHeader(probe.response);
      return {
        payment_required: true,
        challenges: decodeMppChallenges(challengeHeader),
        www_authenticate: challengeHeader,
        request: {
          url: probe.url,
          method: probe.method,
          headers: Object.fromEntries(probe.headers),
          ...(probe.body !== undefined && { body: probe.body }),
        },
      };
    } finally {
      await probe.response.body?.cancel().catch(() => undefined);
    }
  }

  async pay(
    request: MppRequest,
    options: MppPayOptions,
  ): Promise<MppPaymentResult> {
    const approvedChallenge =
      options.approvedChallenge === undefined
        ? undefined
        : getStripeChallenges(options.approvedChallenge)[0];
    // Pin the destination decode resolved: the approved payment never moves.
    const probe = await this.probe(request, 0, options.spendRequestId);
    if (probe.response.status !== 402) {
      return this.readResult(probe.response);
    }

    let payment: PreparedPayment;
    try {
      // Check the challenge mppx selected and will sign, not the first one offered.
      if (
        !probe.payment ||
        !isSupportedStripeChallenge(probe.payment.challenge)
      ) {
        throw new Error('URL returned 402 but no supported MPP challenge');
      }
      payment = probe.payment;
      if (
        approvedChallenge &&
        !Challenge.isSamePayment(approvedChallenge, payment.challenge)
      ) {
        throw new Error(
          'MPP challenge changed after approval; refusing to use the approved payment credential',
        );
      }
    } catch (error) {
      await probe.response.body?.cancel().catch(() => undefined);
      throw error;
    }

    // Link.Client.spt checks the spend request against the challenge's terms and reads its token.
    // mppx replays the probed request with the credential and never follows redirects.
    const response = await payment.pay();
    if (isRedirectResponse(response)) {
      await response.body?.cancel();
      throw new Error(
        `Paid MPP request returned redirect ${response.status}; refusing to forward the payment credential`,
      );
    }
    return this.readResult(response);
  }

  private async probe(
    options: MppRequest,
    maxRedirects: number,
    spendRequestId?: string,
  ): Promise<MppProbeResult> {
    const initial = normalizeRequest(options);
    const prepared = await this.createPaymentClient(
      spendRequestId,
    ).prepareRequest(
      initial.url,
      {
        ...(initial.body !== undefined && { body: initial.body }),
        headers: initial.headers,
        method: initial.method,
      },
      { maxRedirects },
    );
    const response = prepared.payment
      ? new Response(null, {
          headers: prepared.response.headers,
          status: prepared.response.status,
          statusText: prepared.response.statusText,
        })
      : prepared.response;
    if (prepared.payment) {
      void prepared.response.body?.cancel().catch(() => undefined);
    }
    const method = prepared.request.method;
    return {
      url: prepared.request.url,
      method,
      headers: new Headers(prepared.request.headers),
      ...(method !== 'GET' && method !== 'HEAD' && initial.body !== undefined
        ? { body: initial.body }
        : {}),
      response,
      ...(prepared.payment && { payment: prepared.payment }),
    };
  }

  private createPaymentClient(spendRequestId: string | undefined) {
    const linkSpt =
      spendRequestId === undefined
        ? undefined
        : Link.Client.spt({
            // An existing spend request is only retrieved, never created, so the SDK's
            // stricter `create` parameters never meet mppx's.
            link: {
              spendRequests: this
                .spendRequests as unknown as Link.Client.spt.LinkClient['spendRequests'],
            },
            spendRequestId,
          });
    const spt = async (terms: {
      amount: string;
      currency: string;
      networkId?: string | undefined;
      expiresAt: number;
      challenge: Link.Client.spt.Terms['challenge'];
    }): Promise<string> => {
      if (!linkSpt)
        throw new Error('A shared payment token is required to pay');
      if (!terms.networkId)
        throw new Error(
          'The challenge names no Stripe Business Network profile',
        );
      return linkSpt({ ...terms, networkId: terms.networkId });
    };
    const stripeCharge = stripe.charge({ spt });
    const stripeSession = Method.toClient(
      { ...StripeMethods.charge, intent: 'session' as const },
      {
        async createCredential({ challenge }) {
          return Credential.serialize({
            challenge,
            payload: {
              action: 'open',
              grantedToken: await spt(sessionTerms(challenge)),
            },
          });
        },
      },
    );
    return Mppx.create({
      fetch: this.fetchImpl,
      methods: [stripeCharge, stripeSession],
      polyfill: false,
      requireHttps: true,
    });
  }

  private async readResult(response: Response): Promise<MppPaymentResult> {
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      body: await response.text(),
    };
  }
}
