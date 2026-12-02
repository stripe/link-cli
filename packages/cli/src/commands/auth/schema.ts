import { z } from 'incur';
import { PUBLIC_SOURCE_ACTIONS, SOURCE_ACTIONS } from '../../auth/types';

export function createAuthOptions(investmentsEnabled: boolean) {
  const advertisedActions = investmentsEnabled
    ? SOURCE_ACTIONS
    : PUBLIC_SOURCE_ACTIONS;
  const actionsDescription = advertisedActions.join(', ');
  const accessOptions = z.object({
    clientName: z
      .string()
      .default('Link CLI')
      .describe(
        'Agent or app name shown in the Link app when approving the device connection',
      ),
    scope: z
      .string()
      .optional()
      .describe(
        'Optional space-separated Link scopes to request. Quote the value when passing multiple scopes.',
      ),
    sourceActions: z
      .array(
        z
          .string()
          // Incur includes the full enum in validation errors, including hidden actions.
          .refine(
            (action) =>
              SOURCE_ACTIONS.some((supported) => supported === action),
            `Source action must be one of: ${actionsDescription}.`,
          )
          .pipe(z.enum(SOURCE_ACTIONS))
          .meta({ type: 'string', enum: [...advertisedActions] }),
      )
      .default([])
      .describe(
        `Source action to request via authorization_details (repeatable). On login, explicit actions replace the implicit defaults; with --financial-insights, they merge into the full bundle. Accepted values: ${actionsDescription}.`,
      ),
    authorizationDetail: z
      .array(z.string())
      .default([])
      .describe(
        'Freeform authorization_details entry as raw JSON (repeatable).',
      ),
    interval: z.coerce
      .number()
      .default(0)
      .describe(
        'Poll interval in seconds. When > 0, polls until authenticated or timeout is reached, yielding status on each attempt.',
      ),
    maxAttempts: z.coerce
      .number()
      .default(0)
      .describe('Max poll attempts. 0 = unlimited (use timeout instead).'),
    timeout: z.coerce
      .number()
      .default(300)
      .describe('Polling timeout in seconds.'),
  });

  const loginOptions = accessOptions.extend({
    financialInsights: z
      .boolean()
      .optional()
      .describe(
        `Request the financial-insights source actions: ${actionsDescription} (also the default for new logins). Explicit --source-actions merge into this bundle. Use --no-financial-insights to opt out.`,
      ),
    agenticPayments: z
      .boolean()
      .optional()
      .describe(
        'Request the payment_methods.agentic scope by default. Use --no-agentic-payments to opt out.',
      ),
  });

  return { loginOptions, upgradeOptions: accessOptions };
}

export const statusOptions = z.object({
  interval: z.coerce
    .number()
    .default(0)
    .describe(
      'Poll interval in seconds. When > 0, polls until authenticated or timeout is reached, yielding status on each attempt.',
    ),
  maxAttempts: z.coerce
    .number()
    .default(0)
    .describe('Max poll attempts. 0 = unlimited (use timeout instead).'),
  timeout: z.coerce
    .number()
    .default(300)
    .describe('Polling timeout in seconds.'),
});
