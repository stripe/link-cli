import type {
  DecodedStripeChallenge,
  IMppResource,
  IPaymentMethodsResource,
  ISpendRequestResource,
  MppPaymentResult,
} from '@stripe/link-sdk';
import { Box, Text, useInput } from 'ink';
import Spinner from 'ink-spinner';
import { useEffect, useState } from 'react';
import { openUrl } from '../../utils/open-url';
import { pollUntilApproved } from '../../utils/poll-until-approved';
import { sanitizeDeep } from '../../utils/sanitize-text';
import { buildUserAgent } from '../../utils/user-agent';

export type PayResult = MppPaymentResult;

declare const __CLI_VERSION__: string;

export function buildHeaders(
  data: string | undefined,
  headers: string[] | undefined,
): Headers {
  const result = new Headers();
  if (data !== undefined) {
    result.set('Content-Type', 'application/json');
  }
  for (const line of headers ?? []) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) result.set(key, value);
  }
  if (!result.has('user-agent')) {
    result.set('User-Agent', buildUserAgent(__CLI_VERSION__, process.env));
  }
  return result;
}

export interface MppPayFullFlowOptions extends MppSpendRequestOptions {
  url: string;
  method: string | undefined;
  data: string | undefined;
  headers: string[] | undefined;
  mpp: IMppResource;
  repository: ISpendRequestResource;
  onStep?: (step: Step) => void;
  onApprovalUrl?: (url: string) => void;
}

export async function runMppPayWithSpendRequest(
  url: string,
  spendRequestId: string,
  method: string | undefined,
  data: string | undefined,
  headers: string[] | undefined,
  mpp: IMppResource,
  approvedChallenge?: string,
): Promise<PayResult> {
  return sanitizeDeep(
    await mpp.pay(
      {
        url,
        method,
        body: data,
        headers: buildHeaders(data, headers),
      },
      {
        spendRequestId,
        ...(approvedChallenge !== undefined && { approvedChallenge }),
      },
    ),
  );
}

export class MppPayInputError extends Error {
  constructor(
    readonly code: 'INVALID_INPUT' | 'NO_PAYMENT_METHOD',
    message: string,
  ) {
    super(message);
    this.name = 'MppPayInputError';
  }
}

export interface MppSpendRequestOptions {
  context: string;
  amountOverride: number | undefined;
  paymentMethodId: string | undefined;
  test: boolean;
  approve: boolean;
  useApprovalPolicy?: boolean;
  paymentMethodsFactory: () => IPaymentMethodsResource;
}

/**
 * Builds the one-time SPT spend request for a decoded challenge. Amount,
 * currency and network come from the challenge; --amount must agree with it.
 * Throws MppPayInputError for problems the caller can report as input errors.
 */
export async function buildMppSpendRequestParams(
  challenge: DecodedStripeChallenge,
  opts: MppSpendRequestOptions,
) {
  const amount = Number(challenge.request_json.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new MppPayInputError(
      'INVALID_INPUT',
      `Invalid amount in MPP challenge: ${challenge.request_json.amount}`,
    );
  }
  if (opts.amountOverride !== undefined && opts.amountOverride !== amount) {
    throw new MppPayInputError(
      'INVALID_INPUT',
      `--amount must match the MPP challenge amount (${amount})`,
    );
  }

  let paymentMethodId = opts.paymentMethodId;
  if (!paymentMethodId) {
    const methods = await opts.paymentMethodsFactory().list();
    if (!methods.length) {
      throw new MppPayInputError(
        'NO_PAYMENT_METHOD',
        'No payment methods found. Add one with `link-cli payment-methods add`.',
      );
    }
    paymentMethodId = methods[0].id;
  }

  return {
    payment_details: paymentMethodId,
    credential_type: 'shared_payment_token' as const,
    network_id: challenge.network_id,
    amount,
    currency: challenge.request_json.currency,
    context: opts.context,
    request_approval: true,
    test: opts.test || undefined,
    approve: opts.approve || opts.useApprovalPolicy || undefined,
    use_approval_policy: opts.useApprovalPolicy || undefined,
  };
}

export async function runMppPayFullFlow(
  opts: MppPayFullFlowOptions,
): Promise<PayResult> {
  const { url, method, data, headers, mpp, repository, onStep, onApprovalUrl } =
    opts;

  onStep?.('probing');
  const probe = await mpp.decode({
    url,
    method,
    body: data,
    headers: buildHeaders(data, headers),
  });
  if (!probe.payment_required) {
    return sanitizeDeep(probe.response);
  }

  onStep?.('creating');
  const spendRequest = await repository.create(
    await buildMppSpendRequestParams(probe.challenges[0], opts),
  );

  onStep?.('approving');
  if (spendRequest.approval_url) {
    onApprovalUrl?.(spendRequest.approval_url);
  }
  const approved = await pollUntilApproved(repository, spendRequest.id);
  if (approved.status !== 'approved') {
    throw new Error(
      `Spend request was not approved (status: ${approved.status})`,
    );
  }

  onStep?.('submitting');
  return sanitizeDeep(
    await mpp.pay(probe.request, {
      spendRequestId: spendRequest.id,
      approvedChallenge: probe.www_authenticate,
    }),
  );
}

export type Step = 'probing' | 'creating' | 'approving' | 'submitting' | 'done';

export function MppApprovalPrompt({ approvalUrl }: { approvalUrl: string }) {
  useInput((_input, key) => {
    if (key.return) openUrl(approvalUrl);
  });

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="cyan"
      paddingX={2}
      paddingY={1}
      marginTop={1}
    >
      <Text>
        Approve in Link app:{' '}
        <Text bold color="cyan">
          {approvalUrl}
        </Text>
      </Text>
      <Text dimColor>Press Enter to open in browser</Text>
    </Box>
  );
}

export function MppPay({
  url,
  spendRequestId,
  approvedChallenge,
  method,
  data,
  headers,
  context,
  amountOverride,
  paymentMethodId,
  test,
  approve,
  useApprovalPolicy,
  mpp,
  repository,
  paymentMethodsFactory,
  onComplete,
}: {
  url: string;
  spendRequestId?: string;
  approvedChallenge?: string;
  method?: string;
  data?: string;
  headers?: string[];
  context?: string;
  amountOverride?: number;
  paymentMethodId?: string;
  test?: boolean;
  approve?: boolean;
  useApprovalPolicy?: boolean;
  mpp: IMppResource;
  repository: ISpendRequestResource;
  paymentMethodsFactory: () => IPaymentMethodsResource;
  onComplete: (result: PayResult | null) => void;
}) {
  const [step, setStep] = useState<Step>(
    spendRequestId ? 'submitting' : 'probing',
  );
  const [result, setResult] = useState<PayResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approvalUrl, setApprovalUrl] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        let payResult: PayResult;

        if (spendRequestId) {
          payResult = await runMppPayWithSpendRequest(
            url,
            spendRequestId,
            method,
            data,
            headers,
            mpp,
            approvedChallenge,
          );
        } else {
          if (!context) {
            throw new Error(
              '--context is required for the full MPP flow (min 100 chars)',
            );
          }
          payResult = await runMppPayFullFlow({
            url,
            method,
            data,
            headers,
            context,
            amountOverride,
            paymentMethodId,
            test: test ?? false,
            approve: approve ?? false,
            useApprovalPolicy: useApprovalPolicy ?? false,
            mpp,
            repository,
            paymentMethodsFactory,
            onStep: setStep,
            onApprovalUrl: (u) => setApprovalUrl(u),
          });
        }

        setResult(payResult);
        setStep('done');
        onComplete(payResult);
      } catch (err) {
        setError((err as Error).message);
        onComplete(null);
      }
    })();
  }, [
    url,
    spendRequestId,
    approvedChallenge,
    method,
    data,
    headers,
    context,
    amountOverride,
    paymentMethodId,
    test,
    approve,
    useApprovalPolicy,
    mpp,
    repository,
    paymentMethodsFactory,
    onComplete,
  ]);

  const stepLabels: Record<Step, string> = {
    probing: 'Probing URL for 402 challenge',
    creating: 'Creating spend request',
    approving: 'Waiting for approval',
    submitting: 'Submitting payment',
    done: 'Done',
  };

  if (error) {
    return <Text color="red">Error: {error}</Text>;
  }

  return (
    <Box flexDirection="column">
      {step !== 'done' && (
        <Box flexDirection="column">
          <Box>
            <Text color="cyan">
              <Spinner type="dots" /> {stepLabels[step]}...
            </Text>
          </Box>
          {step === 'approving' && approvalUrl && (
            <MppApprovalPrompt approvalUrl={approvalUrl} />
          )}
        </Box>
      )}
      {result && (
        <Box flexDirection="column">
          <Text
            color={
              result.status >= 400
                ? 'red'
                : result.status >= 300
                  ? 'yellow'
                  : 'green'
            }
          >
            HTTP {result.status}
          </Text>
          <Text>{result.body}</Text>
        </Box>
      )}
    </Box>
  );
}
