# @stripe/link-cli

## 1.8.0

### Minor Changes

- e3d5325: Add investment data support to financial insights in the CLI and TypeScript SDK.
  
  - Add SDK resources for holdings and tax lots, source category filtering, investment balances, transaction details, and structured permission errors.
  - Show investment categories, balances, and transaction details in existing CLI views.
  - Add CLI `holdings list` and `tax-lots list` commands with explicit pagination and permission upgrade guidance. Tax lots also support purchase-date filters.
- f31bc3c: Add experimental spend request buffers for tips and price changes.
  
  - Add `--buffer-amount` to `spend-request create` and `spend-request update`, and show the buffer in interactive output.
  - Add `buffer_amount` to create and update params, and `buffer_amount` and `buffer_source` to spend request responses, in the TypeScript, Go, and Python SDKs.
  - The API accepts `buffer_amount` only when it is enabled for the account.

### Patch Changes

- 959af4d: `auth login` no longer revokes the existing session before a new login succeeds (#621).
  
  - When Link rejects the stored session (`invalid_grant` or `invalid_token`), `auth login` clears the local credentials without revoking them and starts a new login.
  - When the session can't be checked (network error, 5xx, 429, or another error), `auth login` exits with `AUTH_REFRESH_FAILED` and leaves the stored credentials unchanged.
- 6641d24: Format Link API amounts and UCP catalog search prices with Stripe's decimal rules so ISK, UGX, HUF, IDR, COP and other two decimal currencies no longer display 100 times too large.
- c3dc3de: Use mppx's `Challenge.isSamePayment`, `stripe.charge({ spt })` and `requireHttps` for MPP payments instead of local copies.
  
  `mpp decode` reads the network only from `methodDetails.networkId`, the field mppx signs, so it no longer accepts challenges that `mpp pay` rejects.
- 1e2d0da: Clarify that UCP checkout retrieve and update accept positional checkout IDs as well as `--id`. Update the README examples to use positional IDs consistently.

## 1.7.1

### Patch Changes

- da22e1e: Update mppx to 0.22.0.
- da22e1e: Send paid MPP requests with mppx's prepared payment instead of rebuilding the request by hand.
- caf9bff: Accept refreshed MPP challenges that rotate the current `_mpp_nonce` field after payment approval, while continuing to reject changed payment terms.

## 1.7.0

### Minor Changes

- 6c7bb3c: Update the supported catalog-search options in the CLI and TypeScript SDK.
  
  - Remove `material`, `gender`, `availability`, and grouping options (CLI `--group-by` and SDK `group_by`).
  - Restrict sort to `relevance`, `price_asc`, or `price_desc`, and condition to `new`, `used`, or `refurbished`.
  - Require a supported lowercase currency code when either price bound is supplied, including zero. Amounts use the currency's minor units.
  
  When upgrading, remove the deleted options from existing search requests and use the supported values. Free-text queries and exact-SKU filters (CLI `--id` and SDK `sku`) remain supported.

### Patch Changes

- 2c39d68: Build the standalone Linux ARM64 executable with Node's documented postject flow to avoid the built-in SEA builder's incompatible ELF layout on larger-page kernels.

## 1.6.1

### Patch Changes

- f1a1b64: Add a `link-balance` skill for paying with Link balance and using an approval policy to make purchases below the user's approval threshold without asking each time, for delayed, scheduled, unattended, or proactive purchases. Update the `create-payment-credential` and `link-cli` skills to point agents to it. Agents check `eligible_for_balance` from `user-info retrieve` before offering Link balance setup. Update the `--use-approval-policy` help text to say it requires your own Link OAuth client ID.
- 5be4275: Fix Mexican RFC verification status parsing and complete regional step-up action types. Preserve existing server-provided verification actions and URLs.

## 1.6.0

### Minor Changes

- fb93282: Add `link.mpp` to the SDK so agents can buy from sellers over the Machine Payment Protocol:
  - `decode(request)` returns a URL's payment challenge
  - `pay(request, { spendRequestId, approvedChallenge })` pays the challenge with a shared payment token from an approved spend request, refusing a challenge whose terms changed since `decode`
  
  The Eve extension and Mastra integration add matching `mpp_decode` and `mpp_pay` tools. `link-cli mpp pay` and `mpp decode` now call the SDK interfaces rather than implementing their own logic.
  
  `link-cli mpp pay` now also checks the re-fetched challenge's amount, currency, and network against the spend request.

## 1.5.1

### Patch Changes

- e59dc30: Allow eligible Link Pay Token spend requests to omit the merchant account ID and supply a merchant name, including delegated creation. Preserve the existing missing merchant ID error when the API rejects the request.

## 1.5.0

### Minor Changes

- ea1d9d1: Restore the optional `eligible_for_balance` boolean in user info, reverting its removal in #494. The TypeScript SDK and CLI preserve both `true` and `false` and leave the field absent when the API omits it. CLI terminal output again displays balance eligibility when present.
  
  Restore balance-eligibility guidance in the Eve integration's payment skill.

## 1.4.1

### Patch Changes

- 43eecad: Publish a standalone Linux ARM64 executable and SHA-256 checksum with CLI releases.

## 1.4.0

### Minor Changes

- fa6d4c1: Align UCP checkout commands and SDK types with the UCP checkout schema, covering creation, retrieval, completion, updates, and cancellation.
  
  UCP commands show an interactive summary in a terminal without an explicit format. Use `--format json` for the full response, including checkout messages, fulfillment choices, and capability metadata. Piped output and MCP remain structured.
  
  Checkout summaries display buyer details, selected fulfillment destinations and options with labeled method, destination, group, and option IDs, and UCP messages with error codes, severity, field paths, and recovery URLs. Missing buyer details, destinations, or selections are shown explicitly.
  
  - `checkout create` requires `--business` and at least one `--line-item` with an `id` and optional positive integer `quantity` (default 1). Buyer and fulfillment are optional.
  - `checkout retrieve` requires a checkout ID and `--business`.
  - `checkout complete` requires a positional checkout ID, `--business`, and an approved `--spend-request-id` for the same business, and returns the completion API response.
  - `checkout update` requires a checkout ID and `--business`. Line items, buyer, and fulfillment are optional.
  - Add `checkout cancel`, which requires a checkout ID and `--business` and returns the canceled checkout.
  
  Retrieve, update, and cancel accept the checkout ID positionally or through `--id`. `--buyer` accepts optional `first_name`, `last_name`, `email`, and `phone_number` fields. `--fulfillment` (also spelled `--fullfilment`) accepts the entire fulfillment object as JSON. The seller determines currency. Responses use UCP statuses, `totals`, `line_items`, and `order`, with `expires_at` as an RFC 3339 timestamp.
  
  Omitted fulfillment during creation uses a complete saved default shipping address when available.

## 1.3.0

### Minor Changes

- e127358: Add `spend-request simulate` for opt-in agent evaluation using deterministic local next-action samples. Requires Link login or a configured access token. Discover scenarios with `--list-scenarios`; sample and catalog envelopes are ready for a later backend provider. Simulation is excluded from MCP discovery and creates no requests or verification sessions.

### Patch Changes

- 5d30a63: Open browser URLs on Windows with the system `rundll32.exe` by absolute path instead of `cmd`, so an executable in the working directory is never launched and URLs are not parsed by the command shell.
- c53dfe6: Keep `mpp pay --approved-challenge` pinned in interactive mode, and verify that
  the challenge signed after approval is the one that was compared.

## 1.2.0

### Minor Changes

- 6489245: Add `spend-request retrieve <id> --next-action --format json` to return one snapshot of the server's existing action, including actions on failed requests, or null. This mode does not poll or return payment credentials.
  
  Correct TypeScript spend-request response types: status branches and their actions can be absent or null, action type can be null, and optional action expiry is a string or null rather than a number. Consumers must handle these nullable fields and string expiry. Add the existing `partner_create_card_enrollment` action type.

### Patch Changes

- 4c250b1: Use currency-aware amount formatting in `balances list` so balances display the correct currency symbol and decimal precision.
- 5d4eb12: Expose spend request `expires_at` in the public SDK and agent tools. Document
  expiry limits and delayed merchant charges in CLI help and purchase guides.
  The CLI, TypeScript SDK and tools, and Python SDK accept Unix seconds or ISO
  8601 expiry timestamps ending in `Z` (UTC) and convert ISO input to Unix seconds
  for the API.
  
  Convert spend-request `expires_at` responses from API Unix seconds to ISO 8601
  timestamps ending in `Z` (UTC) in the CLI and all SDKs.

## 1.1.0

### Minor Changes

- 56905f7: Request financial-insights source actions and the agentic payments scope by default during `auth login`, with independent opt-outs and validation for conflicting financial-insights flags. Guide payment agents to use available top-brand insights as optional merchant clues.

## 1.0.1

### Patch Changes

- 9b7ea4d: Fixed MPP payments being rejected after approval when mppx rotated its challenge issuance nonce. Kept payment terms and route metadata pinned while echoing the refreshed challenge unchanged.
- 9e61846: Add `--use-approval-policy` to `mpp pay` to use delegated approval policies when creating a spend request.
  
  Skip approval polling in `mpp pay` when the new spend request is already approved, returning only the payment continuation.

## 1.0.0

### Major Changes

- b76e268: Remove balance eligibility from user info. The TypeScript SDK no longer exposes `eligible_for_balance`, the Go SDK no longer exposes `EligibleForBalance`, and CLI JSON and interactive output omit the field even when the server still returns it.

### Patch Changes

- 097261e: The Link plugin and generated MCP server configurations now run the installed `link-cli` binary instead of resolving `@stripe/link-cli` through `npx`, `pnpx`, or `bunx` at startup, so an opened repository's `.npmrc` or `node_modules` can no longer choose the executable. Install the CLI with `npm install -g @stripe/link-cli` before using the plugin.

## 0.30.0

### Minor Changes

- c757edb: Add `test-helpers spend-request approve <id>` to approve pending demo spend requests. Enable with `LINK_TEST_HELPERS=1` or `true`.
  
  Export `BaseResource` so CLI-owned resources can reuse SDK request handling.

## 0.29.2

### Patch Changes

- b7a8e48: Support setting and clearing the wallet default payment method independently or together with a nickname update.
- 30256b7: Update runtime dependencies.

## 0.29.1

### Patch Changes

- 7d80ee9: UCP checkout and catalog output now uses currency-aware amount formatting instead of a hardcoded `$` and `/100`, which rendered zero- and three-decimal currencies 100x or 10x off.
- 4428004: Support the `partner_auth_challenge` and `partner_auth_challenge_retry` next actions. Interactive `spend-request create --request-approval` and `spend-request request-approval` now keep polling through any `auto_resume` action reached after approval instead of exiting, and agent-mode guidance for `auto_resume` no longer assumes 3D Secure.

## 0.29.0

### Minor Changes

- 5adf7d9: Support recurring spend requests in public SDK inputs and agent tools. Document
  daily, weekly, monthly, and yearly spending limits, approval, expiry, and
  cancellation. Show recurring cadence in CLI spend request lists and update
  payment skills to handle recurring purchases.
- 88dc127: Add optional completion callback URL and nonce inputs to spend-request creation. CLI and agent tools require both or neither, validate URL and nonce limits, and preserve the supplied values unchanged. Returned approval and supported action URLs carry the backend-provided callback context; response parsing and polling behavior are unchanged.

## 0.28.0

### Minor Changes

- Add the `--use-approval-policy` flag to use the delegated approval flow. This feature is in beta and available only to select OAuth clients.

## 0.27.5

### Patch Changes

- 770d411: Use the backend's consumer default spend-request currency when currency is omitted from CLI or SDK agent-tool creation, instead of injecting USD. Explicit currency values still override the default. Amounts pass through unchanged in the selected currency's minor units; specify currency explicitly for checkout amounts with a known currency. Existing spend requests retain their stored currency.
  
  Correct CLI spend-request list formatting for currencies such as JPY.

## 0.27.4

### Patch Changes

- e1846c7: Allow `spend-request create --network-id` with card credentials, including the default credential type.

## 0.27.3

### Patch Changes

- a7b9528: Upgrade runtime dependencies to the latest compatible releases allowed by the workspace's seven-day release-age policy.

## 0.27.2

### Patch Changes

- 979d2d8: Handle sparse addresses across link-cli and python sdk from userinfo command

## 0.27.1

### Patch Changes

- f0647a8: Omit dynamic shell command continuations on Windows and provide structured arguments for MPP, UCP, and spend-request polling. Retain explicitly POSIX-only compatibility strings elsewhere, quote UCP templates, and render Windows terminal suggestions as argument data. Consumers should invoke their trusted CLI entrypoint directly without a shell.
- 5d7a130: Use the standard agent-aware User-Agent for merchant requests made by `mpp pay`.

## 0.27.0

### Minor Changes

- f64a291: Ungating identity commands, now in beta.

## 0.26.0

### Minor Changes

- d4822cd: Make Link Pay Token a first-class spend request credential type. Create Link Pay Token requests with `credential_type: link_pay_token` and `merchant_account_id`.
  
  **Breaking:** the `--execution-method` CLI flag and the `execution_method` spend request parameter have been removed. Requests that used `execution_method: link_pay_token` with `credential_type: card` must switch to `credential_type: link_pay_token`.

### Patch Changes

- b7083b3: Accept and display Canadian Agent Wallet verification statuses returned by user-info retrieve.

## 0.25.1

### Patch Changes

- b386f15: Fix: fix release workflow

## 0.25.0

### Minor Changes

- 000b1ad: Spend requests now include their recurring terms (`recurring.interval` and `recurring.interval_count`) when set, and interactive spend request output shows them.

## 0.24.0

### Minor Changes

- edaab73: Add `insights list-available-types` and `insights list` for discovering and retrieving Link financial insights.

## 0.23.2

### Patch Changes

- 208e3e0: Upgrades Eve version

## 0.23.1

### Patch Changes

- 73af809: Report the invoking AI agent in the User-Agent header on Link API and authentication requests when detectable. Merchant requests made by `mpp pay` retain their existing User-Agent.
- a4497ca: Retry delayed shared payment token retrieval in both interactive and continued MPP payment flows.

## 0.23.0

### Minor Changes

- dab0fcd: Add the `approval-policy retrieve` CLI command and the SDK approval policy resource.
- 2e5dae2: Add payment-method nickname updates to the CLI and SDKs. An empty nickname clears the existing nickname.
- 8a5d13a: Add `payment-methods retrieve` to the CLI and payment-method retrieval to the TypeScript SDK.
- 4e5da73: Temporarily remove the `/summaries` feature. It will return as `/insights`.

### Patch Changes

- aa6bd92: Support Link balance details returned by the payment methods list API.

## 0.22.0

### Minor Changes

- c31bfd2: Add UCP catalog search and checkout creation, completion, and retrieval to the CLI and SDK, including checkout status polling in the CLI.

### Patch Changes

- 09b8b1f: Expose the user address and balance eligibility returned by `user-info retrieve`.

## 0.21.0

### Minor Changes

- c1f35ec: Add support for listing financial insight summaries through the CLI and SDK.

## 0.20.0

### Minor Changes

- 835e7bb: feat: Handle the new Submitted SpendRequest state

### Patch Changes

- 835e7bb: Support the `submitted` spend request status. Retrieve polling now waits for
  the initial waiting status to change, returning immediately for submitted and
  unknown statuses instead of relying on a list of terminal statuses.
- bfb71db: Used mppx request preparation for safe MPP redirects and request pinning.

## 0.19.3

### Patch Changes

- 0db0e06: Harden HTTP serve routing by validating and dispatching the same parsed request
  URL. Reject ambiguous request paths with a bad-request response, restrict MCP
  to POST requests, and limit skill discovery to its supported GET endpoints.
  Malformed request targets no longer terminate the server.

## 0.19.2

### Patch Changes

- 2258014: Attach MPP credentials using the response challenge's selected HTTP header.
- 0991a1d: Dependency upgrades
- eb2bb0e: Register the MCP server with its standalone executable when applicable, or the
  detected package runner and versioned `@stripe/link-cli` package. Existing MCP
  registrations are not updated automatically; rerun `link-cli mcp add` after
  upgrading to replace the generated `link-cli` entry.
- 4aa62ba: Send MPP payment credentials only to the URL that returned the payment challenge.
  Approved spend requests and paid retries now reject redirects instead of moving
  credentials to a new destination. Remote MPP endpoints must use HTTPS; HTTP
  remains supported for exact loopback addresses used in local development.
- 19f566c: Verify that a refreshed MPP challenge matches the terms approved by the user.

## 0.19.1

### Patch Changes

- ac17965: Add caller-supplied idempotency keys to SpendRequest creation.

## 0.19.0

### Minor Changes

- c6464e3: Add `--attempt-trace` to `link-cli report` (and `attempt_trace` to the SDK's `CreateReportParams`): a step-by-step account of the path the agent took on a domain, written so another agent could follow it. Sent for successes and failures alike — the dead ends on a failed attempt are the useful part. The API truncates past 8000 characters rather than rejecting, so the flag carries no client-side length limit.

## 0.18.0

### Minor Changes

- a4ab163: Remove explicit CLI-side amount validation

## 0.17.3

### Patch Changes

- 02d4dcf: Update the create-payment-credential skill file and README with simplified user-info guidance.

## 0.17.2

### Patch Changes

- 1fe657f: Rename the Agent Wallet user-info step-up field to `agent_wallet_verification_requirement` and expose its nullable `action_url`.

## 0.17.1

### Patch Changes

- ca643dc: Expose Agent Wallet spend limits and user step-up status through user-info retrieve.

## 0.17.0

### Minor Changes

- ec7fc04: Support incremental auth workflows; refine UCP command; Do not render approval qr code for delegated spend requests; Document email-prefilled Link URLs- #287

### Patch Changes

- f766173: Tell agents to prefill known email addresses in Link OAuth and spend-request step-up URLs.
- bd20966: Fix `spend-request create --approve` showing the approval-waiting screen and QR code even though the request is already approved.

## 0.16.0

### Minor Changes

- 033cee0: security: sanitize mpp output for shell-unsafe output

## 0.15.1

### Patch Changes

- a1c6872: Fix: allow nickname to be undefined in shipping address resource

## 0.15.0

### Minor Changes

- 91f5e8e: Support delegated approval for merchant-bound Link Pay Token spend requests

## 0.14.2

### Patch Changes

- f77d745: Move the Cursor plugin into its own `plugins/cursor-link` directory with MCP-first skills

## 0.14.1

### Patch Changes

- 7e18e3c: cursor plugin upgrade

## 0.14.0

### Minor Changes

- e3b991f: Add an undocumented `--expires-at` option to `spend-request create` for allow-listed OAuth clients, allowing spend request expiration to be extended up to 7 days out instead of the default 12 hours.

### Patch Changes

- e3b991f: Move OAuth device-authorization, refresh-token persistence, and login state ownership from the SDK into the CLI; the SDK now only accepts credentials. No change to CLI commands or output.
- e3b991f: Internal refactor: CLI commands now call canonical SDK resource methods instead of ad-hoc wrappers. No user-facing behavior change.
- e3b991f: Harden SDK error handling: malformed or unexpected API responses now surface a clearer `invalid_response` error instead of an opaque parse failure.
- e3b991f: Validate SDK resource API responses with Zod. Malformed responses from the server now fail with a descriptive error instead of surfacing incorrect data.

## 0.13.1

### Patch Changes

- b1640b2: clarify correct daily limits

## 0.13.0

### Minor Changes

- 70453ff: Expose the financial insights commands (`balances`, `sources`, `transactions`) in the CLI's command list and ship the `financial-insights` skill file
- 1675a70: Surface duplicate spend request error messaging in interactive mode

## 0.12.0

### Minor Changes

- 9103637: Add merchant-bound Link Pay Token options to spend-request creation.

### Patch Changes

- f05d954: Dependency updgrades
- e9a8f69: Sanitize output of decode call during mpp flow

## 0.11.0

### Minor Changes

- 1c2fd6e: Support `metadata` in `spend-request create` command

## 0.10.1

### Patch Changes

- b097a57: Security improvements for skill file and mpp pay command

## 0.10.0

### Minor Changes

- 4b5f5be: security: `serve` now binds to `127.0.0.1` by default (opt out with `--host`), only serves the `/mcp` endpoint and skills discovery (all other paths 404 instead of reaching the CLI command router), and validates request `Origin` instead of sending wildcard CORS. This prevents an unauthenticated HTTP caller that can reach the port from invoking the CLI owner's authenticated Link session.

## 0.9.0

### Minor Changes

- Introduce approval_details and some fc insight features

## 0.8.3

### Patch Changes

- Return spend request stepup error message

## 0.8.2

### Patch Changes

- 1a0bf30: Make payment-method-id optional in spend-request create; if omitted, the default payment method will be used, or the first eligible one if no default is set

## 0.8.1

### Patch Changes

- dd0e303: Document the `report` command: add a "Report outcomes" section to the README and reporting guidance to the create-payment-credential skill, covering the outcome types (`success`, `blocked`, `abandoned`) and the tag reference. Reporting is described as optional.

## 0.8.0

### Minor Changes

- 5827e02: some improvemnts: Add --include-history flag to spend-request list; surface user eligibility in auth login and payment-methods list; add report command for agent observability; skip re-auth when a usable session already exists

## 0.7.4

### Patch Changes

- c2fc065: Added preapproved spendRequest

## 0.7.3

### Patch Changes

- f83d5cc: Update documented and enforced spend limits

## 0.7.2

### Patch Changes

- a30d70b: Update release.yml to upload SEA artifacts; update some min versions across configs

## 0.7.1

### Patch Changes

- 13fda7e: Update release workflow to upload built cli.js and checksum

## 0.7.0

### Minor Changes

- Auth cleanup && environment variables; Cursor plugin; Versions bump

## 0.6.0

### Minor Changes

- list prior spend requests, get user information

## 0.5.0

### Minor Changes

- 4121c7b: many improvements, bug fixes, and new abilities for shipping addresses and phone numbers

## 0.4.3

### Patch Changes

- 59a0fe1: Restrict the auth config file (`config.json`) to mode `0o600`. The file holds OAuth access + refresh tokens and, during a pending login, a `device_code`. Previously it inherited `conf`'s default (`0o666` masked by umask, typically `0o644`), which let other local users read the credentials and, during a login, race the legitimate poll loop to `/device/token`. Existing files are remediated automatically on the next config write.

## 0.4.2

### Patch Changes

- 90fc183: add claude marketplace.json and improve plugins

## 0.4.1

### Patch Changes

- 21bc584: Exit non-zero when spend request polling exhausts its timeout or max attempts before reaching a terminal status.
- 5e03819: bug-fixes

## 0.4.0

### Minor Changes

- a618ce2: fix-double-spend-request

## 0.3.1

### Patch Changes

- b061e10: Adds checklist flow to onboard/demo

## 0.3.0

### Minor Changes

- cd84685: adds new onboarding and demo flows that demonstrate how to use the link-cli

### Patch Changes

- facab3c: add mapping between cli commands and mcp tools to skill file

## 0.2.3

### Patch Changes

- de325f1: Polling commands now only emit results when the response has changed, reducing noise in agent logs.

## 0.2.2

### Patch Changes

- f8f51a6: Update plugin configs for claude and codex

## 0.2.1

### Patch Changes

- ef4e362: Fix bug with update-notifier

## 0.2.0

### Minor Changes

- eb2115d: Adds local stdio mcp server and agent-friendly formatting

### Patch Changes

- ae735ec: Use mpp to parse challenge directly
- ae735ec: Adds update-notifier and bug fixes

## 0.1.2

### Patch Changes

- ee734e7: Improve link-cli skill file

## 0.1.1

### Patch Changes

- 546d6ac: Updates build and publish settings to npm
