---
'@stripe/link-cli': patch
'@stripe/link-sdk': patch
---

Accept refreshed MPP challenges that rotate the current `_mpp_nonce` field after payment approval, while continuing to reject changed payment terms.
