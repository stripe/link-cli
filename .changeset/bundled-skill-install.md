---
'@stripe/link-cli': patch
---

Install and refresh bundled release-local agent skills and generated command-reference skills through the CLI's built-in installer instead of downloading an external installer and skills from the repository. Preserve installation opt-outs and report nonfatal installation failures on subsequent CLI runs until `link-cli skills add` succeeds.
