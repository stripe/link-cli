---
'@stripe/link-cli': patch
'@stripe/link-sdk': patch
---

Use mppx's `Challenge.isSamePayment`, `stripe.charge({ spt })` and `requireHttps` for MPP payments instead of local copies.
