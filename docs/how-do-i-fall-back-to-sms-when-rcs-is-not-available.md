# How do I fall back to SMS when RCS is not available?

Leave `channel` out of the send request, or pass `["sent"]`. Sent then picks the channel for each recipient at send time and uses SMS when RCS cannot reach the number. Never pass `["rcs","sms"]` as a fallback order: the list is a broadcast and sends one message on each channel.

## 1. Compose the send without a channel

`buildSendRequest` leaves `channel` out for mode `auto`, which is what `sender.send` uses. Modes `rcs` and `sms` pin the send and produce `["rcs"]` and `["sms"]`. The library never builds a two channel list.

```ts
import { buildSendRequest, defineCard, renderSms } from 'rcs-rich-cards';

const card = defineCard({
  name: 'Harbor Coffee tasting reminder',
  title: 'Tasting tomorrow at 10:00',
  description: 'Hi {{firstName}}, this is a reminder of your coffee tasting tomorrow. Please confirm that you can come.',
  footer: 'Harbor Coffee Roasters',
  actions: [{ type: 'reply', label: 'Confirm', keyword: 'CONFIRM' }, { type: 'url', label: 'Get directions', url: 'https://example.com/directions' }],
  variables: { firstName: 'Maya' },
});

const parameters = { firstName: 'Maya' };
const templateId = 'template-id-from-sent';
console.log(JSON.stringify(buildSendRequest({ to: '+12125550143', templateId, parameters, mode: 'auto' })));
console.log(JSON.stringify(buildSendRequest({ to: '+12125550143', templateId, parameters, mode: 'rcs' })));
console.log(renderSms(card).text);
```

The SMS text is the shared `multiChannel` body of the template. It holds the title, the description, one line per action (`Confirm: reply CONFIRM`, `Get directions: https://example.com/directions`), the footer and the line `Reply STOP to opt out.`. There is no header, footer or button on SMS, so everything a person needs is in the text. `renderSms` also reports the encoding and the number of segments, and each segment is billed as a message.

## 2. Watch a fallback and a reroute

Run this against the offline mock. The number `+12125550143` has no RCS handset, so Sent sends SMS. A reroute then makes the next RCS attempt of `+12125550142` fail, and Sent sends the same message on SMS under the same message id.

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

const card = defineCard({ name: 'Harbor Coffee tasting reminder', title: 'Tasting tomorrow at 10:00', description: 'Hi {{firstName}}, this is a reminder of your coffee tasting tomorrow. Please confirm that you can come.', footer: 'Harbor Coffee Roasters', actions: [{ type: 'reply', label: 'Confirm', keyword: 'CONFIRM' }], variables: { firstName: 'Maya' } });
let template = await sender.publish(card);
await sleep(300);
template = await sender.refreshTemplate(template.id);

await sender.send({ requestId: 'reminder-no-rcs-1', templateId: template.id, to: '+12125550143', mode: 'auto' });
await fetch(`${mock.url}/__mock/reroute`, { method: 'POST', body: JSON.stringify({ times: 1 }) });
await sender.send({ requestId: 'reminder-reroute-1', templateId: template.id, to: '+12125550142', mode: 'auto' });
await sleep(1500);
for (const message of await store.listMessages(5)) console.log(message.to, message.attempts.join(' then '), message.channel, message.status);
await mock.close();
receiver.close();
```

The first line of output is `+12125550142 rcs then sms sms DELIVERED`. The first attempt failed on RCS, the message was rerouted, and the SMS attempt replaced the failed status. The second line is the number without RCS: `+12125550143 sms sms DELIVERED`.

## What each code means

| Code | Meaning | What to do |
| --- | --- | --- |
| `DELIVERY_007` | The recipient is not on the channel: no RCS capable handset. | Use automatic routing so Sent can fall back to SMS. |
| `DELIVERY_003` | The account has no sender for this destination on this channel. A send with no approved channel ends with it too. | Add the market or send on another channel. |
| `BUSINESS_012` | The template is approved, but not on the channel the send is pinned to. Sent answers 400 and creates no message. | Omit `channel` or wait for approval on that channel. |

A send pinned to `rcs` never falls back. It fails with one of these codes instead.

## What to check

- The request body has no `channel` key (`mock.state.requests` in the script above, or the `requestJson` of the stored send).
- A message with two entries in `attempts` was rerouted. Statuses move forward only, except that a report from a second real channel starts a new attempt: see `observe` in [`src/ingest.ts`](../src/ingest.ts).
- Each reroute is charged as one attempt, so the charges of a message add up, see [the cost page](how-do-i-find-out-what-an-rcs-message-costs.md).
- Request building is in [`src/compose.ts`](../src/compose.ts) and the hints for the codes in [`src/errors.ts`](../src/errors.ts).

Related: [send an RCS card](how-do-i-send-an-rcs-card.md), [check a number for RCS](how-do-i-check-whether-a-number-can-receive-rcs.md), [account RCS agent](how-do-i-see-whether-my-account-has-an-rcs-agent.md), [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md)
