export { default, Link } from './client.js';
export type { LinkOptions, LinkSdkLogger } from './config.js';
export {
  getApiErrorDetails,
  LinkApiError,
  type LinkApiErrorDetails,
  LinkConfigurationError,
  LinkResponseError,
  LinkSdkError,
  LinkTransportError,
} from './errors.js';
export { ApprovalPolicyResource } from './resources/approval-policy.js';
export * from './resources/attestations.js';
export { BaseResource } from './resources/base.js';
export {
  holderJwksEqual,
  holderJwkThumbprint,
  parseHolderPublicJwk,
} from './resources/holder-jwk.js';
export { HoldingsResource } from './resources/holdings.js';
export { InsightsResource } from './resources/insights.js';
export * from './resources/interfaces.js';
export { decodeMppChallenges } from './resources/mpp.js';
export { getDuplicateSpendRequest } from './resources/spend-request.js';
export { TaxLotsResource } from './resources/tax-lots.js';
export * from './types/index.js';
