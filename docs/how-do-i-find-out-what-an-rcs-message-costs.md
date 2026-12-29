# How do I find out what an RCS message costs?

Sent publishes no rate card through the API, so the price per message is read after the fact: from the `message.charged` webhook or from `GET /v3/messages/{id}`. Rates vary by channel and destination, and each SMS segment of a long fallback text is billed as a message, so see https://sent.dm/pricing for rates. This page gives no figures.

## Where a price appears

- The `message.charged` event carries `price` (what was taken from your balance), `currency` (always `USD`), `segments` (the SMS segments the price covers, `1` on every other channel) and `charge_id`. It is opt in: subscribing to `message` does not include it, so name `charged` in `event_filters`.
- `GET /v3/messages/{id}` returns `price` (the channel cost) and `active_contact_price` (the markup applied on top). Either can be `null`, and a missing price is not zero.
- A message can be charged more than once. When Sent reroutes it from RCS to SMS under the same message id, the SMS attempt is charged again as its own `message.charged` with its own `charge_id`. Add up `price` per `message_id` and deduplicate a redelivered event on `charge_id`.
- A sandbox send (`sandbox: true`) validates the request and delivers nothing. It creates no message record and no charge, and it echoes one recipient per recipient and channel pair, so the length of `recipients` is a message count.
- The agent has its own fees, listed in the **RCS** tab of the Channels page in the dashboard.

## 1. Subscribe to the charge event

This is the webhook body that asks for message statuses, replies and charges. `npm run setup:webhook` in [going live](going-live.md) creates a webhook with these event types.

```json
{
  "event_types": ["message", "contact", "templates"],
  "event_filters": {
    "message": ["queued", "routed", "sent", "delivered", "read", "failed", "scheduled", "cancelled", "filtered", "blocked", "received", "charged"],
    "contact": ["opt_in", "opt_out", "help", "custom_keyword"],
    "templates": ["pending", "approved", "rejected", "paused", "disabled", "deleted", "category_updated", "quality_updated"]
  }
}
```

## 2. Read a price and count messages

Run this against the offline mock or a real account. The mock posts its charge event to a small receiver, and the price on the stored message is the sum of the charges. The sandbox call counts messages without sending. The numbers the mock returns are sample data and say nothing about Sent's rates.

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
const client = new SentDm({ apiKey: 'mock-api-key-for-the-offline-demo', baseURL: mock.url, maxRetries: 0 });
const sent = createSent(client);
webhook = createWebhook({ store, accountId: createAccountId(() => sent.me()), secrets: () => [secret] });
const sender = createSender({ sent, store });

const card = defineCard({ name: 'Harbor Coffee order shipped', title: 'Your order has shipped', description: 'Hi {{firstName}}, your Harbor Coffee order is on its way and should arrive soon.', footer: 'Harbor Coffee Roasters', actions: [{ type: 'reply', label: 'Reschedule', keyword: 'LATER' }], variables: { firstName: 'Maya' } });
let template = await sender.publish(card);
await sleep(300);
template = await sender.refreshTemplate(template.id);
await sender.send({ requestId: 'cost-example-1', templateId: template.id, to: '+12125550142', mode: 'auto' });
await sleep(1000);

const [message] = await store.listMessages(1);
console.log('charges:', message?.charges.length, 'price stored:', typeof message?.price === 'number');
const read = await sent.getMessage(message?.id ?? '');
console.log('GET message price:', read.price !== null, 'markup:', read.activeContactPrice !== null);

const count = await client.messages.send({ to: ['+12125550142', '+12125550143'], channel: ['sms'], template: { id: template.sentId ?? '' }, sandbox: true });
console.log('sandbox message count:', count.data?.recipients?.length);
await mock.close();
receiver.close();
```

## How this repo stores the price

`MessageRecord.price` is the sum of the `price` of the charges Sent reported, in USD, and `charges` lists their `charge_id` values. `applyEvent` adds a charge only when its id is new, so a redelivered event adds nothing, and a reroute adds a second charge to the same message.

A webhook that does not name `charged` never carries a price, so the console also reads it. After a `sent`, `delivered`, `read` or `failed` event of an accepted message that has no price, the webhook handler calls `sender.reconcile(messageId)` (`readMissingPrice` in [`src/send.ts`](../src/send.ts)), which reads `GET /v3/messages/{id}` and stores `price` plus `active_contact_price`. The page asks again 4, 15 and 45 seconds after it first shows a delivered message with no price, because Sent can bill a moment after the delivery, and the **Check with Sent** button does the same on demand. A total of zero is not stored as a price. The stored total is marked in `charges` (`READ_PRICE` in [`src/ingest.ts`](../src/ingest.ts)): reading again sets it and never adds to it, and the first `message.charged` that arrives afterwards replaces it, so the two sources are never added together. A card of two SMS segments shows the price of both segments, because Sent's record already covers them.

## What to check

- An account whose webhook does not name `charged` (one made in the dashboard, or by an older version of `npm run setup:webhook`) still shows a price, from the read above, but only after Sent has billed the message. Name `charged` to have it with the delivery.
- `validate` warns with `sms-segments` when the fallback text is longer than one segment, which is how you see the segment count before sending. The count follows [SMS encoding and length](https://docs.sent.dm/start/concepts/sms-encoding-and-length).
- Charge handling is `applyCharge` in [`src/ingest.ts`](../src/ingest.ts), the event shape in [`src/events.ts`](../src/events.ts) and the stored fields in [`src/store.ts`](../src/store.ts).

Related: [fall back to SMS](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [verify webhooks](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md), [build a carousel](how-do-i-build-a-carousel.md), [going live](going-live.md)
