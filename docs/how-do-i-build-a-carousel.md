# How do I build a carousel?

Write it in TypeScript with `defineCarousel`, with suggested replies as chips: a title, an optional introduction and 2 to 10 cards, each with a title, a description, an optional picture and one action. In the RCS standard a carousel holds up to 10 rich cards that a person scrolls through. Sent does not currently send them, so this library composes a carousel into one text with numbered cards and the action of each of the first four cards as a suggestion chip.

## 1. Define the carousel and preview both channels

`validate` enforces the card count (2 to 10) and the rules of the template. `renderRcs` shows what goes out on RCS, `renderSms` what goes out on SMS.

```ts
import { defineCarousel, hasErrors, renderRcs, renderSms, validate } from 'rcs-rich-cards';

export const carousel = defineCarousel({
  name: 'Harbor Coffee weekly roasts',
  title: 'This week at Harbor Coffee',
  intro: 'Hi {{firstName}}, three beans are fresh this week. Tap a chip or reply with the word for the one you want.',
  cards: [
    { title: 'Ethiopia Yirgacheffe', description: 'Floral and bright, with notes of jasmine and lemon.', picture: { url: 'https://example.com/images/ethiopia.jpg', alt: 'A bag of Ethiopia Yirgacheffe' }, action: { type: 'reply', label: 'Order Ethiopia', keyword: 'ETHIOPIA' } },
    { title: 'Colombia Huila', description: 'Sweet and round, with notes of caramel and red apple.', action: { type: 'reply', label: 'Order Colombia', keyword: 'COLOMBIA' } },
    { title: 'Sumatra Mandheling', description: 'Deep and earthy, with notes of cocoa and cedar.', action: { type: 'reply', label: 'Order Sumatra', keyword: 'SUMATRA' } },
  ],
  footer: 'Harbor Coffee Roasters',
  variables: { firstName: 'Maya' },
  category: 'MARKETING',
});

const issues = validate(carousel);
if (hasErrors(issues)) throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));

const rcs = renderRcs(carousel);
console.log(rcs.header, '|', rcs.chips.map((chip) => chip.label).join(', '));
console.log(rcs.text);
console.log(renderSms(carousel).text);
```

## How it composes

| Part | RCS | SMS |
| --- | --- | --- |
| Title | The header, put in front of the text by Sent. | The first line. |
| Introduction | The first paragraph of the text. | The second paragraph. |
| Cards | One block each: `1. Title`, the description, the picture as a link. | The same blocks, each ending with its action line, such as `Order Ethiopia: reply ETHIOPIA`. |
| Actions | The first four cards with an action give four chips. A fifth card's action is written into its block. | Every action is a line in the text. |
| Footer | The footer, appended after the text. | The last lines, followed by `Reply STOP to opt out.`. |

Only actions are chips, so a card without an action has no chip. The chips follow the order of the cards, and a person taps one to send its label back as a reply. A carousel therefore reads as a numbered list on both channels. Put the most important cards first, because cards after the fourth have no chip on RCS.

## 2. Publish and send it

Publishing and sending work as for a card. The template carries the RCS text as `body.rcs`, the SMS text as `body.multiChannel` and the four chips as buttons.

```ts
import { setTimeout as sleep } from 'node:timers/promises';
import SentDm from '@sentdm/sentdm';
import { createMemoryStore, createSender, createSent, defineCarousel } from 'rcs-rich-cards';

const carousel = defineCarousel({
  name: 'Harbor Coffee weekly roasts',
  title: 'This week at Harbor Coffee',
  intro: 'Hi {{firstName}}, two beans are fresh this week. Tap a chip or reply with the word for the one you want.',
  cards: [
    { title: 'Ethiopia Yirgacheffe', description: 'Floral and bright, with notes of jasmine and lemon.', action: { type: 'reply', label: 'Order Ethiopia', keyword: 'ETHIOPIA' } },
    { title: 'Colombia Huila', description: 'Sweet and round, with notes of caramel and red apple.', action: { type: 'reply', label: 'Order Colombia', keyword: 'COLOMBIA' } },
  ],
  footer: 'Harbor Coffee Roasters',
  variables: { firstName: 'Maya' },
  category: 'MARKETING',
});

const client = new SentDm({ apiKey: process.env.SENT_DM_API_KEY, baseURL: process.env.SENT_BASE_URL, maxRetries: 0 });
const store = createMemoryStore();
const sender = createSender({ sent: createSent(client), store });

let template = await sender.publish(carousel);
for (let wait = 0; wait < 30 && template.channels.length === 0; wait += 1) {
  await sleep(1000);
  template = await sender.refreshTemplate(template.id);
}
const send = await sender.send({ requestId: 'weekly-roasts-maya-1', templateId: template.id, to: '+12125550142', mode: 'auto' });
console.log(send.state, template.payload.definition.buttons?.map((button) => button.props.text));
```

## What to check

- A carousel with fewer than 2 or more than 10 cards fails `validate` with the rule `cards-count`.
- The SMS text of a carousel is long. `validate` warns with `sms-segments` when it spans more than one segment, and each segment is billed as a message.
- The scope is stated plainly in [limitations](limitations.md): rich cards and carousel cards are part of the RCS standard and are not yet available through Sent.
- Composition is in `composeCarousel` of [`src/compose.ts`](../src/compose.ts) and the card rules in [`src/validate.ts`](../src/validate.ts). The 10 card cap is `LIMITS.carouselMaxCards` in [`src/limits.ts`](../src/limits.ts).

Related: [send an RCS card](how-do-i-send-an-rcs-card.md), [handle suggested replies](how-do-i-handle-suggested-replies.md), [fall back to SMS](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [limitations](limitations.md)
