import { z } from 'zod';
import type { LinkOptions } from '@/config';
import { BaseResource } from '@/resources/base';
import type { IApprovalPolicyResource } from '@/resources/interfaces';
import type { ApprovalPolicy } from '@/types/index';

const approvalPolicySchema = z.looseObject({
  rules: z.array(
    z.looseObject({
      action: z.string(),
      limits: z.looseObject({
        per_purchase: z.looseObject({
          // positive(): a per-purchase limit of 0 or less is nonsensical
          // (0 = nothing purchasable, negative = inverted limit). The SDK
          // previously accepted both silently, so an agent reading the policy
          // to decide whether a use_approval_policy request stays within
          // limits had no client-side signal that the policy itself was
          // malformed.
          amount: z.number().int().positive(),
          currency: z.string(),
        }),
      }),
      allowed_payment_methods: z.array(z.string()).optional(),
    }),
  ),
});

export class ApprovalPolicyResource
  extends BaseResource
  implements IApprovalPolicyResource
{
  constructor(options: LinkOptions) {
    super(options, '/approval-policy');
  }

  async retrieve(): Promise<ApprovalPolicy> {
    const { status, data, rawBody } = await this.apiFetch({
      method: 'GET',
      url: this.endpoint,
    });

    if (status < 200 || status >= 300) {
      this.throwApiError('retrieve approval policy', status, data, rawBody);
    }

    return this.parseResponse(
      'retrieve approval policy',
      status,
      () => approvalPolicySchema.parse(data) as ApprovalPolicy,
    );
  }
}
