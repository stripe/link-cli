import { z } from 'incur';

export const createOptions = z
  .object({
    idempotencyKey: z
      .string()
      .min(1, 'Idempotency key must not be empty')
      .refine((key) => new TextEncoder().encode(key).length <= 255, {
        message: 'Idempotency key must be at most 255 UTF-8 bytes',
      })
      .optional()
      .describe(
        'Opaque, non-sensitive value to reuse only when retrying the same logical creation',
      ),
    completionCallbackUrl: z
      .url()
      .max(2048)
      .optional()
      .describe(
        'Callback destination (max 2,048 characters). Supply together with --nonce. Returned approval and supported action URLs include this callback context; live-mode HTTPS and URL security are validated by the API.',
      ),
    nonce: z
      .string()
      .max(512)
      .refine(
        (value) => value.length <= 512,
        'Nonce must be at most 512 UTF-16 code units',
      )
      .refine((value) => value.trim().length > 0, {
        message: 'Nonce must not be blank',
      })
      .optional()
      .describe(
        'Opaque callback nonce (max 512 UTF-16 code units). Supply together with --completion-callback-url, save unchanged, and verify an exact match when the callback is received.',
      ),
    paymentMethodId: z.string().optional().describe('Payment method ID'),
    credentialType: z
      .enum(['shared_payment_token', 'card', 'link_pay_token'])
      .default('card')
      .describe(
        '"card" for checkout forms, "link_pay_token" for supported Stripe payment surfaces, or "shared_payment_token" for HTTP 402/machine payment flows',
      ),
    networkId: z
      .string()
      .optional()
      .describe(
        'Merchant network ID (optional for card, required for shared_payment_token) — use `link-cli mpp decode` to extract for machine payments',
      ),
    merchantAccountId: z
      .string()
      .optional()
      .describe(
        'Stripe account ID from data-stripe-merchant-account; required for link_pay_token requests',
      ),
    amount: z.coerce
      .number()
      .int()
      .positive()
      .describe(
        'Amount in the currency’s minor units. For recurring requests, the spending limit per period',
      ),
    bufferAmount: z.coerce
      .number()
      .int('Buffer amount must be an integer')
      .nonnegative('Buffer amount must be zero or greater')
      .optional()
      .describe(
        'Experimental (opt-in; the API rejects it as an unknown parameter unless enabled for your account). Extra amount in minor units, from 0 up to --amount, that may be authorized or captured on top of --amount for tips, substitutions, incidentals, or FX float. The ceiling is amount + buffer. Omit to let Link choose a buffer automatically; pass 0 to opt out. For recurring requests, applies per period',
      ),
    currency: z
      .string()
      .length(3)
      .optional()
      .describe(
        'Currency code. Omit to use the consumer’s default spend-request currency. Specify explicitly when the amount comes from a checkout with a known currency.',
      ),
    merchantName: z
      .string()
      .optional()
      .describe(
        'Merchant name (required for regular card requests; omit for link_pay_token and shared_payment_token)',
      ),
    merchantUrl: z
      .string()
      .optional()
      .describe(
        'Merchant URL (required for regular card requests; omit for link_pay_token and shared_payment_token)',
      ),
    context: z
      .string()
      .min(100)
      .describe(
        'Min 100 chars — describe the purchase and rationale; the user reads this when approving',
      ),
    lineItem: z
      .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
      .default([])
      .describe(
        'Line item (repeatable, key:value format). unit_amount uses the currency’s minor units. Keys: name (required), quantity, unit_amount, description, sku, url, image_url, product_url. Example: "name:Shoes,unit_amount:5000,quantity:2"',
      ),
    total: z
      .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
      .default([])
      .describe(
        'Total (repeatable, key:value format). amount uses the currency’s minor units. Keys: type (required; one of: subtotal, tax, total, items_base_amount, items_discount, discount, fulfillment, shipping, fee, gift_wrap, tip, store_credit), display_text (required), amount (required). Example: "type:total,display_text:Total,amount:5000"',
      ),
    requestApproval: z
      .boolean()
      .default(true)
      .describe(
        'Request approval and poll until the request leaves the approval waiting states',
      ),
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
    outputFile: z
      .string()
      .optional()
      .describe(
        'Write full card credentials to this file path; stdout shows redacted card data only',
      ),
    force: z
      .boolean()
      .default(false)
      .describe('Overwrite output file if it already exists'),
    approvalDetail: z
      .union([z.string(), z.record(z.string(), z.unknown())])
      .optional()
      .describe(
        'Approval details object (MCP/agent: pass as object; CLI: pass as JSON string). Required fields: approved_at (unix timestamp), approval_method (click|programmatic|voice), app_name, external_user_id. Optional: ip_address, user_agent, device_type (mobile|web), agent_log_id, external_user_name, external_session_id, device_id, authentication_method (biometric_face|biometric_fingerprint|passkey).',
      ),
    metadata: z
      .array(z.union([z.string(), z.record(z.string(), z.string())]))
      .default([])
      .describe(
        'Metadata key:value pair (repeatable). Attaches arbitrary string data to the spend request. Max 50 keys, key <= 40 chars, value <= 500 chars. Example: "order_id:ord_123"',
      ),
    expiresAt: z
      .union(
        [
          z.coerce.number().int(),
          z.iso
            .datetime()
            .transform((value) => Math.floor(Date.parse(value) / 1000))
            .pipe(z.number().int())
            .meta({ type: 'string', format: 'date-time', pattern: 'Z$' }),
        ],
        {
          error:
            'Expiry must be Unix seconds or an ISO 8601 timestamp ending in Z (UTC)',
        },
      )
      .optional()
      .describe(
        'Spend request expiry as Unix seconds or an ISO 8601 timestamp ending in Z (UTC), e.g. 2027-02-01T12:00:00Z. ISO input is converted to Unix seconds for the API; responses return ISO timestamps ending in Z (UTC). Use for delayed merchant charges (preorders or bookings). At least 3 hours ahead; maximum 365 days for one-time requests or 1827 days for recurring requests, subject to country limits. Omit for the server default (7 days for one-time requests; country maximum for recurring requests). Does not extend the approval window.',
      ),
    recurringInterval: z
      .string()
      .pipe(
        z.enum(['hour', 'day', 'week', 'month', 'year'], {
          error: 'Recurring interval must be day, week, month, or year.',
        }),
      )
      .meta({ type: 'string', enum: ['day', 'week', 'month', 'year'] })
      .optional()
      .describe(
        'Reset the spending limit every day, week, month, or year. Omit for a one-time purchase',
      ),
    recurringIntervalCount: z.coerce
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Number of intervals per recurring period (positive integer; defaults to 1). Requires --recurring-interval',
      ),
  })
  .superRefine((value, ctx) => {
    const hasCallback = value.completionCallbackUrl !== undefined;
    const hasNonce = value.nonce !== undefined;
    if (hasCallback !== hasNonce) {
      ctx.addIssue({
        code: 'custom',
        message:
          '--completion-callback-url and --nonce must be supplied together',
      });
    }
  });

export const listOptions = z.object({
  includeHistory: z
    .boolean()
    .default(false)
    .describe('Include expired and terminal spend requests'),
});

export const retrieveOptions = z.object({
  nextAction: z
    .boolean()
    .default(false)
    .describe(
      'Return only the existing next_action (or null) in one snapshot. Does not poll, force verification, or return payment credentials; timeout is ignored in this mode.',
    ),
  timeout: z.coerce
    .number()
    .default(600)
    .describe(
      'Polling timeout in seconds. When reached during active polling, exits non-zero with POLLING_TIMEOUT. Default exceeds the server-side spend-request expiry so polling outlives the request itself.',
    ),
  interval: z.coerce
    .number()
    .default(0)
    .describe(
      'Poll interval in seconds. When > 0, waits for the initial waiting status to change, timeout to be reached, or max attempts to be exhausted. Returns immediately for statuses other than created, pending_approval, or requires_action with auto_resume.',
    ),
  maxAttempts: z.coerce
    .number()
    .default(0)
    .describe(
      'Max poll attempts. 0 = unlimited. Exhaustion during active polling exits non-zero with POLLING_TIMEOUT.',
    ),
  include: z
    .array(z.string())
    .default([])
    .describe(
      'Include extra data (repeatable, e.g. --include card, or --include link_pay_token for an approved Link Pay Token request)',
    ),
  outputFile: z
    .string()
    .optional()
    .describe(
      'Write full card credentials to this file path; stdout shows redacted card data only',
    ),
  force: z
    .boolean()
    .default(false)
    .describe('Overwrite output file if it already exists'),
});

export const updateOptions = z.object({
  paymentMethodId: z.string().optional().describe('Payment method ID'),
  amount: z.coerce
    .number()
    .optional()
    .describe('Amount in the currency’s minor units'),
  bufferAmount: z.coerce
    .number()
    .int('Buffer amount must be an integer')
    .nonnegative('Buffer amount must be zero or greater')
    .optional()
    .describe(
      'Experimental (opt-in; the API rejects it as an unknown parameter unless enabled for your account). Replace the buffer in minor units, from 0 up to the amount; pass 0 to remove it. Only allowed while the request is created or pending_approval',
    ),
  merchantUrl: z.string().optional().describe('Merchant URL'),
  profileId: z.string().optional().describe('Profile ID'),
  merchantId: z.string().optional().describe('Merchant ID'),
  currency: z.string().optional().describe('Currency code'),
  lineItem: z
    .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
    .default([])
    .describe(
      'Line item (repeatable, key:value format). unit_amount uses the currency’s minor units. Keys: name (required), quantity, unit_amount, description, sku, url, image_url, product_url. Example: "name:Shoes,unit_amount:5000,quantity:2"',
    ),
  total: z
    .array(z.union([z.string(), z.record(z.string(), z.unknown())]))
    .default([])
    .describe(
      'Total (repeatable, key:value format). amount uses the currency’s minor units. Keys: type (required; one of: subtotal, tax, total, items_base_amount, items_discount, discount, fulfillment, shipping, fee, gift_wrap, tip, store_credit), display_text (required), amount (required). Example: "type:total,display_text:Total,amount:5000"',
    ),
  approve: z
    .boolean()
    .default(false)
    .describe('Use the delegated approval flow for this update'),
  useApprovalPolicy: z
    .boolean()
    .default(false)
    .describe(
      'Use approval policy through the delegated approval flow (requires your own Link OAuth client ID)',
    ),
});
