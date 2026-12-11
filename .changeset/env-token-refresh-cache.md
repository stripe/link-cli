---
'@stripe/link-cli': patch
---

Keep the refreshed access token when authenticating with `LINK_ACCESS_TOKEN` and `LINK_REFRESH_TOKEN`, so later requests don't refresh again and rotated refresh tokens keep working.
