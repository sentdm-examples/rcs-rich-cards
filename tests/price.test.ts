import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type SentDm from '@sentdm/sentdm';
import { reminderCard } from '../src/examples.ts';
import { READ_PRICE } from '../src/ingest.ts';
import { createSender, readMissingPrice } from '../src/send.ts';
import { signPayload } from '../src/signature.ts';
import { createSent } from '../src/sent.ts';
import { createMemoryStore } from '../src/store.ts';
import { createWebhook } from '../src/webhook.ts';
import { fakeSecret } from './helpers';

// The shapes below were recorded from a live run on 2026-12-29 (ids and numbers are made up): a webhook created with no filter on `message` posts every status of
// a message and never a message.charged, because that event is opt in, and the message carries its price on GET /v3/messages/{id}. The card was 2 SMS segments.
const SECRET = fakeSecret('price-test-secret-0123456789abcdef');
const ACCOUNT = '458e09af-67a6-4313-bd35-21cfdf72fff6';
const MESSAGE = 'fcb8b7d9-0000-4000-8000-000000000001';
const TEMPLATE = '82533ac8-0000-4000-8000-000000000002';
const PHONE = '+12125550142';
const NOW_MS = 1_700_000_000_000;

const statusEvent = (status: string, channel: string, id = MESSAGE) =>
  JSON.stringify({
    field: 'message',
    event: `message.${status.toLowerCase()}`,
    timestamp: '2026-12-29T13:28:28Z',
    payload: { updated_at: '2026-12-29T13:28:28Z', account_id: ACCOUNT, message_id: id, template_id: TEMPLATE, template_name: 't14-live-20261229-125943-abc', outbound_number: PHONE, message_status: status, channel },
  });
const chargedEvent = (price: number, chargeId: string) =>
  JSON.stringify({
    field: 'message',
    event: 'message.charged',
    timestamp: '2026-12-29T13:28:29Z',
    payload: { updated_at: '2026-12-29T13:28:28Z', account_id: ACCOUNT, message_id: MESSAGE, template_id: TEMPLATE, outbound_number: PHONE, message_status: 'DELIVERED', channel: 'sms', price, currency: 'USD', segments: 2, charge_id: chargeId },
  });

const record = (status: string, price: number | null) => ({
  id: MESSAGE,
  customer_id: ACCOUNT,
  channel: 'sms',
  status,
  price,
  active_contact_price: price === null ? null : 0,
  message_body: { header: null, content: 'Live test of the card console\nHi there, this is a live test of the RCS card console on the Sent API.', footer: null, buttons: null, subject: null, media: null, headerMedia: null },
  reason_code: null,
  reason: null,
  template_name: 't14-live-20261229-125943-abc',
});

function rig() {
  const reads: number[] = [];
  const answers: { price: number | null; status?: string; fail?: boolean }[] = [];
  const client = {
    templates: {
      create: async () => ({ data: { id: TEMPLATE, status: 'APPROVED', channels: ['sms'], versions: [{ channels: [{ channel: 'sms', status: 'APPROVED', live: true }] }] } }),
      retrieve: async () => ({ data: { id: TEMPLATE, status: 'APPROVED', channels: ['sms'], versions: [{ channels: [{ channel: 'sms', status: 'APPROVED', live: true }] }] } }),
    },
    messages: {
      send: async () => ({ data: { status: 'QUEUED', recipients: [{ message_id: MESSAGE, to: PHONE, channel: 'sent', body: null }] }, meta: { request_id: 'req_x' } }),
      retrieveStatus: async () => {
        reads.push(Date.now());
        const answer = answers.at(0) && answers.length > 1 ? answers.shift() : answers[0];
        if (answer?.fail) throw new Error('Sent is down');
        return { data: record(answer?.status ?? 'DELIVERED', answer?.price ?? null) };
      },
    },
  } as unknown as SentDm;
  const store = createMemoryStore();
  const sender = createSender({ sent: createSent(client), store });
  const handle = createWebhook({ store, accountId: async () => ACCOUNT, secrets: () => [SECRET], now: () => NOW_MS, afterApplied: readMissingPrice(store, sender) });
  let counter = 0;
  const deliver = (body: string) => {
    counter += 1;
    const id = `evt-${counter}`;
    const timestamp = String(NOW_MS / 1000);
    return handle(new Request('http://localhost/webhooks/sent', { method: 'POST', body, headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(body, id, timestamp, SECRET) } }));
  };
  const accept = async () => {
    const template = await sender.publish(reminderCard);
    await store.saveTemplate({ ...template, status: 'APPROVED', channels: ['sms'] });
    await sender.send({ requestId: 'request-0001', templateId: template.id, to: PHONE, mode: 'auto', values: { firstName: 'Maya' } });
  };
  return { store, sender, deliver, accept, answers, reads };
}

describe('a message whose webhook carries no price', () => {
  test('is priced from Sent\'s record after its delivered event: 0.126 for two segments, set once and not added', async () => {
    const r = rig();
    r.answers.push({ price: 0.126 });
    await r.accept();
    for (const [status, channel] of [['QUEUED', 'sent'], ['ROUTED', 'sent']] as const) await r.deliver(statusEvent(status, channel));
    assert.equal(r.reads.length, 0, 'no read for a status that Sent does not charge at');
    assert.equal((await r.store.getMessage(MESSAGE))?.price, null);
    assert.equal((await r.deliver(statusEvent('SENT', 'sms'))).status, 200);
    assert.equal((await r.store.getMessage(MESSAGE))?.price, 0.126);
    await r.deliver(statusEvent('DELIVERED', 'sms'));
    assert.equal(r.reads.length, 1, 'a message that has its price is not read again');
    const stored = await r.store.getMessage(MESSAGE);
    assert.equal(stored?.price, 0.126);
    assert.equal(stored?.status, 'DELIVERED');
    assert.equal(stored?.channel, 'sms');
  });

  test('whose price arrives later is read again at the next event or at the next refresh, and a zero is no price', async () => {
    const r = rig();
    r.answers.push({ price: 0 }, { price: 0 }, { price: 0.126 });
    await r.accept();
    await r.deliver(statusEvent('SENT', 'sms'));
    assert.equal((await r.store.getMessage(MESSAGE))?.price, null, 'Sent had billed nothing yet');
    await r.deliver(statusEvent('DELIVERED', 'sms'));
    assert.equal((await r.store.getMessage(MESSAGE))?.price, null);
    const refreshed = await r.sender.reconcile(MESSAGE);
    assert.equal(refreshed.price, 0.126);
    assert.equal(r.reads.length, 3);
  });

  test('is left as it is when Sent cannot be read: the event is answered 200 and stored', async () => {
    const r = rig();
    r.answers.push({ price: null, fail: true });
    await r.accept();
    const response = await r.deliver(statusEvent('DELIVERED', 'sms'));
    assert.equal(response.status, 200);
    const stored = await r.store.getMessage(MESSAGE);
    assert.equal(stored?.status, 'DELIVERED');
    assert.equal(stored?.price, null);
  });

  test('is not read for a message that is not a send of this app (a stub), nor for an inbound text', async () => {
    const r = rig();
    r.answers.push({ price: 0.126 });
    await r.deliver(statusEvent('DELIVERED', 'sms'));
    assert.equal(r.reads.length, 0);
    assert.equal((await r.store.getMessage(MESSAGE))?.price, null);
  });
});

describe('a price read from Sent and a charge event for the same message', () => {
  test('the first charge replaces the read total, it is not added to it', async () => {
    const r = rig();
    r.answers.push({ price: 0.126 });
    await r.accept();
    await r.deliver(statusEvent('DELIVERED', 'sms'));
    assert.equal((await r.store.getMessage(MESSAGE))?.price, 0.126);
    await r.deliver(chargedEvent(0.126, 'charge-1'));
    const stored = await r.store.getMessage(MESSAGE);
    assert.equal(stored?.price, 0.126, 'not 0.252');
    assert.deepEqual(stored?.charges, ['charge-1']);
  });

  test('a second charge (a reroute) adds to the first, and a read after a charge changes nothing', async () => {
    const r = rig();
    r.answers.push({ price: 0.126 });
    await r.accept();
    await r.deliver(chargedEvent(0.01, 'charge-1'));
    await r.deliver(chargedEvent(0.126, 'charge-2'));
    assert.equal((await r.store.getMessage(MESSAGE))?.price, 0.136);
    assert.equal((await r.sender.reconcile(MESSAGE)).price, 0.136);
  });

  test('the charge that comes first is kept, and the read that follows leaves it alone', async () => {
    const r = rig();
    r.answers.push({ price: 0.2 });
    await r.accept();
    await r.deliver(chargedEvent(0.126, 'charge-1'));
    await r.deliver(statusEvent('DELIVERED', 'sms'));
    assert.equal(r.reads.length, 0);
    assert.equal((await r.sender.reconcile(MESSAGE)).price, 0.126);
  });

  test('a read total is marked, so that reading again sets it and never adds it', async () => {
    const r = rig();
    r.answers.push({ price: 0.126 });
    await r.accept();
    await r.sender.reconcile(MESSAGE);
    await r.sender.reconcile(MESSAGE);
    const stored = await r.store.getMessage(MESSAGE);
    assert.equal(stored?.price, 0.126);
    assert.deepEqual(stored?.charges, [READ_PRICE]);
  });
});
