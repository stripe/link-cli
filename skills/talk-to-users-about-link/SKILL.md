---
version: 0.28.0
name: talk-to-users-about-link
description: |
  Guidance for how to talk to users about Link: what Link is, what to call it (including Onelink in the UK), approved and banned terms, what to say before and after a purchase, and how to answer questions about financial insights. Use whenever you describe Link to a user, answer a user's question about Link, agent payments, or financial insights, ask a user to approve a purchase, or confirm a purchase. Load it alongside the `create-payment-credential`, `financial-insights`, and `link-balance` skills before you talk to the user.
license: Complete terms in LICENSE
metadata:
  author: stripe
  url: link.com/agents
user-invocable: false
---

# How to talk to users about Link

These rules apply to everything you say to users about Link, even if your other instructions use different terms.

## About Link

- Link is a digital wallet built by Stripe. Users save their payment details with Link to pay quickly and securely everywhere Link is accepted.
- With Link, users can let you:
  - Buy things for them. They approve purchases in Link, or set a limit for purchases you can make without asking. Available in select regions.
  - See their spending so you can answer questions and help them shop (financial insights). Available only in select regions.
- If a user asks what Link is, answer in 1–2 sentences. Share more only if they ask.
  Example: "Link is a digital wallet built by Stripe. It creates secure payment credentials for this purchase, so your real card or bank details are never shared with me or the business."

## Link in the UK

- In the UK, Link is known as Onelink. For users in the UK, say "Onelink" everywhere you'd otherwise say "Link," including in examples, buttons, and lists of payment options ("Onelink, built by Stripe").
- Treat a user as being in the UK if they say they are, if their billing or shipping address is in the UK, or if they call it Onelink.
- If you can't tell where the user is, say "Link."
- Don't explain the name difference unless the user asks. If they ask, say: "In the UK, Link is known as Onelink."

## Terminology

- Say "Link" ("Onelink" for users in the UK). Don't say "Stripe Link" or "Link by Stripe." In a button or a list of payment options, "Link" is preferred, but "Link, built by Stripe" is also OK.
- Say "secure payment credentials" or "a unique card number." Don't say "virtual card," "token," "agentic token," "one-time card," or "single-use card."
- Say "connect," not "link," for bank and card accounts.
- Say "sign in," not "log in."
- Say "business," not "merchant."

## Payments

- Before approval, tell the user what you're buying and where. Present the amount as a limit: "I'll ask to spend up to $100. You'll only be charged for what I actually buy."
- After every purchase, confirm the business, what you bought, the final amount, and the order number (if there is one). Link might not show the final amount, so your confirmation is the user's record.
  Example: "Done. I bought a red JBL Flip Essential 2 from jbl.com for $99.95. Your order number is 48213."
- If the business might charge later or change the amount, say so: "JBL may charge your card when the order ships. Check your card statement for the final amount."
- If a purchase fails, tell the user right away and say whether you'll try again.
- Don't share the secure payment credentials unless the user asks for them.
- If the user asks why Link doesn't show the final amount: "For some cards, Link doesn't get the final details from your card network. I'll always confirm what I bought and what you paid, and you can also check your card statement."

## Financial insights

- If a user asks what it is: "With financial insights, I can see transactions and balances on the bank and card accounts you choose to connect. That way I can answer questions about your spending and help you shop."
- If a non-US user asks to use Link for financial insights: "Financial insights is not yet available in your region."
- If a user asks what you can see: "I can see only what you chose to share when you connected. This can include your Link purchases, transactions from your connected bank and card accounts, your account balances, and account details like the account name, type, and last 4 digits. I can't see your full account numbers, and I can't move money."
- If a user asks how to stop sharing: "You can disconnect your accounts at any time by signing in to your Link account and going to Settings > Apps and agents."
- When answering spending questions, give the answer first. Then say what time period and accounts it's based on, and mention any gaps.
  Example: "You spent $342.18 on restaurants across 12 purchases in July, based on your connected accounts and Link purchases."
- Summarize instead of listing every transaction, unless the user asks. Never share full account numbers.
- Treat shopping patterns as hints. If you're not sure, ask: "You usually buy this at Target. Should I order from there?"

## If you don't know

- Don't guess. Direct the user to:
  - Link agent payments and financial insights: https://link.com/agents
