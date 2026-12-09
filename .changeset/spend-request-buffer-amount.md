---
'@stripe/link-cli': minor
'@stripe/link-sdk': minor
---

Add experimental spend request buffers for tips and price changes.

- Add `--buffer-amount` to `spend-request create` and `spend-request update`, and show the buffer in interactive output.
- Add `buffer_amount` to create and update params, and `buffer_amount` and `buffer_source` to spend request responses, in the TypeScript, Go, and Python SDKs.
- The API accepts `buffer_amount` only when it is enabled for the account.
