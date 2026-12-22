---
'@stripe/link-cli': minor
'@stripe/link-sdk': minor
---

Add investment data support to financial insights in the CLI and TypeScript SDK.

- Add SDK resources for holdings and tax lots, source category filtering, investment balances, transaction details, and structured permission errors.
- Show investment categories, balances, and transaction details in existing CLI views.
- Add CLI `holdings list` and `tax-lots list` commands with explicit pagination and permission upgrade guidance. Tax lots also support purchase-date filters.
- Make holdings, tax lots, and source category filters available without `FI_INVESTMENTS`.
- Request `read_holdings` with the other four actions on new CLI logins. Existing connections still require approval for added access.
