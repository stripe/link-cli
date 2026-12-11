---
'@stripe/link-cli': patch
'@stripe/link-sdk': patch
---

Use mppx's `Challenge.isSamePayment`, `stripe.charge({ spt })` and `requireHttps` for MPP payments instead of local copies.

`mpp decode` reads the network only from `methodDetails.networkId`, the field mppx signs, so it no longer accepts challenges that `mpp pay` rejects.
