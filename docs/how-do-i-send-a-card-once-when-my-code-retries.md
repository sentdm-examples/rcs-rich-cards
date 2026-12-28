# How do I send a card once when my code retries?

To avoid a duplicate RCS message when your code retries, store an `Idempotency-Key` and the serialized request body before the first attempt, and reuse both byte for byte on every retry. Sent stores a successful answer for 24 hours and replays it for the same key and the same bytes. This library does that in `createSender`, and a `requestId` you choose makes a double click one send.

## The rules from the send endpoint page

- One key per logical send, 1 to 255 letters, digits, underscores or hyphens. Reuse the key, the method, the path and the exact body bytes on every retry.
- A stored success replays for 24 hours with the header `Idempotent-Replayed: true` and `X-Original-Request-Id`. Failed or partial operations may execute again.
- Retry only HTTP 429 with an integer `Retry-After` of 1 to 300 seconds. Wait the full delay, use the same key and bytes, and stop after three attempts or when the delay is missing or invalid.
- A timeout, a lost connection, a `409` (`CONFLICT_001`) or a `5xx` leaves the outcome unknown. Check what happened before sending again, or retry with the same key and bytes.
- A `422` with `CONFLICT_005` means the key was already used for a different request. Stop and make a new send, or repeat the original request unchanged.

## 1. See it work

Run this against the offline mock. It publishes a card, sends it twice with one `requestId`, then makes the mock fail the next send with a 503 so the outcome is uncertain, and retries it with the same key.

```ts
import { setTimeout as sleep } from 'node:timers/promises';
import SentDm from '@sentdm/sentdm';
import { startMock } from '../scripts/mock-sent.ts';
import { createMemoryStore, createSender, createSent, defineCard } from 'rcs-rich-cards';

const mock = await startMock({ port: 0, webhookSecret: 'unused', webhookUrl: '' });
const store = createMemoryStore();
const sender = createSender({ sent: createSent(new SentDm({ apiKey: 'mock-api-key-for-the-offline-demo', baseURL: mock.url, maxRetries: 0 })), store, sleep: async () => undefined });
const posts = () => mock.state.requests.filter((request) => request.method === 'POST' && request.path === '/v3/messages').length;

const card = defineCard({ name: 'Harbor Coffee order shipped', title: 'Your order has shipped', description: 'Hi {{firstName}}, your Harbor Coffee order is on its way and should arrive soon.', footer: 'Harbor Coffee Roasters', actions: [{ type: 'reply', label: 'Reschedule', keyword: 'LATER' }], variables: { firstName: 'Maya' } });
let template = await sender.publish(card);
await sleep(300);
template = await sender.refreshTemplate(template.id);

const input = { requestId: 'order-4821-shipped', templateId: template.id, to: '+12125550142', mode: 'auto' as const };
const first = await sender.send(input);
const second = await sender.send(input);
console.log('double click:', first.id === second.id, 'requests to Sent:', posts());

await fetch(`${mock.url}/__mock/faults`, { method: 'POST', body: JSON.stringify({ api: 'messages', status: 503, times: 1 }) });
const lost = await sender.send({ ...input, requestId: 'order-4822-shipped' });
console.log('after a 503:', lost.state, 'retryable:', lost.retryable);
const again = await sender.retry(lost.id);
console.log('after the retry:', again.state, 'same key:', again.idempotencyKey === lost.idempotencyKey, 'same bytes:', again.requestJson === lost.requestJson);

await fetch(`${mock.url}/__mock/faults`, { method: 'POST', body: JSON.stringify({ api: 'messages', status: 429, times: 2, retryAfterSeconds: 1 }) });
const limited = await sender.send({ ...input, requestId: 'order-4823-shipped' });
console.log('after two 429 answers:', limited.state, 'attempts:', limited.attempts);
await mock.close();
```

## 2. The same rules over HTTP

Repeat a request with its key and its stored bytes and Sent answers with the stored result. Change one byte and it answers `422` with `CONFLICT_005`.

```ts
const base = process.env.SENT_BASE_URL ?? 'https://api.sent.dm';
const body = JSON.stringify({ sandbox: true, to: ['+12125550142'], channel: ['sms'], template: { id: 'template-id-from-sent' } });
const post = (text: string) => fetch(`${base}/v3/messages`, { method: 'POST', headers: { 'x-api-key': process.env.SENT_DM_API_KEY ?? '', 'content-type': 'application/json', 'idempotency-key': 'example-send-0001' }, body: text });

const first = await post(body);
const replay = await post(body);
const changed = await post(body.replace('+12125550142', '+12125550143'));
console.log(first.status, replay.status, replay.headers.get('idempotent-replayed'), changed.status);
```

## How src/send.ts does it

1. `send` validates the input, then writes a `SendRecord` with a new `idempotencyKey` and the body serialized once as `requestJson`, in state `prepared`. This happens before the first call to Sent.
2. `insertSend` returns the existing record when the `requestId` was used before, so a double click or a repeated job gets the first send and makes no second request. The same `requestId` with another number, channel or value is refused with a `409` and the code `request_id_reused`, so a new request is never answered with the first send.
3. `attempt` parses the stored `requestJson` and sends it with the stored key. It retries only a `429` with an integer `Retry-After` of 1 to 300 seconds, waits the full delay and stops after three attempts. The SDK is built with `maxRetries: 0`, so nothing retries behind its back.
4. A timeout, a lost connection, a `409` or a `5xx` ends in state `uncertain`. Only a person or a job calling `sender.retry(sendId)` sends it again, with the same key and bytes. A `rejected` send is not retryable unless it was a rate limit.

## What to check

- Choose the `requestId` from your own data, such as the order number and the event, so the same logical send always gets the same id. It needs 8 to 255 characters.
- Never rebuild the body for a retry from the current values. `retry` uses `requestJson`, and a new body with the old key is a `CONFLICT_005`.
- The template creation uses a key made from the payload, so publishing the same definition twice makes one template.
- Code: [`src/send.ts`](../src/send.ts), the key and the stored fields in [`src/store.ts`](../src/store.ts), the error mapping in [`src/sent.ts`](../src/sent.ts).

Related: [send an RCS card](how-do-i-send-an-rcs-card.md), [fall back to SMS](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [verify webhooks](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md), [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md)
