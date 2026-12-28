# How do I verify RCS webhooks and skip duplicates?

To verify an RCS webhook signature and skip duplicate events, check the Standard Webhooks signature over the raw request bytes, reject a timestamp more than five minutes off, then claim the `webhook-id` once in the same transaction as the writes the event causes. `createWebhook` does all three and answers `200` for what it applied or already had, `401` for any failed check and `500` when it could not store the event so that Sent delivers it again.

## The scheme

A version 2 webhook sends three headers: `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature` (one or more space separated `v1,<base64>` values). The signature is an HMAC-SHA256 over `id.timestamp.rawbody` with the base64 decoded part of the `whsec_` secret as the key. The raw body is the bytes that arrived: never parse and serialize it before you check it. A timestamp more than 300 seconds from your clock fails. The id doubles as the event id, so it is what you deduplicate on.

## 1. Mount the handler and try the outcomes

`createWebhook` takes a Fetch `Request` and returns a `Response`, so any host can mount it. This script signs events with `signPayload` and sends them straight to the handler.

```ts
import { createAccountId, createMemoryStore, createWebhook, signPayload } from 'rcs-rich-cards';

const secret = `whsec_${Buffer.from('example-secret-made-at-run-time').toString('base64')}`;
const accountId = '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10';
const store = createMemoryStore();
const handle = createWebhook({ store, accountId: createAccountId(async () => ({ id: accountId })), secrets: () => [secret] });

const event = (id: string, account: string) =>
  JSON.stringify({ field: 'message', event: 'message.delivered', timestamp: new Date().toISOString(), payload: { message_id: id, account_id: account, outbound_number: '+12125550142', message_status: 'DELIVERED', channel: 'rcs' } });

async function deliver(webhookId: string, body: string, options: { age?: number; secret?: string } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000) - (options.age ?? 0));
  const signature = signPayload(body, webhookId, timestamp, options.secret ?? secret);
  const response = await handle(new Request('http://localhost/webhooks/sent', { method: 'POST', headers: { 'webhook-id': webhookId, 'webhook-timestamp': timestamp, 'webhook-signature': signature }, body }));
  return `${response.status} ${await response.text()}`;
}

const body = event('5a7d9c1e-2b3f-4a5d-8e6f-7a8b9c0d1e2f', accountId);
console.log('first delivery   ', await deliver('evt-1', body));
console.log('redelivery       ', await deliver('evt-1', body));
console.log('another account  ', await deliver('evt-2', event('6b8e0d2f-3c40-4b6e-9f70-8b9c0d1e2f3a', 'another-account')));
console.log('wrong secret     ', await deliver('evt-3', body, { secret: `whsec_${Buffer.from('some-other-secret').toString('base64')}` }));
console.log('too old          ', await deliver('evt-4', body, { age: 600 }));
console.log('messages stored  ', (await store.listMessages(10)).length);
```

The first delivery answers `200` with `applied`, the redelivery `200` with `duplicate`, the other account `200` with `ignored`, and the last two `401 Invalid signature`. Every failure gets the same 401 body, so a caller learns nothing about which check failed.

## 2. Check the signature yourself

Without the library the check is a few lines. Use the raw bytes, compare in constant time and test every signature in the header.

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(raw: Buffer, headers: Headers, secret: string, nowSeconds = Date.now() / 1000): boolean {
  const id = headers.get('webhook-id') ?? '';
  const timestamp = headers.get('webhook-timestamp') ?? '';
  const header = headers.get('webhook-signature') ?? '';
  if (!id || !/^\d{1,12}$/.test(timestamp) || Math.abs(nowSeconds - Number(timestamp)) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = Buffer.from(`v1,${createHmac('sha256', key).update(`${id}.${timestamp}.`).update(raw).digest('base64')}`);
  return header.split(/\s+/).some((candidate) => candidate.length === expected.length && timingSafeEqual(Buffer.from(candidate), expected));
}

const secret = `whsec_${Buffer.from('example-secret-made-at-run-time').toString('base64')}`;
const raw = Buffer.from('{"field":"message"}');
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`evt-9.${timestamp}.`).update(raw).digest('base64')}`;
console.log(verify(raw, new Headers({ 'webhook-id': 'evt-9', 'webhook-timestamp': timestamp, 'webhook-signature': signature }), secret));
```

## Duplicates and the claim

Sent delivers an event again after a timeout, even when your server committed the first attempt. The handler calls `claimEvent(webhookId)` and `applyEvent` inside one `store.atomically` transaction. The claim is true once, so a redelivery returns `duplicate`. If a write fails, the transaction rolls back and the claim is released, the handler throws and the host answers `500`, and Sent's retry is applied. That is why a claim is never stored apart from the writes.

## Events this repo uses

| Event | What it does |
| --- | --- |
| `message.queued`, `routed`, `sent`, `delivered`, `read`, `failed`, `filtered`, `blocked` | Moves the status forward. A report from a second channel is a new attempt, such as RCS to SMS. |
| `message.received` | Stores a reply or a chip tap and matches it to the action. |
| `message.charged` | Adds a charge once per `charge_id`. |
| `contact.opt_out`, `contact.opt_in` | Sets the opt out of the number. |
| `templates.approved` and the other `templates.*` events | Adds or removes the channel the template is approved on. |

Events of another account, found in `payload.account_id`, are kept in a short list and not applied.

## What to check

- The secret is read from `SENT_DM_WEBHOOK_SECRET`. A comma separated list accepts several secrets while one is rotated. With none set the handler answers `503`.
- Code: [`src/webhook.ts`](../src/webhook.ts), [`src/signature.ts`](../src/signature.ts), [`src/ingest.ts`](../src/ingest.ts), the route in [`app/webhooks/sent/route.ts`](../app/webhooks/sent/route.ts) and the 500 answer in [`server/next-handler.ts`](../server/next-handler.ts).

Related: [suggested replies](how-do-i-handle-suggested-replies.md), [cost and charges](how-do-i-find-out-what-an-rcs-message-costs.md), [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md), [security](security.md)
