---
'@stripe/link-cli': patch
---

`auth login` no longer revokes the existing session before a new login succeeds (#621).

- When Link rejects the stored session (`invalid_grant` or `invalid_token`), `auth login` clears the local credentials without revoking them and starts a new login.
- When the session can't be checked (network error, 5xx, 429, or another error), `auth login` exits with `AUTH_REFRESH_FAILED` and leaves the stored credentials unchanged.
