# How do I check whether a number can receive RCS?

Ask the Sent API about the number: `GET /v3/contacts?phone=` returns the contact with `available_channels` (a comma separated list such as `sms,rcs`) and `default_channel`. RCS availability is a property of each recipient, so the account having an RCS agent is only half of the answer. A `404` means Sent has not met the number yet: it learns the channels of a number the first time it sees it.

## 1. Read the contact

`sent.contact(phone)` makes that call and turns the answer into a `Recipient`. A 404 becomes `UNKNOWN_RECIPIENT` (`known: false`), which is not an error. `expectedRoute` combines it with the account side and a mode and says what a send will probably do.

```ts
import SentDm from '@sentdm/sentdm';
import { createSent, expectedRoute, normalizePhone } from 'rcs-rich-cards';

const client = new SentDm({ apiKey: process.env.SENT_DM_API_KEY, baseURL: process.env.SENT_BASE_URL, maxRetries: 0 });
const sent = createSent(client);

const capability = await sent.channels();
console.log('account RCS agent:', capability.rcs.state);

for (const input of ['+1 212 555 0142', '+12125550143']) {
  const phone = normalizePhone(input);
  if (!phone) throw new Error(`${input} is not an international number`);
  const recipient = await sent.contact(phone);
  console.log(phone, recipient.known ? recipient.availableChannels.join(',') : 'not met yet', recipient.defaultChannel);
  for (const mode of ['auto', 'rcs'] as const) console.log('  ', mode, expectedRoute(capability, recipient, mode));
}
```

The result is a prediction. Sent decides at send time, and a number can be listed with RCS and still fall back when the handset is offline or the carrier cannot take the message.

## 2. The same call over HTTP

```ts
const phone = '+12125550142';
const base = process.env.SENT_BASE_URL ?? 'https://api.sent.dm';
const response = await fetch(`${base}/v3/contacts?phone=${encodeURIComponent(phone)}`, { headers: { 'x-api-key': process.env.SENT_DM_API_KEY ?? '' } });
if (response.status === 404) console.log('Sent has not met this number yet');
else console.log((await response.json() as { data: { contacts: { available_channels: string; default_channel: string }[] } }).data.contacts[0]);
```

A nonblank `phone` selects a single contact and skips the other filters and paging. A number Sent has not met reads as unknown, and the first send decides.

## 3. Try it on the mock

The mock lists RCS for `+12125550142` and not for `+12125550143`, and creates a contact when it first hears from a number. This script creates both contacts with an inbound message that is not delivered to any webhook, then reads them.

```ts
import SentDm from '@sentdm/sentdm';
import { startMock } from '../scripts/mock-sent.ts';
import { createSent } from 'rcs-rich-cards';

const mock = await startMock({ port: 0, webhookSecret: 'unused', webhookUrl: '' });
const sent = createSent(new SentDm({ apiKey: 'mock-api-key-for-the-offline-demo', baseURL: mock.url, maxRetries: 0 }));
console.log('before:', (await sent.contact('+12125550143')).known);
for (const from of ['+12125550142', '+12125550143']) await fetch(`${mock.url}/__mock/inbound`, { method: 'POST', body: JSON.stringify({ from, text: 'hello', deliver: false }) });
for (const phone of ['+12125550142', '+12125550143']) console.log(phone, (await sent.contact(phone)).availableChannels);
await fetch(`${mock.url}/__mock/numbers`, { method: 'POST', body: JSON.stringify({ phone: '+12125550143', rcs: true }) });
console.log('after listing RCS:', (await sent.contact('+12125550143')).availableChannels);
await mock.close();
```

## What to check

- The account side is the RCS agent, see [the account page](how-do-i-see-whether-my-account-has-an-rcs-agent.md). With no active agent `expectedRoute` says `sms` for `auto` and `refused` for `rcs`.
- A contact with `opt_out` true is `refused` whatever the mode. Sent filters the message with `BUSINESS_004`.
- `default_channel` names one channel for the number. Do not read it as a promise of RCS delivery.
- Parsing is in [`src/capability.ts`](../src/capability.ts) and the call in [`src/sent.ts`](../src/sent.ts). The console shows the prediction before a send from `GET /api/recipient` in [`server/api.ts`](../server/api.ts).

Related: [account RCS agent](how-do-i-see-whether-my-account-has-an-rcs-agent.md), [fall back to SMS](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [send an RCS card](how-do-i-send-an-rcs-card.md), [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md)
