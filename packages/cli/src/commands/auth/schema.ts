import { z } from 'incur';
import { PUBLIC_SOURCE_ACTIONS, SOURCE_ACTIONS } from '../../auth/types';

export function createAuthOptions(experimentalInvestments = false) {
  const advertisedSourceActions = experimentalInvestments
    ? SOURCE_ACTIONS
    : PUBLIC_SOURCE_ACTIONS;
  const sourceActionsDescription = advertisedSourceActions.join(', ');
  const sourceAction = z
    .string()
    // A custom issue keeps hidden enum values out of CLI validation details.
    .refine((value) => SOURCE_ACTIONS.some((action) => action === value), {
      error: `Source action must be one of: ${sourceActionsDescription}.`,
    })
    .pipe(z.enum(SOURCE_ACTIONS))
    .meta({ type: 'string', enum: [...advertisedSourceActions] });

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
      .array(sourceAction)
      .default([])
      .describe(
        `Source action to request via authorization_details (repeatable). On login, explicit actions replace defaults. Accepted values: ${sourceActionsDescription}.`,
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
        `Request the financial-insights source actions: ${sourceActionsDescription} (also the default for new logins). Use --no-financial-insights to opt out.`,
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
