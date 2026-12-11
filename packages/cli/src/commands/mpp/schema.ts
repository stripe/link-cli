import { z } from 'incur';

export const payOptions = z.object({
  spendRequestId: z
    .string()
    .optional()
    .describe(
      'Approved spend request ID with credential_type "shared_payment_token". If omitted, the command handles the full flow: probe URL, parse challenge, create spend request, get approval, and pay.',
    ),
  approvedChallenge: z
    .string()
    .optional()
    .describe(
      'Original WWW-Authenticate challenge to verify when continuing an approval flow',
    ),
  method: z
    .string()
    .optional()
    .describe('HTTP method (default: GET, or POST if --data is provided)'),
  data: z
    .string()
    .optional()
    .describe('Request body (implies POST if --method is not set)'),
  header: z
    .array(z.string())
    .default([])
    .describe('Request header in "Name: Value" format (repeatable)'),
  context: z
    .string()
    .min(100)
    .optional()
    .describe(
      'Min 100 chars — describe the purchase and rationale; the user reads this when approving. Required when --spend-request-id is not provided.',
    ),
  amount: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Expected amount in cents; must match the 402 challenge amount (derived from the challenge if omitted)',
    ),
  paymentMethodId: z
    .string()
    .optional()
    .describe('Payment method ID (uses default if omitted)'),
  test: z
    .boolean()
    .default(false)
    .describe(
      'Use test mode (creates testmode credentials from test card data)',
    ),
  approve: z.boolean().default(false).describe(''),
  useApprovalPolicy: z
    .boolean()
    .default(false)
    .describe(
      'Use approval policy through the delegated approval flow (requires your own Link OAuth client ID)',
    ),
});

export const decodeOptions = z.object({
  challenge: z
    .string()
    .describe(
      'Raw WWW-Authenticate header value; may include multiple payment challenges',
    ),
});
