# FAQ

Short answers about RCS cards and SMS fallback on the Sent API. Each links to the page that goes further.

**Does Sent send RCS rich cards and carousels?**
Not yet. Rich cards and carousel cards are part of the RCS standard, and Sent currently delivers RCS as text plus suggestion chips. This library composes a card or a carousel into that shape. See [limitations](limitations.md).

**What does the recipient see on RCS?**
The header above the text, the text, the footer below it, up to four suggestion chips and a STOP chip that Sent adds to every RCS message. See [send an RCS card](how-do-i-send-an-rcs-card.md).

**Why did my message arrive as SMS?**
Automatic routing falls back to SMS when the account has no active RCS agent, when Sent does not list RCS for the number or when RCS cannot reach the handset. Check the account with `GET /v3/channels` and the number with `GET /v3/contacts?phone=`. See [the account page](how-do-i-see-whether-my-account-has-an-rcs-agent.md) and [the number page](how-do-i-check-whether-a-number-can-receive-rcs.md).

**Can I send on RCS and SMS at the same time?**
Do not do it with `"channel": ["rcs","sms"]`: the list is a broadcast and sends one message on each channel. Leave `channel` out so that Sent chooses and falls back. See [SMS fallback](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md).

**How many buttons can a card have?**
A card can hold ten actions, and Sent shows the first four as chips on RCS with labels cut at 25 characters. The others are written into the text, and SMS has no buttons, so every action is a line of text there. See [build a carousel](how-do-i-build-a-carousel.md) for the same rule on cards.

**Should I add an opt out line to the card?**
Not for RCS, because Sent adds the STOP chip itself. The SMS text ends with `Reply STOP to opt out.` and you can turn that line off with the `optOutLine` option of `compose`. See [suggested replies](how-do-i-handle-suggested-replies.md).

**Does a template need approval before I send?**
Yes, and approval is per channel. A send waits until the template is approved on a channel, and a send pinned to a channel the template is not approved on is refused with `BUSINESS_012`. See [send an RCS card](how-do-i-send-an-rcs-card.md).

**How do I get an RCS agent?**
Register it in the RCS tab of the Channels page in the Sent dashboard, or ask for one with `POST /v3/channels/rcs`. The carriers approve it, and `GET /v3/channels` reports `ACTIVE` when it can send. See [going live](going-live.md).

**What does an RCS message cost?**
Sent publishes no rate card through the API. The price of a message arrives in the `message.charged` webhook and on `GET /v3/messages/{id}`, and rates are at https://sent.dm/pricing. See [the cost page](how-do-i-find-out-what-an-rcs-message-costs.md).

**What happens when my code retries a send?**
The sender stores an `Idempotency-Key` and the request bytes before the first attempt and reuses both, so Sent answers a retry with the first result. A `requestId` makes a double click one send. See [send once on retries](how-do-i-send-a-card-once-when-my-code-retries.md).

**Can I try it without a Sent account?**
Yes. `npm run demo` starts the console and an offline mock of Sent, and no message reaches a phone. See [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md).

**Do I need a public address for webhooks?**
For statuses, replies and charges to arrive on their own, yes: Sent posts to `/webhooks/sent` and the address must be reachable over https. Without it, `sender.reconcile(messageId)` reads a message from `GET /v3/messages/{id}`. See [verify webhooks](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md).

Related: [how-to pages](README.md), [limitations](limitations.md), [security](security.md), [going live](going-live.md)
