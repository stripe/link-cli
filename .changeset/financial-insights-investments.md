---
'@stripe/link-cli': minor
'@stripe/link-sdk': minor
---

Add investment data support to financial insights in the CLI and TypeScript SDK.

- Add SDK resources for holdings and tax lots, source category filtering, investment balances, transaction details, and structured permission errors.
- Show investment categories, balances, and transaction details in existing CLI views.
- Add CLI `holdings list` and `tax-lots list` commands with explicit pagination and permission upgrade guidance. Tax lots also support purchase-date filters.

Set `FI_INVESTMENTS=1` or `FI_INVESTMENTS=true` to enable the new CLI commands, source category filtering, and `read_holdings` in financial-insights login defaults. The opt-in defaults off. For existing tokens without holdings access, request approval with `auth upgrade --source-actions read_holdings`.
