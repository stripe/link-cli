import type { UcpBuyer } from '../resources/interfaces.js';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface LineItem {
  name: string;
  url?: string;
  image_url?: string;
  description?: string;
  sku?: string;
  totals?: Total[];
  quantity?: number;
  unit_amount?: number;
  product_url?: string;
}

export interface Total {
  type: string;
  display_text: string;
  amount: number;
}

export interface BillingAddress {
  name: string;
  line1: string;
  line2?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country: string;
}

export interface Card {
  id: string;
  brand: string;
  exp_month: number;
  exp_year: number;
  number: string;
  cvc?: string;
  billing_address?: BillingAddress;
  valid_until?: string;
}

/** Known statuses, while remaining forward-compatible with new API values. */
export type SpendRequestStatus =
  | 'created'
  | 'pending_approval'
  | 'expired'
  | 'approved'
  | 'denied'
  | 'submitted'
  | 'succeeded'
  | 'failed'
  | 'canceled'
  | 'requires_action'
  | (string & Record<never, never>);

export type NextActionType =
  | 'ssn_verification'
  | 'credit_file_match_ca'
  | 'rfc_verification_mx'
  | 'doc_upload_ca'
  | 'identity_verification'
  | 'contact_support'
  | 'select_payment_method'
  | 'add_payment_method'
  | 'update_payment_method'
  | 're_authorize'
  | 'three_d_secure'
  | 'three_d_secure_retry'
  | 'partner_auth_challenge'
  | 'partner_auth_challenge_retry'
  | 'partner_create_card_enrollment';

export type NextActionResolution =
  | 'auto_resume'
  | 'create_new_spend_request'
  | 'create_new_spend_request_after_completion';

export interface NextAction {
  type: NextActionType | null;
  resolution: NextActionResolution;
  display_message: string;
  action_url: string | null;
  expires_at?: string | null;
}

export interface SpendRequestStatusDetails {
  failed?: {
    code: string;
    next_action?: NextAction | null;
  } | null;
  requires_action?: {
    failure_code?: string | null;
    next_action?: NextAction | null;
  } | null;
}

export type CredentialType = 'shared_payment_token' | 'card' | 'link_pay_token';

export type RecurringInterval = 'hour' | 'day' | 'week' | 'month' | 'year';

export interface SpendRequestRecurring {
  interval: RecurringInterval;
  interval_count: number;
}

export interface ApprovalDetail {
  approved_at: number;
  approval_method: 'click' | 'programmatic' | 'voice';
  app_name: string;
  external_user_id: string;
  ip_address?: string;
  user_agent?: string;
  device_type?: 'mobile' | 'web';
  agent_log_id?: string;
  external_user_name?: string;
  external_session_id?: string;
  device_id?: string;
  authentication_method?:
    | 'biometric_face'
    | 'biometric_fingerprint'
    | 'passkey';
}

export interface SharedPaymentToken {
  id: string;
  billing_address?: BillingAddress;
  valid_until?: string;
}

export interface RefundDetails {
  amount: number;
  currency: string;
  state: string;
  created: number;
}

export interface PaymentStatusDetails {
  outcome: 'success' | 'failure';
  code?: string | null;
  decline_code?: string | null;
  amount: number;
  currency: string;
  created?: number | null;
  refund_details?: RefundDetails | null;
}

export type SpendRequestBufferSource = 'automatic' | 'manually_set';

export interface SpendRequest {
  id: string;
  merchant_name?: string;
  merchant_url?: string;
  context?: string;
  amount?: number;
  /**
   * Effective buffer on top of `amount`, in minor units. The spending ceiling is
   * amount + buffer_amount. Null or absent when the API does not return one.
   */
  buffer_amount?: number | null;
  /** Whether Link chose the buffer (`automatic`) or the caller set it (`manually_set`). */
  buffer_source?: SpendRequestBufferSource | null;
  currency?: string;
  line_items?: LineItem[];
  totals?: Total[];
  payment_method?: string;
  payment_details?: string;
  credential_type?: CredentialType;
  network_id?: string;
  card_brand?: string;
  card_last4?: string;
  status: SpendRequestStatus;
  approval_url?: string;
  card?: Card;
  shared_payment_token?: SharedPaymentToken | null;
  link_pay_token?: string;
  payment_status_details?: PaymentStatusDetails | null;
  status_details?: SpendRequestStatusDetails | null;
  link_transaction_id?: string;
  activity_url?: string;
  metadata?: Record<string, string>;
  /** Request expiry as an ISO 8601 timestamp ending in Z (UTC). */
  expires_at?: string | null;
  recurring?: SpendRequestRecurring | null;
  created_at: string;
  updated_at: string;
}

export interface RequestApprovalResponse {
  id: string;
  approval_url: string;
}

export interface CardDetails {
  brand: string;
  last4: string;
}

export interface BankAccountDetails {
  last4: string;
  bank_name?: string | null;
}

export interface PaymentMethodBalanceDetails {
  available_balance?: {
    amount: number;
    currency: string;
  };
}

export type AgentWalletVerificationStatus =
  | 'not_required'
  | 'ssn_verification'
  | 'credit_file_match_ca'
  | 'rfc_verification_mx'
  | 'identity_verification'
  | 'doc_upload_ca'
  | 'pending'
  | 'contact_support'
  | 'complete';

export interface AgentWalletSpendLimits {
  per_transaction: {
    limit: number | null;
  };
  daily: {
    limit: number | null;
    used: number;
    remaining: number | null;
  };
  thirty_day: {
    limit: number | null;
    used: number;
    remaining: number | null;
  };
}

export interface AgentWalletVerificationRequirement {
  status: AgentWalletVerificationStatus;
  action_url: string | null;
}

export interface UserInfoAddress {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
}

export interface UserInfo {
  /** Stable Link user ID, when returned by the API. Never infer it from email. */
  id?: string;
  email?: string | null;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  address?: UserInfoAddress | null;
  eligible_for_balance?: boolean;
  default_spend_request_currency?: string;
  agent_wallet_spend_limits?: AgentWalletSpendLimits;
  agent_wallet_verification_requirement?: AgentWalletVerificationRequirement;
}

/** Known actions, while remaining forward-compatible with new API values. */
export type ApprovalPolicyAction =
  | 'spend_request_create'
  | (string & Record<never, never>);

export interface ApprovalPolicyAmount {
  amount: number;
  currency: string;
}

export interface ApprovalPolicyLimits {
  per_purchase: ApprovalPolicyAmount;
}

export interface ApprovalPolicyRule {
  action: ApprovalPolicyAction;
  limits: ApprovalPolicyLimits;
  allowed_payment_methods?: string[];
}

export interface ApprovalPolicy {
  rules: ApprovalPolicyRule[];
}

export interface ProductCapability {
  eligible: boolean;
  ineligibility_reasons: string[];
}

export interface PaymentMethod {
  id: string;
  type: string;
  is_default: boolean;
  name: string;
  nickname?: string;
  card_details?: CardDetails | null;
  bank_account_details?: BankAccountDetails | null;
  balance_details?: PaymentMethodBalanceDetails | null;
  capabilities?: Record<string, ProductCapability> | null;
}

export interface ShippingAddress {
  name: string | null;
  line_1: string | null;
  line_2: string | null;
  locality: string | null;
  dependent_locality: string | null;
  administrative_area: string | null;
  postal_code: string | null;
  sorting_code: string | null;
  country_code: string | null;
}

export interface ShippingAddressRecord {
  id: string;
  is_default: boolean;
  nickname: string | null;
  address: ShippingAddress | null;
}

export type TransactionOrigin = 'link' | 'external_connection';

/** Activity values known to this SDK; future server values remain valid. */
export const INVESTMENT_TRANSACTION_TYPES = [
  'buy',
  'sell',
  'dividend',
  'interest',
  'fee',
  'transfer',
  'contribution',
  'withdrawal',
  'split',
  'cash',
  'cancel',
  'other',
] as const;
export type InvestmentTransactionType =
  | (typeof INVESTMENT_TRANSACTION_TYPES)[number]
  | (string & Record<never, never>);

export interface InvestmentDetails {
  type?: InvestmentTransactionType | null;
  /** Decimal quantity text is preserved without numeric conversion. */
  quantity_decimal?: string | null;
  unit_price?: number | null;
  fees?: number | null;
  [key: string]: unknown;
}

export interface Transaction {
  id: string;
  source_id: string | null;
  amount: number;
  currency: string;
  created_date: string;
  description: string;
  origin: TransactionOrigin;
  category: string | null;
  status: string;
  investment_details?: InvestmentDetails | null;
}

export interface TransactionsPage {
  data: Transaction[];
  has_more?: boolean;
  [key: string]: unknown;
}

export interface InsightAuthorizationRemediation {
  scope?: string[];
  authorization_details?: Array<{ type: string; actions: string[] }>;
}

export interface AvailableInsightType {
  id: string;
  description: string;
  authorization_remediation?: InsightAuthorizationRemediation | null;
  [key: string]: unknown;
}

export interface AvailableInsightTypesPage {
  data: AvailableInsightType[];
  has_more: boolean;
  [key: string]: unknown;
}

export interface InsightEntry {
  label: string;
  /** Value payloads are tagged by `type`; preserve future payloads unchanged. */
  value: unknown;
  [key: string]: unknown;
}

export interface Insight {
  id: string;
  description: string;
  status: string;
  as_of?: number | null;
  data?: InsightEntry[] | null;
  error_code?: string | null;
  error_message?: string | null;
  authorization_remediation?: InsightAuthorizationRemediation | null;
  [key: string]: unknown;
}

export interface InsightsPage {
  data: Insight[];
  has_more: boolean;
  [key: string]: unknown;
}

/** Account categories, separate from source transport types such as bank_account. */
export const SOURCE_CATEGORIES = [
  'cash',
  'credit',
  'investment',
  'other',
] as const;
export type SourceCategory =
  | (typeof SOURCE_CATEGORIES)[number]
  | (string & Record<never, never>);

/** Account subcategories, independent of a source's payment or connection type. */
export const SOURCE_SUBCATEGORIES = [
  'checking',
  'savings',
  'mortgage',
  'line_of_credit',
  'credit_card',
  'brokerage',
  'trust',
  'retirement',
  'pension',
  'cd',
  'crypto',
  'hsa',
  'employee_stock',
  '401a',
  '401k',
  '403b',
  '529',
  'ira',
  'roth',
  'sarsep',
  'ugma',
  'utma',
  'other',
] as const;
export type SourceSubcategory =
  | (typeof SOURCE_SUBCATEGORIES)[number]
  | (string & Record<never, never>);

export interface Source {
  category?: SourceCategory | null;
  subcategory?: SourceSubcategory | null;
  id?: string | null;
  name?: string | null;
  type?: string | null;
  capabilities?: Record<string, unknown> | null;
  external_connection?: Record<string, unknown> | null;
  granted_actions?: string[] | null;
  bank_account?: Record<string, unknown> | null;
  card?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface SourcesPage {
  data: Source[];
  has_more?: boolean;
  [key: string]: unknown;
}

export interface CashBalance {
  available: Record<string, number>;
}

export interface CreditBalance {
  used: Record<string, number> | null;
}

export interface InvestmentBalance {
  available_cash?: Record<string, number> | null;
  margin?: Record<string, number> | null;
  [key: string]: unknown;
}

export const BALANCE_TYPES = ['cash', 'credit', 'investment'] as const;
export type BalanceType =
  | (typeof BALANCE_TYPES)[number]
  | (string & Record<never, never>);

export interface Balance {
  source_id: string;
  type: BalanceType;
  cash?: CashBalance | null;
  credit?: CreditBalance | null;
  investment?: InvestmentBalance | null;
  current: number;
  currency: string;
  as_of: string;
  [key: string]: unknown;
}

export interface BalancesPage {
  data: Balance[];
  has_more?: boolean;
  [key: string]: unknown;
}

/** Position direction, distinct from the security's asset type. */
export const HOLDING_POSITION_TYPES = ['long', 'short'] as const;
export type HoldingPositionType =
  | (typeof HOLDING_POSITION_TYPES)[number]
  | (string & Record<never, never>);

/** Link security types; crypto uses Link's wire name rather than cryptocurrency. */
export const HOLDING_TYPES = [
  'stock',
  'mutual_fund',
  'bond',
  'option',
  'cd',
  'annuity',
  'crypto',
  'other',
] as const;
export type HoldingType =
  | (typeof HOLDING_TYPES)[number]
  | (string & Record<never, never>);

export interface Holding {
  id: string;
  source_id: string;
  description: string | null;
  security_name: string | null;
  total_market_value: Record<string, number>;
  quantity: number;
  as_of_date: string | null;
  position_type: HoldingPositionType;
  type: HoldingType;
  ticker_symbol?: string | null;
  [key: string]: unknown;
}

export interface HoldingsPage {
  data: Holding[];
  has_more: boolean;
  [key: string]: unknown;
}

export interface TaxLot {
  id: string;
  purchased_date: string;
  cost_basis: number | null;
  quantity: number;
  [key: string]: unknown;
}

export interface TaxLotsPage {
  data: TaxLot[];
  has_more: boolean;
  [key: string]: unknown;
}

export interface WebBotAuthBlock {
  signature: string;
  signature_input: string;
  signature_agent: string;
  authority: string;
  expires_at: string;
}

/**
 * A single purchasable variant nested under a `UcpProduct`. Real catalog
 * search responses group results by product and put the fields needed to
 * check out (`profile_id`, `merchant_sku`, `price`) on each variant rather
 * than on the parent product.
 */
export interface UcpProductVariant {
  merchant_sku?: string;
  profile_id?: string;
  merchant_name?: string;
  price?: { amount?: number; currency?: string };
  availability?: { status?: string };
  title?: string;
  [key: string]: unknown;
}

/**
 * A product returned by UCP catalog search, mirroring the upstream
 * `CatalogSearchProduct` (real fields are `sku` and `title`, and every product
 * carries a `profile_id` used to create a checkout). The api.link.com contract
 * keeps the resource loose, so fields beyond these are passed through verbatim
 * via the index signature. `sku_id`/`name` are accepted as aliases.
 *
 * In practice, responses are grouped by product with the checkout-relevant
 * fields (`profile_id`, sku, price) nested under `variants` instead of on the
 * product itself — see `UcpProductVariant`.
 */
export interface UcpProduct {
  sku?: string;
  title?: string;
  profile_id?: string;
  merchant_name?: string;
  brand?: string;
  price?: number;
  sale_price?: number;
  currency?: string;
  availability?: string;
  product_category?: string;
  condition?: string;
  color?: string;
  size?: string;
  material?: string;
  gender?: string;
  review_count?: number;
  review_rating?: number;
  image_link?: string;
  link?: string;
  item_group_id?: string;
  item_group_title?: string;
  variants?: UcpProductVariant[];
  first_variant_price?: { amount?: number; currency?: string };
  /** Legacy/alias fields from the checkout PR's demo shape. */
  sku_id?: string;
  name?: string;
  [key: string]: unknown;
}

export interface UcpSearchResult {
  data: UcpProduct[];
  total_count?: number | null;
  has_more?: boolean | null;
  took_ms?: number | null;
  facets?: Record<string, unknown> | null;
  suggestions?: unknown;
  [key: string]: unknown;
}

export type UcpCheckoutStatus =
  | 'incomplete'
  | 'requires_escalation'
  | 'ready_for_complete'
  | 'complete_in_progress'
  | 'completed'
  | 'canceled';

/**
 * A UCP checkout session. The response, including capability metadata, messages,
 * totals, and fulfillment choices, is preserved as returned by the seller.
 * Spend-request objects are excluded from checkout responses.
 */
export interface UcpCheckout {
  id: string;
  status?: UcpCheckoutStatus | null;
  currency?: string | null;
  totals?: Array<{ type: string; amount: number; display_text?: string }>;
  line_items?: Array<{
    id?: string;
    item: { id: string; title?: string; [key: string]: unknown };
    quantity: number;
    totals?: Array<{ type: string; amount: number }>;
    [key: string]: unknown;
  }>;
  buyer?: UcpBuyer | null;
  fulfillment?: Record<string, unknown> | null;
  ucp?: Record<string, unknown>;
  messages?: unknown[];
  links?: Array<{ type: string; url: string; title?: string | null }>;
  payment?: Record<string, unknown>;
  order?: { id: string; permalink_url?: string } | null;
  /** RFC 3339 timestamp. */
  expires_at?: string | null;
  continue_url?: string | null;
  [key: string]: unknown;
}
