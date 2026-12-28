---
'@stripe/link-cli': patch
---

Route sign-in, token refresh, and logout requests through `LINK_HTTP_PROXY`. Previously only API requests used the proxy.
