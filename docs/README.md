# Documentation index

Pages for developers who send RCS cards and carousels with automatic SMS fallback on the Sent API. Start with the first question page, or open the README at the root of the repo.

## Questions

- [How do I send an RCS card?](how-do-i-send-an-rcs-card.md) Define, validate, publish, wait for approval and send, and what the recipient sees.
- [How do I fall back to SMS when RCS is not available?](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md) Leave `channel` out, read the SMS text, and follow a reroute.
- [How do I build a carousel?](how-do-i-build-a-carousel.md) Two to ten cards composed into one text with numbered cards and chips.
- [How do I handle suggested replies?](how-do-i-handle-suggested-replies.md) Chip taps, typed reply words, the STOP chip and reserved keywords.
- [How do I check whether a number can receive RCS?](how-do-i-check-whether-a-number-can-receive-rcs.md) The contact channels of one recipient and the predicted route.
- [How do I see whether my account has an RCS agent?](how-do-i-see-whether-my-account-has-an-rcs-agent.md) `GET /v3/channels`, the statuses and the reason codes.
- [How do I find out what an RCS message costs?](how-do-i-find-out-what-an-rcs-message-costs.md) Where Sent reports a price and how this repo stores it.
- [What are the limits of an RCS card and a carousel?](what-are-the-limits-of-an-rcs-card-and-a-carousel.md) The standard's 2 to 10 cards, and the limits Sent enforces on the text, header, footer and chips.
- [How do I send a card once when my code retries?](how-do-i-send-a-card-once-when-my-code-retries.md) Idempotency keys, stored request bytes and retries.
- [How do I verify RCS webhooks and skip duplicates?](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md) The signature, the replay window and the claim of an event id.
- [How do I test RCS cards without a Sent account?](how-do-i-test-rcs-cards-without-a-sent-account.md) The demo, the offline mock and its control routes.

## Reference

- [FAQ](faq.md) Twelve short answers.
- [Architecture](architecture.md) Which file decides what.
- [Security](security.md) What the code checks.
- [Limitations](limitations.md) What Sent and the RCS channel do and do not offer.
- [Going live](going-live.md) The steps for a real account, the deploy targets and the environment variables.
- [Manual test plan](manual-test-plan.md) A walk through the console with an RCS handset and a handset without RCS.
- [Testing record](testing-record.md) What was run against which target.

## Assets

- [flow.svg](flow.svg) and [flow-narrow.svg](flow-narrow.svg) The path of a card from the definition to Sent and back through the webhook.
- [banner.svg](banner.svg) and [banner-mobile.svg](banner-mobile.svg) The banner of the README, wide and for phones. [src/banner.src.svg](src/banner.src.svg) is its source.
- [assets/](assets/) The pill buttons of the README, and [cards/](cards/) the screenshots as cards. `npm run design` writes both.
- [social-preview.svg](social-preview.svg) The social preview image.
- [demo.gif](demo.gif) The console in the demo.
- [screenshots/](screenshots/) Screenshots of the console.
