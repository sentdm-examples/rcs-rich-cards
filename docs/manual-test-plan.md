# Manual test plan

A walk through the console with a real phone. You need an Android handset with the default messaging app and RCS turned on, a second handset that cannot receive RCS (an iPhone or an Android handset with RCS off), and a Sent account. Start with sandbox, then repeat the sends for real. Numbers below are fictional: use your own, in international format.

## Before you start

1. Run the app as in [going live](going-live.md) with `SENT_SANDBOX=true`.
2. Sign in with `CONSOLE_PASSWORD`. The capability panel shows the RCS agent and the SMS markets of the account.
3. Note which handset is which: the RCS handset is called A and the other B.

## Part 1: sandbox

| Step | Expected |
| --- | --- |
| Choose Order shipped card under Start from an example. | The issues list has no error. The preview shows the RCS rendering with a header, text, footer and chips, and the SMS rendering with the full text. |
| Add actions until there are five. | A warning says that only four chips are shown, and the fifth action is written into the text. |
| Give two actions the same label, then undo it. | An error names the duplicate and the template button stays off until the label is changed. |
| Check the template with Sent. | Sent validates the request and no template is created for review. |
| Send it to handset A. | The outcome says Sent checked the request and delivered nothing, because sandbox mode is on. Nothing arrives on the phone. |
| Press send twice quickly. | One send. The second press returns the first. |
| Choose Weekly roasts carousel under Start from an example. | The preview shows one numbered text with up to four chips. |

## Part 2: real account

Set `SENT_SANDBOX=false` and redeploy. Publish the card again.

| Step | Expected |
| --- | --- |
| Refresh the template until it is approved. | The channels of the template are listed. A send is refused until at least one channel is approved. |
| Look up handset A in the recipient panel. | The prediction is RCS when the account has an active agent and Sent lists RCS for the number. A number Sent has not met reads as unknown. |
| Send the card to A with automatic routing. | The status moves from queued to delivered, and the timeline shows the channel. |
| Read the message on A. | The header sits above the text and the footer below it. The first actions are chips, and Sent adds a STOP chip. |
| Tap the link chip and the call chip. | The address opens and the dialer shows the number. |
| Tap the reply chip. | A reply appears in the inbox with the action matched by its label. |
| Send the same card to B. | The SMS text arrives with the title, the description, one line per action, the footer and the opt out line. |
| Reply from B with the reply word. | The reply appears in the inbox, matched by keyword. |
| Reply from B with other text. | The reply appears with no action. |
| Send the carousel to A and B. | A gets one text with chips for the first four cards, B gets the numbered text with a reply word per card. |

## Part 3: opt out and routing

| Step | Expected |
| --- | --- |
| On B, reply `STOP`. | The reply appears, the number is marked opted out and the next send to B is refused with `BUSINESS_004`. |
| On B, reply `START`. | The number can be sent to again. |
| On A, tap the STOP chip. | The same opt out is recorded from the chip tap. |
| Send to B pinned to RCS. | The message fails with `DELIVERY_007` and does not fall back to SMS. |
| Send to A pinned to SMS. | The SMS text arrives on A. |
| Refresh a message that has no status. | The status is read from `GET /v3/messages/{id}`. |

## Part 4: no RCS agent

On an account without an RCS agent (`data.rcs` is `null`) every automatic send goes out as SMS to both handsets. The capability panel says that no agent is set up, and a send pinned to RCS ends `FAILED`.

## Part 5: webhook

| Step | Expected |
| --- | --- |
| Open the webhook in the Sent dashboard and look at its recent deliveries. | Each is answered `200`. |
| Remove `SENT_DM_WEBHOOK_SECRET` and send. | The webhook answers `503` and statuses do not update. |
| Restore it. | Statuses update again, and `sender.reconcile` fills in anything missed. |

The same flows run against the offline mock with `npm run demo`, see [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md). What was run, and when, is recorded in [the testing record](testing-record.md).

Related: [going live](going-live.md), [security](security.md), [send an RCS card](how-do-i-send-an-rcs-card.md), [suggested replies](how-do-i-handle-suggested-replies.md)
