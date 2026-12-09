import type {
  CredentialType,
  ISpendRequestResource,
  LineItem,
  SpendRequest,
  Total,
} from '@stripe/link-sdk';
import { getDuplicateSpendRequest, LinkApiError } from '@stripe/link-sdk';
import { Cli, z } from 'incur';
import type { CliAuthStorage } from '../../auth/storage';
import { buildCommandContinuation } from '../../utils/command-continuation';
import { writeCredentialFile } from '../../utils/credential-output';
import {
  parseKvString,
  parseLineItemFlag,
  parseTotalFlag,
} from '../../utils/line-item-parser';
import { pollUntil } from '../../utils/poll-until';
import { renderInteractive } from '../../utils/render-interactive';
import { requireAuth, requireAuthGuard } from '../../utils/require-auth';
import { shouldPollSpendRequest } from '../../utils/should-poll-spend-request';
import { CancelSpendRequest } from './cancel';
import { CreateSpendRequest } from './create';
import {
  getMissingLptMerchantError,
  MISSING_LPT_MERCHANT_ERROR,
} from './create-error';
import { SpendRequestList } from './list';
import { getSpendRequestNextAction } from './next-action';
import { RequestApproval } from './request-approval';
import { RetrieveSpendRequest } from './retrieve';
import {
  createOptions,
  listOptions,
  retrieveOptions,
  updateOptions,
} from './schema';
import { registerSimulate } from './simulate';
import {
  FixtureSpendRequestSimulationResource,
  type ISpendRequestSimulationResource,
} from './simulation-resource';
import { UpdateSpendRequest } from './update';

function buildPollContinuation(id: string) {
  return buildCommandContinuation('spend-request', [
    'retrieve',
    id,
    '--interval',
    '2',
    '--max-attempts',
    '300',
  ]);
}

function buildRequiresActionResult(request: SpendRequest) {
  const nextAction = request.status_details?.requires_action?.next_action;
  const isAutoResume = nextAction?.resolution === 'auto_resume';
  const poll = buildPollContinuation(request.id);

  return {
    ...request,
    instruction: isAutoResume
      ? `The spend request requires additional verification (${nextAction?.type}).${nextAction?.display_message ? ` ${nextAction.display_message}` : ''}${nextAction?.action_url ? ` Present action_url (${nextAction.action_url}) to the user so they can complete it, then invoke` : ' Have the user complete it, then invoke'} _next.argv directly without a shell to keep polling until it resolves. Do not create a new spend request — this one resumes automatically once verification is completed.`
      : `The spend request requires action (${nextAction?.type}): ${nextAction?.display_message}${nextAction?.action_url ? ` URL: ${nextAction.action_url}` : ''} Have the user complete this, then create a new spend request.`,
    _next: isAutoResume
      ? {
          ...poll,
          until: 'status changes from requires_action',
        }
      : undefined,
  };
}

async function applyOutputFile(
  request: SpendRequest,
  outputFile: string | undefined,
  force: boolean,
): Promise<SpendRequest & { card_output_file?: string }> {
  if (!outputFile || !request.card) return request;

  const fileData = {
    spend_request_id: request.id,
    merchant_name: request.merchant_name,
    merchant_url: request.merchant_url,
    context: request.context,
    created_at: request.created_at,
    card: request.card,
  };
  const resolvedPath = await writeCredentialFile(outputFile, fileData, force);
  const { card: _, ...withoutCard } = request;
  return {
    ...withoutCard,
    card_output_file: resolvedPath,
  } as SpendRequest & { card_output_file?: string };
}

export function createSpendRequestCli(
  repository: ISpendRequestResource,
  authStorage?: CliAuthStorage,
  envAccessToken?: string,
  {
    usedRemovedExecutionMethod = false,
    createSimulationResource = () =>
      new FixtureSpendRequestSimulationResource(),
  }: {
    usedRemovedExecutionMethod?: boolean;
    createSimulationResource?: () => ISpendRequestSimulationResource;
  } = {},
) {
  const cli = Cli.create('spend-request', {
    description: 'Spend request management commands',
  });

  registerSimulate(cli, createSimulationResource, authStorage, envAccessToken);

  cli.command('list', {
    description:
      'List spend requests. By default returns only active requests (created, pending_approval, approved). Use --include-history to return all spend requests including expired and terminal states.',
    outputPolicy: 'agent-only' as const,
    options: listOptions,
    middleware: [requireAuth(authStorage, envAccessToken)],
    async run(c) {
      const opts = { includeHistory: c.options.includeHistory ?? false };

      if (!c.agent && !c.formatExplicit) {
        return renderInteractive(
          <SpendRequestList
            repository={repository}
            includeHistory={opts.includeHistory}
            onComplete={() => {}}
          />,
          () => repository.list(opts),
        );
      }

      return repository.list(opts);
    },
  });

  cli.command('create', {
    description: 'Create a one-time or recurring spend request',
    options: createOptions,
    alias: { merchantName: 'm' },
    outputPolicy: 'agent-only' as const,
    async *run(c) {
      if (usedRemovedExecutionMethod) {
        return c.error({
          code: 'INVALID_INPUT',
          message:
            '--execution-method has been removed. Use --credential-type link_pay_token with --merchant-account-id.',
        });
      }
      requireAuthGuard(c, authStorage, envAccessToken);

      const opts = c.options;
      const useDelegatedApproval = opts.approve || opts.useApprovalPolicy;
      const requestApproval = !!opts.requestApproval;
      const credentialType = opts.credentialType as CredentialType | undefined;
      const networkId = opts.networkId;
      const merchantAccountId = opts.merchantAccountId?.trim();
      const lptRequested = credentialType === 'link_pay_token';

      if (!lptRequested && merchantAccountId !== undefined) {
        return c.error({
          code: 'INVALID_INPUT',
          message:
            'merchant-account-id requires credential-type link_pay_token',
        });
      }

      if (lptRequested) {
        if (merchantAccountId === '') {
          return c.error(MISSING_LPT_MERCHANT_ERROR);
        }
        // The backend authorizes merchant-deferred creation with its rollout flag.
        if (!merchantAccountId && !opts.merchantName?.trim()) {
          return c.error(MISSING_LPT_MERCHANT_ERROR);
        }
        if (networkId) {
          return c.error({
            code: 'INVALID_INPUT',
            message: 'network-id cannot be used with Link Pay Token',
          });
        }
        if (opts.test) {
          return c.error({
            code: 'INVALID_INPUT',
            message: 'test cannot be used with Link Pay Token',
          });
        }
        if (useDelegatedApproval && requestApproval) {
          const approvalFlag = opts.approve
            ? '--approve'
            : '--use-approval-policy';
          return c.error({
            code: 'INVALID_INPUT',
            message: `${approvalFlag} with Link Pay Token requires --no-request-approval`,
          });
        }
        if (merchantAccountId && (opts.merchantName || opts.merchantUrl)) {
          return c.error({
            code: 'INVALID_INPUT',
            message:
              'merchant-name and merchant-url cannot be used with Link Pay Token; Link resolves the merchant identity from merchant-account-id',
          });
        }
      }

      if (credentialType === 'shared_payment_token' && !networkId) {
        return c.error({
          code: 'INVALID_INPUT',
          message:
            'network-id is required when credential-type is shared_payment_token',
          cta: {
            commands: [
              {
                command: 'mpp decode',
                description:
                  'Decode a WWW-Authenticate challenge to extract network-id',
              },
            ],
          },
        });
      }
      if (
        !lptRequested &&
        credentialType !== 'shared_payment_token' &&
        !opts.merchantName
      ) {
        return c.error({
          code: 'INVALID_INPUT',
          message: 'merchant-name is required when credential-type is card',
        });
      }
      if (
        !lptRequested &&
        credentialType !== 'shared_payment_token' &&
        !opts.merchantUrl
      ) {
        return c.error({
          code: 'INVALID_INPUT',
          message: 'merchant-url is required when credential-type is card',
        });
      }

      if (
        opts.recurringIntervalCount !== undefined &&
        !opts.recurringInterval
      ) {
        return c.error({
          code: 'INVALID_INPUT',
          message:
            'recurring-interval is required with recurring-interval-count',
        });
      }

      // Parse line items/totals: strings from flags need parsing, objects from MCP pass through
      const lineItems = opts.lineItem?.length
        ? opts.lineItem.map((item: unknown) =>
            typeof item === 'string' ? parseLineItemFlag(item) : item,
          )
        : undefined;
      const totals = opts.total?.length
        ? opts.total.map((item: unknown) =>
            typeof item === 'string' ? parseTotalFlag(item) : item,
          )
        : undefined;

      const approvalDetails =
        opts.approvalDetail !== undefined
          ? typeof opts.approvalDetail === 'string'
            ? JSON.parse(opts.approvalDetail as string)
            : opts.approvalDetail
          : undefined;

      // Merge repeatable metadata flags into a single flat object: strings from
      // flags are parsed as key:value, objects from MCP pass through.
      let metadata: Record<string, string> | undefined;
      if (opts.metadata?.length) {
        metadata = {};
        for (const item of opts.metadata as unknown[]) {
          Object.assign(
            metadata,
            typeof item === 'string'
              ? parseKvString(item)
              : (item as Record<string, string>),
          );
        }
      }

      const createParams = {
        idempotency_key: opts.idempotencyKey,
        completion_callback_url: opts.completionCallbackUrl,
        nonce: opts.nonce,
        payment_details: opts.paymentMethodId,
        credential_type: credentialType,
        network_id: networkId,
        merchant_account_id: merchantAccountId,
        amount: opts.amount,
        buffer_amount: opts.bufferAmount,
        currency: opts.currency,
        merchant_name: opts.merchantName,
        merchant_url: opts.merchantUrl,
        context: opts.context,
        line_items: lineItems as LineItem[] | undefined,
        totals: totals as Total[] | undefined,
        request_approval: requestApproval || undefined,
        test: opts.test ? true : undefined,
        approve: useDelegatedApproval ? true : undefined,
        use_approval_policy: opts.useApprovalPolicy ? true : undefined,
        approval_details: approvalDetails,
        metadata,
        expires_at: opts.expiresAt,
        recurring: opts.recurringInterval
          ? {
              interval: opts.recurringInterval,
              interval_count: opts.recurringIntervalCount,
            }
          : undefined,
      };

      const outputFile = opts.outputFile;
      const forceOverwrite = opts.force;

      if (!c.agent && !c.formatExplicit) {
        let capturedResult: SpendRequest | null | undefined;
        return renderInteractive(
          <CreateSpendRequest
            repository={repository}
            params={createParams}
            requestApproval={requestApproval}
            approve={useDelegatedApproval ? true : undefined}
            outputFile={outputFile}
            force={forceOverwrite}
            onComplete={(result) => {
              capturedResult = result;
            }}
          />,
          () => {
            if (capturedResult === undefined)
              throw new Error('Component exited without producing a result');
            if (capturedResult === null) process.exit(1);
            return capturedResult;
          },
        );
      }

      // Agent mode: create, return immediately with _next polling hint.
      // The agent drives the polling loop via `spend-request retrieve`.
      let created: SpendRequest;
      try {
        created = await repository.create(createParams);
      } catch (err) {
        const missingMerchantError = getMissingLptMerchantError(
          createParams,
          err,
        );
        if (missingMerchantError) return c.error(missingMerchantError);
        if (err instanceof LinkApiError) {
          const apiErr = err.details as {
            error?: {
              code?: string;
              verification_url?: string;
              support_url?: string;
            };
          };
          if (apiErr?.error?.verification_url) {
            return c.error({
              code: err.code,
              message: `${err.message} Verification URL: ${apiErr.error.verification_url}`,
            });
          }
          if (apiErr?.error?.support_url) {
            return c.error({
              code: err.code,
              message: `${err.message} Support URL: ${apiErr.error.support_url}`,
            });
          }
          const duplicate = getDuplicateSpendRequest(err);
          if (duplicate) {
            const retrieve = buildCommandContinuation('spend-request', [
              'retrieve',
              duplicate.id,
            ]);
            return c.error({
              code: apiErr?.error?.code ?? 'spend_request_rate_limited',
              message: `${err.message} A matching spend request already exists: ${duplicate.id} (status: ${duplicate.status}). Retrieve it to resume instead of creating a new one.${retrieve.command === undefined ? ` Invoke Link CLI directly without a shell using ${JSON.stringify(retrieve.argv)}.` : ''}`,
              cta:
                retrieve.command === undefined
                  ? undefined
                  : {
                      description:
                        'Retrieve the conflicting spend request to inspect its status and resume it if valid.',
                      commands: [
                        {
                          command: retrieve.command,
                          description:
                            'Retrieve the conflicting spend request to resume it',
                        },
                      ],
                    },
            });
          }
        }
        throw err;
      }
      if (created.status === 'requires_action') {
        yield buildRequiresActionResult(created);
        return;
      }
      if (!requestApproval || !shouldPollSpendRequest(created)) {
        try {
          yield await applyOutputFile(created, outputFile, forceOverwrite);
        } catch (err) {
          const message = (err as Error).message;
          if (message.startsWith('OUTPUT_FILE_EXISTS')) {
            return c.error({ code: 'OUTPUT_FILE_EXISTS', message });
          }
          return c.error({ code: 'OUTPUT_FILE_WRITE_ERROR', message });
        }
        return;
      }
      const poll = buildPollContinuation(created.id);
      yield {
        ...created,
        instruction:
          'Present the approval_url to the user and ask them to approve in the Link app. Then invoke _next.argv directly without a shell to wait for a status change and inspect the returned status. Do not wait for the user to reply — start polling immediately.',
        _next: {
          ...poll,
          until: `status changes from ${created.status}`,
        },
      };
    },
  });

  cli.command('update', {
    description: 'Update a spend request',
    args: z.object({
      id: z.string().describe('Spend request ID'),
    }),
    options: updateOptions,
    outputPolicy: 'agent-only' as const,
    middleware: [requireAuth(authStorage, envAccessToken)],
    async run(c) {
      const id = c.args.id;
      const opts = c.options;
      const useDelegatedApproval = opts.approve || opts.useApprovalPolicy;

      const params: Record<string, unknown> = {};
      if (opts.paymentMethodId !== undefined)
        params.payment_details = opts.paymentMethodId;
      if (opts.amount !== undefined) params.amount = opts.amount;
      if (opts.bufferAmount !== undefined)
        params.buffer_amount = opts.bufferAmount;
      if (opts.merchantUrl !== undefined)
        params.merchant_url = opts.merchantUrl;
      if (opts.profileId !== undefined) params.profile_id = opts.profileId;
      if (opts.merchantId !== undefined) params.merchant_id = opts.merchantId;
      if (opts.currency !== undefined) params.currency = opts.currency;
      if (opts.lineItem?.length)
        params.line_items = opts.lineItem.map((item: unknown) =>
          typeof item === 'string' ? parseLineItemFlag(item) : item,
        );
      if (opts.total?.length)
        params.totals = opts.total.map((item: unknown) =>
          typeof item === 'string' ? parseTotalFlag(item) : item,
        );
      params.approve = useDelegatedApproval;
      params.use_approval_policy = opts.useApprovalPolicy ? true : undefined;

      if (!c.agent && !c.formatExplicit) {
        let capturedResult: SpendRequest | null = null;
        return renderInteractive(
          <UpdateSpendRequest
            repository={repository}
            id={id}
            params={params}
            onComplete={(result) => {
              capturedResult = result;
            }}
          />,
          () => {
            if (!capturedResult)
              throw new Error('Component exited without producing a result');
            return capturedResult;
          },
        );
      }

      return repository.update(id, params);
    },
  });

  cli.command('request-approval', {
    description: 'Request approval for a spend request',
    args: z.object({
      id: z.string().describe('Spend request ID'),
    }),
    outputPolicy: 'agent-only' as const,
    async *run(c) {
      requireAuthGuard(c, authStorage, envAccessToken);

      const id = c.args.id;

      if (!c.agent && !c.formatExplicit) {
        let capturedResult: SpendRequest | null | undefined;
        return renderInteractive(
          <RequestApproval
            repository={repository}
            id={id}
            onComplete={(result) => {
              capturedResult = result;
            }}
          />,
          () => {
            if (capturedResult === undefined)
              throw new Error('Component exited without producing a result');
            if (capturedResult === null) process.exit(1);
            return capturedResult;
          },
        );
      }

      // Agent mode: request approval, return immediately with _next polling hint.
      // The agent drives the polling loop via `spend-request retrieve`.
      let approval: Awaited<ReturnType<typeof repository.requestApproval>>;
      try {
        approval = await repository.requestApproval(id);
      } catch (err) {
        if (err instanceof LinkApiError) {
          const apiErr = err.details as {
            error?: {
              code?: string;
              verification_url?: string;
              support_url?: string;
            };
          };
          if (apiErr?.error?.verification_url) {
            return c.error({
              code: err.code,
              message: `${err.message} Verification URL: ${apiErr.error.verification_url}`,
            });
          }
          if (apiErr?.error?.support_url) {
            return c.error({
              code: err.code,
              message: `${err.message} Support URL: ${apiErr.error.support_url}`,
            });
          }
        }
        throw err;
      }
      const poll = buildPollContinuation(id);
      yield {
        ...approval,
        instruction:
          'Present the approval_url to the user and ask them to approve in the Link app. Then invoke _next.argv directly without a shell to wait for a status change and inspect the returned status. Do not wait for the user to reply — start polling immediately.',
        _next: {
          ...poll,
          until: 'status changes from pending_approval',
        },
      };
    },
  });

  cli.command('retrieve', {
    description: 'Retrieve a spend request',
    args: z.object({
      id: z.string().describe('Spend request ID'),
    }),
    options: retrieveOptions,
    outputPolicy: 'agent-only' as const,
    async *run(c) {
      // Incur returns an error sentinel instead of throwing. Return the guard's
      // sentinel in snapshot mode before validation or resource access.
      let authError: unknown;
      requireAuthGuard(
        {
          error: (error) => {
            const result = c.error(error);
            authError = result;
            return result;
          },
        },
        authStorage,
        envAccessToken,
      );
      if (c.options.nextAction && authError) return authError;

      const id = c.args.id;
      const opts = c.options;
      const timeout = opts.timeout;
      const interval = opts.interval;
      const maxAttempts = opts.maxAttempts;
      const includeArr = opts.include;
      const include = includeArr?.length ? includeArr : undefined;
      const outputFile = opts.outputFile;
      const forceOverwrite = opts.force;

      if (opts.nextAction) {
        if (!c.agent && !c.formatExplicit) {
          return c.error({
            code: 'INVALID_INPUT',
            message: 'Use --next-action with --format json',
          });
        }
        if (
          includeArr.length > 0 ||
          outputFile !== undefined ||
          forceOverwrite ||
          interval !== 0 ||
          maxAttempts !== 0
        ) {
          return c.error({
            code: 'INVALID_INPUT',
            message:
              '--next-action cannot be combined with --include, --output-file, --force, or nonzero --interval or --max-attempts',
          });
        }
        const request = await repository.retrieve(id);
        if (request === null) {
          return c.error({
            code: 'NOT_FOUND',
            message: `Spend request ${id} not found`,
          });
        }
        yield { next_action: getSpendRequestNextAction(request) };
        return;
      }

      if (!c.agent && !c.formatExplicit) {
        let capturedResult: SpendRequest | null = null;
        return renderInteractive(
          <RetrieveSpendRequest
            repository={repository}
            id={id}
            timeout={timeout}
            include={include}
            outputFile={outputFile}
            force={forceOverwrite}
            onComplete={(result) => {
              capturedResult = result;
            }}
          />,
          () => {
            if (!capturedResult)
              throw new Error('Component exited without producing a result');
            return capturedResult;
          },
        );
      }

      let fromStatus: SpendRequest['status'] | undefined;

      for await (const result of pollUntil<SpendRequest | null>({
        fn: () => repository.retrieve(id, { include }),
        isTerminal: (req) => {
          if (req === null) return true;
          fromStatus ??= req.status;
          return !shouldPollSpendRequest(req, fromStatus);
        },
        interval,
        maxAttempts,
        timeout,
      })) {
        if (result.value === null) {
          return c.error({
            code: 'NOT_FOUND',
            message: `Spend request ${id} not found`,
          });
        }

        if (result.terminal) {
          if (result.value.status === 'requires_action' && !result.reason) {
            yield buildRequiresActionResult(result.value);
            return;
          }

          // Polling completed or interval <= 0 — apply output file.
          if (!result.reason) {
            try {
              yield await applyOutputFile(
                result.value,
                outputFile,
                forceOverwrite,
              );
            } catch (err) {
              const message = (err as Error).message;
              if (message.startsWith('OUTPUT_FILE_EXISTS')) {
                return c.error({ code: 'OUTPUT_FILE_EXISTS', message });
              }
              return c.error({ code: 'OUTPUT_FILE_WRITE_ERROR', message });
            }
            return;
          }

          // Terminal due to max_attempts or timeout
          const reason =
            result.reason === 'max_attempts'
              ? `max attempts (${maxAttempts}) exhausted`
              : `timeout (${timeout}s) reached`;
          return c.error({
            code: 'POLLING_TIMEOUT',
            message: `Polling stopped before spend request ${id} changed status from ${fromStatus}: ${reason}; current status is ${result.value.status}.`,
            retryable: true,
          });
        }

        yield result.value;
      }
    },
  });

  cli.command('cancel', {
    description:
      'Cancel a spend request and revoke its payment credentials. This does not cancel a subscription with the merchant',
    args: z.object({
      id: z.string().describe('Spend request ID'),
    }),
    outputPolicy: 'agent-only' as const,
    middleware: [requireAuth(authStorage, envAccessToken)],
    async run(c) {
      const id = c.args.id;

      if (!c.agent && !c.formatExplicit) {
        let capturedResult: SpendRequest | null = null;
        return renderInteractive(
          <CancelSpendRequest
            repository={repository}
            id={id}
            onComplete={(result) => {
              capturedResult = result;
            }}
          />,
          () => {
            if (!capturedResult)
              throw new Error('Component exited without producing a result');
            return capturedResult;
          },
        );
      }

      return repository.cancel(id);
    },
  });

  return cli;
}
