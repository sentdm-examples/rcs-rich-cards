# How do I send an RCS card?

Define a card with `defineCard`, validate it, publish it as a Sent template, wait until the template is approved, then send it through the API with `channel` left out, so that an SMS fallback applies to a recipient who cannot get RCS. Sent delivers RCS as text plus suggestion chips: rich cards of the RCS standard are not yet available through Sent, so a card goes out as its text with a header, a footer and up to four chips.

## 1. Define and validate the card

A card is a title, a description, an optional footer and up to ten actions. The title becomes the RCS header, the footer is appended after the text, and the first four actions become suggestion chips. `validate` returns the issues Sent would refuse, so fix every `error` before publishing.

```ts
import { defineCard, hasErrors, renderRcs, validate } from 'rcs-rich-cards';

export const card = defineCard({
  name: 'Harbor Coffee order shipped',
  title: 'Your order has shipped',
  description: 'Hi {{firstName}}, your Harbor Coffee order {{orderNumber}} is on its way and should arrive by {{arrivalDate}} at your door.',
  footer: 'Harbor Coffee Roasters',
  actions: [
    { type: 'url', label: 'Track order', url: 'https://example.com/track' },
    { type: 'reply', label: 'Reschedule', keyword: 'RESCHEDULE' },
    { type: 'call', label: 'Call support', phone: '+12125550142' },
  ],
  variables: { firstName: 'Maya', orderNumber: '#4821', arrivalDate: 'Thursday' },
  category: 'UTILITY',
});

const issues = validate(card);
if (hasErrors(issues)) throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));

const rcs = renderRcs(card);
console.log(rcs.header, '|', rcs.footer, '|', rcs.chips.map((chip) => chip.label).join(', '));
```

## 2. Publish, wait for approval and send

`createSender` publishes the template with `POST /v3/templates` and sends with `POST /v3/messages`. Template approval is per channel, so wait until the template lists a channel. `channels` holds the channels Sent has approved the template on, read from its review of each channel, and not every channel the text could serve. A real review can take longer than this loop, so in an app listen for the `templates.approved` webhook instead.

```ts
import { setTimeout as sleep } from 'node:timers/promises';
import SentDm from '@sentdm/sentdm';
import { createMemoryStore, createSender, createSent, defineCard } from 'rcs-rich-cards';

const card = defineCard({
  name: 'Harbor Coffee order shipped',
  title: 'Your order has shipped',
  description: 'Hi {{firstName}}, your Harbor Coffee order {{orderNumber}} is on its way and should arrive by {{arrivalDate}} at your door.',
  footer: 'Harbor Coffee Roasters',
  actions: [{ type: 'url', label: 'Track order', url: 'https://example.com/track' }, { type: 'reply', label: 'Reschedule', keyword: 'RESCHEDULE' }],
  variables: { firstName: 'Maya', orderNumber: '#4821', arrivalDate: 'Thursday' },
});

const client = new SentDm({ apiKey: process.env.SENT_DM_API_KEY, baseURL: process.env.SENT_BASE_URL, maxRetries: 0 });
const store = createMemoryStore();
const sender = createSender({ sent: createSent(client), store, sandbox: process.env.SENT_SANDBOX === 'true' });

let template = await sender.publish(card);
for (let wait = 0; wait < 30 && !template.simulated && template.channels.length === 0; wait += 1) {
  await sleep(1000);
  template = await sender.refreshTemplate(template.id);
}

const send = await sender.send({
  requestId: 'order-4821-shipped',
  templateId: template.id,
  to: '+12125550142',
  mode: 'auto',
  values: { firstName: 'Maya', orderNumber: '#4821', arrivalDate: 'Thursday' },
});
console.log(send.state, 'approved on', template.channels.join(', '));
console.log((await store.listMessages(1)).map((message) => `${message.id} ${message.status}`));
```

`mode: 'auto'` leaves `channel` out of the request, so Sent picks RCS when it can and SMS when it cannot. Set `SENT_SANDBOX=true` to have Sent validate the request and deliver nothing.

## What the recipient sees on RCS

| Part | Where it comes from |
| --- | --- |
| Header | The card `title`, put in front of the text by Sent. |
| Text | The `description` with the variables filled in. Actions after the fourth are written into the text. |
| Footer | The card `footer`, appended after the text. |
| Chips | The first four actions, labels cut to 25 characters. A link opens the address, a call dials, a reply sends its label back. |
| STOP chip | Added by Sent to every RCS message. Do not write your own opt out line. |

A picture is carried as a link in the text. On SMS the same send is the readable text from `renderSms`, see [the SMS fallback page](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md).

## What to check

- The account needs an active RCS agent, see [how to check the account](how-do-i-see-whether-my-account-has-an-rcs-agent.md).
- The `send.state` is `accepted` when Sent answered 202. The status of the message arrives by webhook or through `sender.reconcile(messageId)`.
- Composition lives in [`src/compose.ts`](../src/compose.ts), the limits in [`src/validate.ts`](../src/validate.ts), the preview in [`src/render.ts`](../src/render.ts) and publishing and sending in [`src/send.ts`](../src/send.ts).

Related: [SMS fallback](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [carousel](how-do-i-build-a-carousel.md), [suggested replies](how-do-i-handle-suggested-replies.md), [send once on retries](how-do-i-send-a-card-once-when-my-code-retries.md), [limitations](limitations.md)
