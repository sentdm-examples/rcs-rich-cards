# How do I see whether my account has an RCS agent?

Call `GET /v3/channels` and read `data.rcs`. It is `null` when the account has no RCS agent, otherwise an object with a `status` of `PROVISIONING`, `ACTION_NEEDED`, `PENDING_REVIEW` or `ACTIVE`. An agent that is not `ACTIVE` also carries a `reason_code` from `CHANNEL_001` to `CHANNEL_011` and a `reason` sentence. You cannot send RCS until the agent is `ACTIVE`.

## 1. Read the agent

`sent.channels()` makes the call and `parseChannels` turns `data` into a `Capability`. The state is `active`, `provisioning`, `action-needed`, `missing` (no agent), `unknown` (a status the library does not recognise, which is treated as unable to send), or the state of an agent under review (status `PENDING_REVIEW`).

```ts
import SentDm from '@sentdm/sentdm';
import { createSent } from 'rcs-rich-cards';

const client = new SentDm({ apiKey: process.env.SENT_DM_API_KEY, baseURL: process.env.SENT_BASE_URL, maxRetries: 0 });
const { rcs, sms } = await createSent(client).channels();

console.log('RCS state:', rcs.state, rcs.status, rcs.reasonCode, rcs.reason);
console.log('SMS markets active:', sms.active, 'of', sms.total);
if (rcs.state !== 'active') console.log('Automatic routing sends the readable text as SMS until the agent is ACTIVE.');
```

## 2. The same read without the library

```ts
const base = process.env.SENT_BASE_URL ?? 'https://api.sent.dm';
const response = await fetch(`${base}/v3/channels`, { headers: { 'x-api-key': process.env.SENT_DM_API_KEY ?? '' } });
const { data } = (await response.json()) as { data: { rcs: { status: string; reason_code?: string } | null } };
console.log(data.rcs === null ? 'no RCS agent' : data.rcs.status);
```

## 3. Read each state

`parseChannels` is a pure function, so you can see every state without an account. The reason codes below are the ones the error catalog lists for the RCS statuses.

```ts
import { parseChannels } from 'rcs-rich-cards';

const answers = [
  { rcs: null },
  { rcs: { status: 'PROVISIONING', reason_code: 'CHANNEL_011', reason: 'The channel is being set up.' } },
  { rcs: { status: 'PENDING_REVIEW', reason_code: 'CHANNEL_009', reason: 'The registration is with the carriers.' } },
  { rcs: { status: 'ACTION_NEEDED', reason_code: 'CHANNEL_002', reason: 'The registration came back from review and must be corrected.' } },
  { rcs: { id: '5b8e2f61-7a4c-4d39-9e0b-6c1d3a7f2b84', status: 'ACTIVE', display_name: 'Harbor Coffee Roasters' } },
];
for (const data of answers) {
  const { rcs } = parseChannels(data);
  console.log(rcs.state.padEnd(14), rcs.status ?? 'no agent', rcs.reasonCode ?? '');
}
```

| Status | `reason_code` | Meaning |
| --- | --- | --- |
| `ACTION_NEEDED` | `CHANNEL_001` | Information or documents are missing or were rejected. |
| `ACTION_NEEDED` | `CHANNEL_002` | The registration came back from review and must be corrected. |
| `ACTION_NEEDED` | `CHANNEL_003` | The registration was rejected: an RCS verification or launch is among the causes. Correct it and resubmit, or contact support. |
| `ACTION_NEEDED` | `CHANNEL_004` | The channel was suspended and cannot send. Contact support. |
| `ACTION_NEEDED` | `CHANNEL_005` | Setting the channel up failed. Contact support to retry. |
| `PENDING_REVIEW` | `CHANNEL_009` | The registration is with the registry or the carriers. Wait. |
| `PROVISIONING` | `CHANNEL_010`, `CHANNEL_011` | The registration was approved, or the channel is being set up. Wait. |

`CHANNEL_006` and `CHANNEL_007` concern WhatsApp and `CHANNEL_008` a channel that lost its sender. Do not parse `reason`: Sent says its wording may improve, so branch on `reason_code`.

## Requesting an agent

`POST /v3/channels/rcs` asks for an agent. It records the RCS Agent Order Form that the carriers vet, always answers `202`, and cannot make the approval happen sooner. All fields are required except `opt_in_screenshot_url`, an account has one agent (asking again answers `409`) and the agent starts as `PROVISIONING`. This repo never calls it: register the agent in the dashboard (the **RCS** tab of the Channels page, **Register Agent**) or follow [Managing channels](https://docs.sent.dm/start/guides/managing-channels#rcs) and [Channel setup](https://docs.sent.dm/start/quickstart/channel-setup#enable-rcs). The dashboard also lists the fees of the agent.

## What to check

- An account with no agent reports `data.rcs` as `null`, and every automatic send there goes out as SMS. The console shows that state and the card still previews both channels.
- On the mock, `POST /__mock/mode` with `{"rcs":"unavailable"}` makes `GET /v3/channels` answer `rcs: null`, and `capable` brings the agent back.
- Parsing is in [`src/capability.ts`](../src/capability.ts) and the console reads it from `GET /api/channels` in [`server/api.ts`](../server/api.ts).

Related: [check a number for RCS](how-do-i-check-whether-a-number-can-receive-rcs.md), [fall back to SMS](how-do-i-fall-back-to-sms-when-rcs-is-not-available.md), [going live](going-live.md), [test without an account](how-do-i-test-rcs-cards-without-a-sent-account.md)
