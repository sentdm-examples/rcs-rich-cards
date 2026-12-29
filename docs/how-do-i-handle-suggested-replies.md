# How do I handle suggested replies?

A tap on a suggested reply, which Sent shows as a suggestion chip, arrives as a `message.received` webhook event with the chip's reply text in `payload.text`. Sent's docs show the RCS example `Tapped: View order`. On SMS there are no chips, so the person types the reply word. `matchReply` maps both to the action of the card.

## 1. Match a tap or a typed word to an action

`resolveActions` gives every action of a definition its label and its reply word. `matchReply` tries the label first, so a chip tap matches, with or without the `Tapped:` prefix, and then the keyword, so a typed `later.` matches too. It returns `null` for free text.

```ts
import { defineCard, matchReply, resolveActions } from 'rcs-rich-cards';

const card = defineCard({
  name: 'Harbor Coffee tasting reminder',
  title: 'Tasting tomorrow at 10:00',
  description: 'Hi {{firstName}}, this is a reminder of your coffee tasting tomorrow. Please confirm that you can come.',
  actions: [
    { type: 'reply', label: 'Confirm', keyword: 'YES' },
    { type: 'reply', label: 'Reschedule', keyword: 'LATER' },
    { type: 'url', label: 'Get directions', url: 'https://example.com/directions' },
  ],
  variables: { firstName: 'Maya' },
});

const actions = resolveActions(card);
for (const text of ['Tapped: Reschedule', 'Confirm', 'later.', 'see you there']) {
  console.log(JSON.stringify(text), '->', matchReply(text, actions));
}
```

## 2. Receive taps through the webhook

`createWebhook` applies every `message.received` event: it looks at the ten newest accepted sends to that number, takes the newest one whose card has a reply action with that text or word, and stores a reply row with the action it answered. A tap carries only the text of its chip and no id of the card, so when two recent cards share a label the newer card gets the reply. A reply that matches no card is kept as free text against the newest send. Run this against the offline mock. The mock posts signed events the way Sent does.

```ts
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import SentDm from '@sentdm/sentdm';
import { startMock } from '../scripts/mock-sent.ts';
import { createAccountId, createMemoryStore, createSender, createSent, createWebhook, defineCard } from 'rcs-rich-cards';

const secret = `whsec_${Buffer.from('example-secret-made-at-run-time').toString('base64')}`;
const store = createMemoryStore();
let webhook = async (_request: Request): Promise<Response> => new Response('starting', { status: 503 });
const receiver = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const reply = await webhook(new Request('http://localhost/webhooks/sent', { method: 'POST', headers: req.headers as Record<string, string>, body: Buffer.concat(chunks) }));
  res.writeHead(reply.status).end(await reply.text());
}).listen(0, '127.0.0.1');
await new Promise((resolve) => receiver.once('listening', resolve));

const mock = await startMock({ port: 0, webhookSecret: secret, webhookUrl: `http://127.0.0.1:${(receiver.address() as { port: number }).port}/webhooks/sent`, deliveryDelayMs: 20 });
const sent = createSent(new SentDm({ apiKey: 'mock-api-key-for-the-offline-demo', baseURL: mock.url, maxRetries: 0 }));
webhook = createWebhook({ store, accountId: createAccountId(() => sent.me()), secrets: () => [secret] });
const sender = createSender({ sent, store });

const card = defineCard({ name: 'Harbor Coffee tasting reminder', title: 'Tasting tomorrow at 10:00', description: 'Hi {{firstName}}, this is a reminder of your coffee tasting tomorrow. Please confirm that you can come.', actions: [{ type: 'reply', label: 'Confirm', keyword: 'YES' }, { type: 'reply', label: 'Reschedule', keyword: 'LATER' }], variables: { firstName: 'Maya' } });
let template = await sender.publish(card);
await sleep(300);
template = await sender.refreshTemplate(template.id);
await sender.send({ requestId: 'reminder-replies-1', templateId: template.id, to: '+12125550142', mode: 'auto' });

const inbound = (text: string, channel: 'rcs' | 'sms') => fetch(`${mock.url}/__mock/inbound`, { method: 'POST', body: JSON.stringify({ from: '+12125550142', text, channel }) });
await inbound('Tapped: Reschedule', 'rcs');
await inbound('yes', 'sms');
await inbound('STOP', 'rcs');
await sleep(800);
for (const reply of await store.listReplies(10)) console.log(reply.channel, JSON.stringify(reply.text), reply.actionLabel, reply.via, reply.optOut);
console.log('opted out:', (await store.getOptOut('+12125550142'))?.optedOut);
await mock.close();
receiver.close();
```

The output has three replies, in no fixed order: the tap matched to `Reschedule` by label, the typed `yes` matched to `Confirm` by keyword, and `STOP` with no action and `optOut` true. The last line is `opted out: true`.

## Reserved keywords and the STOP chip

Sent answers `STOP`, `CANCEL`, `UNSUBSCRIBE`, `QUIT`, `END`, `START`, `UNSTOP`, `SUBSCRIBE`, `HELP` and `INFO` itself, so `validate` rejects them as reply words with the rule `keyword-reserved`. Sent adds a STOP chip to every RCS message. A tap on it is handled by Sent's consent engine, which flips the contact's `opt_out` flag, and it still arrives as a `message.received` event. A `contact.opt_out` event follows, and both set the opt out in the store, so the next `sender.send` to that number is refused with `BUSINESS_004` before it reaches Sent.

## What to check

- A reply row has `sendId` set only when an accepted send to that number exists. Free text keeps `actionIndex` null.
- Matching is in [`src/replies.ts`](../src/replies.ts), the event handling in [`src/ingest.ts`](../src/ingest.ts) and the reserved list in [`src/limits.ts`](../src/limits.ts).
- Keep chip labels unique. `validate` reports `label-duplicate` because a tap carries only the label.

Related: [verify webhooks](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md), [send an RCS card](how-do-i-send-an-rcs-card.md), [build a carousel](how-do-i-build-a-carousel.md), [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md)
