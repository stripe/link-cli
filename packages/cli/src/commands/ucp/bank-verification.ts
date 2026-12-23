import type { UcpCheckout } from '@stripe/link-sdk';
import { z } from 'zod';
import { buildCommandContinuation } from '../../utils/command-continuation';
import { asRecords } from './checkout-messages';

const bankUrl = z.url({ protocol: /^https$/ });

type CheckoutCommand = 'complete' | 'retrieve';

export function bankVerification(
  checkout: UcpCheckout,
  business: string,
  command: CheckoutCommand,
) {
  if (
    checkout.status !== 'requires_escalation' ||
    !asRecords(checkout.messages).some(
      (message) => message.code === 'requires_3ds',
    )
  ) {
    return;
  }

  const { data: link } = bankUrl.safeParse(checkout.continue_url);

  if (!link && command === 'retrieve') {
    return {
      instruction:
        'Bank verification is required, but this checkout has not provided a link. The order is not confirmed.',
    };
  }

  return {
    link,
    instruction: link
      ? 'Checkout pending. Only the buyer should open the bank verification link. Wait for the buyer to finish, then retrieve this checkout.'
      : 'Checkout pending. Bank verification is required, but no usable link is available. Retrieve this checkout once to check for a link or updated status.',
    _next: buildCommandContinuation('ucp', [
      'checkout',
      'retrieve',
      checkout.id,
      '--business',
      business,
    ]),
  };
}

export function agentCheckout(
  checkout: UcpCheckout,
  business: string,
  command: CheckoutCommand,
) {
  const verification = bankVerification(checkout, business, command);
  if (!verification) return checkout;
  return {
    ...checkout,
    instruction: verification.instruction,
    ...(verification._next && { _next: verification._next }),
  };
}
