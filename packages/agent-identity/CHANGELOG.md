# @stripe/agent-identity

## 0.3.1

### Patch Changes

- faf1712: Refetch the credential JWKS when no cached key verifies an identity presentation, so credentials signed after Link rotates its signing key verify immediately instead of failing with `issuer JWT signature does not verify` until the one-hour cache expires. The refetch runs at most once every 30 seconds per JWKS URI, concurrent requests share one fetch, and a failed refetch keeps the cached keys. `CredentialFixture.create()` accepts a `kid` option for minting credentials under a rotated key.

## 0.3.0

### Minor Changes

- 443880e: Expose `emailVerifiedAt` and `phoneVerifiedAt` on successful claims results when a credential discloses `email_verified_at` or `phone_verified_at`, and advertise both claims in `LinkFixture`.

## 0.2.2

### Patch Changes

- 49af9cc: Direct attestation recovery guidance to Link Agent Wallet setup and specify v0.27.0 or later. Document the wallet version check, upgrade command, and identity skill for agents answering attestation and claims challenges.

## 0.2.1

### Patch Changes

- 2049957: Exclude source files, examples, and tests from the npm package, and link to the repository guides from the README.
