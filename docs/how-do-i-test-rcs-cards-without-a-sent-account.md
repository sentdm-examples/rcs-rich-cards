# How do I test RCS cards without a Sent account?

Run the offline mock of Sent that ships in this repo, which needs no RCS agent and no real phone: `npm run demo` starts it together with the console, `npm run mock:sent` starts only the mock, and `startMock` starts it inside a test. Point the app or the SDK at it with `SENT_BASE_URL`. The mock is a stand in, not Sent: nothing reaches a phone, the data is sample data and the state lives in memory.

## 1. Run the whole demo

```bash
npm install
npm run demo
```

The demo needs no `.env` file and no key. It starts the mock and the console with a temporary database, creates the tasting reminder card as a template, sends it to a number with an RCS handset and to a number without one, answers the first as the recipient, and prints where everything is. Ctrl+C stops it and deletes the temporary files.

## 2. Run only the mock

```bash
npm run mock:sent
```

The mock listens on port 4010 (set `PORT_MOCK` to change it). Point an app at it:

```bash
SENT_BASE_URL=http://127.0.0.1:4010 SENT_DM_API_KEY=mock-api-key-for-the-offline-demo npm run dev
```

`MOCK_WEBHOOK_URL` is where the mock posts its signed events and `SENT_DM_WEBHOOK_SECRET` is the secret it signs them with, so use the same value in the app. `MOCK_RCS=unavailable` starts it without an RCS agent. The numbers `+12125550142` (RCS handset) and `+12125550143` (no RCS handset) are the ones to use.

## 3. The control routes

They are not part of Sent. Each one is a `POST` with a JSON body.

| Route | Body | Effect |
| --- | --- | --- |
| `/__mock/mode` | `{"rcs":"capable"}` or `{"rcs":"unavailable"}` | `GET /v3/channels` reports an active agent or `rcs: null`. |
| `/__mock/numbers` | `{"phone":"+12125550143","rcs":true}` | Lists RCS for a number, or stops listing it. |
| `/__mock/inbound` | `{"from":"+12125550142","text":"Tapped: Confirm","channel":"rcs"}` | A message from a contact, with its signed webhook. `duplicate` posts it twice, `deliver: false` posts nothing. |
| `/__mock/reroute` | `{"times":1}` | The next RCS attempt fails and Sent reroutes the message to SMS under the same message id. |
| `/__mock/status` | `{"messageId":"...","status":"FAILED","channel":"rcs","reasonCode":"DELIVERY_007"}` | Sets a status and posts its event. |
| `/__mock/faults` | `{"api":"messages","status":503,"times":1}` | Fails or delays the next requests. `webhookStatus` fails webhook deliveries. |
| `/__mock/template` | `{"templateId":"...","channel":"rcs","status":"REJECTED"}` | Posts a template event for one channel. |
| `/__mock/charges` | `{"events":false}` | Stops posting `message.charged`, as Sent does for a webhook that does not name `charged`. The price stays on `GET /v3/messages/{id}`. `MOCK_CHARGE_EVENTS=false` starts the mock that way. |

```bash
curl -X POST http://127.0.0.1:4010/__mock/mode -d '{"rcs":"unavailable"}'
curl -X POST http://127.0.0.1:4010/__mock/reroute -d '{"times":1}'
curl http://127.0.0.1:4010/__mock/state
```

`/__mock/clear` forgets messages, templates and contacts, and `/__mock/requests` lists the requests it served.

## 4. Use it in a test

`startMock` returns the server with its `url`, so a test can read the account the way the app does. Port 0 picks a free port.

```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import SentDm from '@sentdm/sentdm';
import { startMock } from '../scripts/mock-sent.ts';
import { createSent } from 'rcs-rich-cards';

test('the account answers with and without an RCS agent', async () => {
  const mock = await startMock({ port: 0, webhookSecret: 'unused', webhookUrl: '' });
  try {
    const sent = createSent(new SentDm({ apiKey: 'mock-api-key-for-the-offline-demo', baseURL: mock.url, maxRetries: 0 }));
    assert.equal((await sent.channels()).rcs.state, 'active');
    await fetch(`${mock.url}/__mock/mode`, { method: 'POST', body: JSON.stringify({ rcs: 'unavailable' }) });
    assert.equal((await sent.channels()).rcs.state, 'missing');
    assert.equal((await sent.contact('+12125550143')).known, false);
  } finally {
    await mock.close();
  }
});
```

Run it with `npx tsx --test` and the path of the file. The test suite of this repo builds its stacks the same way in `tests/helpers.ts`, with a receiver that hands the mock's webhooks to `createWebhook`.

## What the mock reproduces

- The v3 envelopes and field names of the endpoints the library calls, and the template rules of the template reference, checked on `POST /v3/templates`.
- A template that is approved a moment later, per channel, with its `templates.approved` events.
- A send that answers `202` with a message id, an Idempotency-Key replay with `Idempotent-Replayed`, `CONFLICT_005`, a 429 with `Retry-After` and an uncertain 5xx on request.
- The status events in order, the SMS fallback for a number without RCS, the reroute under the same message id, the charge event and opt out events.
- Webhooks signed with the Standard Webhooks scheme, posted once and never retried.

It differs from Sent on purpose: a send to an unknown number creates the contact, the prices are sample figures and only the behaviors above exist. A green run proves the app against this reading of the docs, not that Sent accepts it. See [going live](going-live.md) for the real account.

## What to check

- The console shows a stand in banner when `SENT_BASE_URL` is set to anything but the real API.
- The mock is [`scripts/mock-sent.ts`](../scripts/mock-sent.ts), the demo [`scripts/demo.ts`](../scripts/demo.ts) and the test helpers [`tests/helpers.ts`](../tests/helpers.ts).

Related: [send an RCS card](how-do-i-send-an-rcs-card.md), [fall back to SMS](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [suggested replies](how-do-i-handle-suggested-replies.md), [manual test plan](manual-test-plan.md)
