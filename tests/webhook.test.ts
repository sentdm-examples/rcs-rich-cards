import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { reminderCard } from '../src/examples.ts';
import { MAX_BODY_BYTES } from '../src/http.ts';
import { createSender } from '../src/send.ts';
import { signPayload } from '../src/signature.ts';
import type { Sent } from '../src/sent.ts';
import { createMemoryStore, type Store, type TemplateRecord } from '../src/store.ts';
import { toTemplatePayload } from '../src/compose.ts';
import { createAccountId, createWebhook } from '../src/webhook.ts';
import { fakeSecret } from './helpers';
import { instrument } from './support.ts';

const SECRET = fakeSecret('webhook-test-secret-0123456789abc');
const OTHER_SECRET = fakeSecret('some-other-secret-0123456789abcdef');
const ACCOUNT = '7ba7b820-9dad-11d1-80b4-00c04fd430c8';
const NOW_MS = 1_700_000_000_000;
const NOW_S = NOW_MS / 1000;
const PHONE = '+12125550142';

const statusBody = (messageId: string, status: string, channel: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ field: 'message', event: `message.${status.toLowerCase()}`, timestamp: '2025-10-31T10:10:42Z', payload: { account_id: ACCOUNT, message_id: messageId, outbound_number: PHONE, message_status: status, channel, ...extra } });

const signed = (body: string, id: string, options: { secret?: string; timestamp?: number; headers?: Record<string, string> } = {}) => {
  const timestamp = String(options.timestamp ?? NOW_S);
  return new Request('http://localhost/webhooks/sent', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(body, id, timestamp, options.secret ?? SECRET), ...options.headers },
  });
};

function setup(over: { accountId?: () => Promise<string>; secrets?: string[]; store?: Store } = {}) {
  const store = over.store ?? createMemoryStore();
  const handle = createWebhook({ store, accountId: over.accountId ?? (async () => ACCOUNT), secrets: () => over.secrets ?? [SECRET], now: () => NOW_MS });
  return { store, handle };
}

describe('refusals', () => {
  test('405 for GET, with the allowed method', async () => {
    const { handle } = setup();
    const response = await handle(new Request('http://localhost/webhooks/sent'));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
    assert.equal((await handle(new Request('http://localhost/webhooks/sent', { method: 'PUT', body: '{}' }))).status, 405);
  });

  test('503 when no secret is configured, before the body is read', async () => {
    const { handle } = setup({ secrets: [] });
    const response = await handle(signed(statusBody('m1', 'DELIVERED', 'sms'), 'evt-1'));
    assert.equal(response.status, 503);
  });

  test('401 with the same body for missing headers, a bad signature and an old timestamp', async () => {
    const { handle, store } = setup();
    const body = statusBody('m1', 'DELIVERED', 'sms');
    const bare = new Request('http://localhost/webhooks/sent', { method: 'POST', body });
    const wrongSecret = signed(body, 'evt-1', { secret: OTHER_SECRET });
    const old = signed(body, 'evt-2', { timestamp: NOW_S - 301 });
    const future = signed(body, 'evt-3', { timestamp: NOW_S + 301 });
    const changed = signed(body, 'evt-4', { headers: { 'webhook-signature': signPayload(`${body} `, 'evt-4', String(NOW_S), SECRET) } });
    const garbage = signed(body, 'evt-5', { headers: { 'webhook-signature': 'not a signature' } });
    const texts: string[] = [];
    for (const request of [bare, wrongSecret, old, future, changed, garbage]) {
      const response = await handle(request);
      assert.equal(response.status, 401);
      texts.push(await response.text());
    }
    assert.equal(new Set(texts).size, 1);
    assert.equal(JSON.parse(texts[0] as string).error, 'Invalid signature');
    assert.equal(await store.getMessage('m1'), null);
    assert.equal(await store.claimEvent('evt-1', 'x'), true);
  });

  test('the edge of the replay window is accepted', async () => {
    const { handle } = setup();
    assert.equal((await handle(signed(statusBody('m1', 'DELIVERED', 'sms'), 'evt-1', { timestamp: NOW_S - 300 }))).status, 200);
  });

  test('413 for a body over 100000 bytes, signed or not', async () => {
    const { handle } = setup();
    const big = JSON.stringify({ field: 'message', pad: 'x'.repeat(MAX_BODY_BYTES) });
    assert.ok(big.length > MAX_BODY_BYTES);
    assert.equal((await handle(signed(big, 'evt-big'))).status, 413);
    assert.equal((await handle(new Request('http://localhost/webhooks/sent', { method: 'POST', body: big }))).status, 413);
    const exact = JSON.stringify({ field: 'x', pad: 'x'.repeat(MAX_BODY_BYTES - 30) });
    assert.ok(exact.length <= MAX_BODY_BYTES);
    assert.equal((await handle(signed(exact, 'evt-exact'))).status, 200);
  });

  test('a v1 style signature with another secret in the list passes (rotation)', async () => {
    const { handle } = setup({ secrets: [OTHER_SECRET, SECRET] });
    assert.equal((await handle(signed(statusBody('m1', 'DELIVERED', 'sms'), 'evt-1'))).status, 200);
  });
});

describe('what is ignored with a 200', () => {
  test('a signed body that is not JSON', async () => {
    const { handle } = setup();
    const response = await handle(signed('this is not json', 'evt-1'));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, ignored: 'not json' });
  });

  test('a signed event of a kind this app does not use, and it does not claim the id', async () => {
    const { handle, store } = setup();
    const response = await handle(signed(JSON.stringify({ field: 'call', event: 'call.completed', payload: {} }), 'evt-1'));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, ignored: 'not an event this app uses' });
    assert.equal(await store.claimEvent('evt-1', 'x'), true);
  });

  test('an event of another account is ignored, kept in the unattributed list and never applied', async () => {
    const { handle, store } = setup();
    const body = JSON.stringify({ field: 'message', event: 'message.delivered', timestamp: '2025-10-31T10:10:42Z', payload: { account_id: '11111111-2222-3333-4444-555555555555', message_id: 'm-other', message_status: 'DELIVERED', channel: 'sms' } });
    const response = await handle(signed(body, 'evt-other'));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, ignored: 'another account' });
    assert.equal(await store.getMessage('m-other'), null);
    const [row] = await store.listUnattributed(10);
    assert.ok(row);
    assert.equal(row.eventId, 'evt-other');
    assert.equal(row.accountId, '11111111-2222-3333-4444-555555555555');
    assert.equal(row.event, 'status');
    assert.equal(row.reason, 'the event belongs to another account');
    assert.equal(row.body, body);
    assert.equal(row.receivedAt, new Date(NOW_MS).toISOString());
    assert.equal(await store.claimEvent('evt-other', 'x'), true, 'an event of another account does not claim its id');
  });

  test('an event that names no account is kept too, with its own reason', async () => {
    const { handle, store } = setup();
    const body = JSON.stringify({ field: 'message', event: 'message.delivered', payload: { message_id: 'm-none', message_status: 'DELIVERED', channel: 'sms' } });
    assert.equal((await handle(signed(body, 'evt-none'))).status, 200);
    const [row] = await store.listUnattributed(10);
    assert.equal(row?.accountId, null);
    assert.equal(row?.reason, 'the event names no account');
  });

  test('the stored body of an unattributed event is cut at 20000 characters', async () => {
    const { handle, store } = setup();
    const body = JSON.stringify({ field: 'message', event: 'message.delivered', payload: { account_id: 'other', message_id: 'm', message_status: 'DELIVERED', channel: 'sms', body: 'x'.repeat(40_000) } });
    await handle(signed(body, 'evt-long'));
    assert.equal((await store.listUnattributed(1))[0]?.body.length, 20_000);
  });

  test('the account is matched in lower case', async () => {
    const { handle, store } = setup();
    assert.equal((await handle(signed(statusBody('m1', 'DELIVERED', 'sms', { account_id: ACCOUNT.toUpperCase() }), 'evt-1'))).status, 200);
    assert.ok(await store.getMessage('m1'));
    assert.equal((await store.listUnattributed(10)).length, 0);
  });
});

describe('applying and deduplicating', () => {
  test('an event of this account is applied and answers applied', async () => {
    const { handle, store } = setup();
    const response = await handle(signed(statusBody('m1', 'DELIVERED', 'rcs', { body: 'Hello' }), 'evt-1'));
    assert.deepEqual(await response.json(), { ok: true, applied: true });
    const message = await store.getMessage('m1');
    assert.equal(message?.status, 'DELIVERED');
    assert.equal(message?.channel, 'rcs');
    assert.equal(message?.to, PHONE);
  });

  test('a duplicate delivery, with the same webhook-id, is applied once', async () => {
    const writes: string[] = [];
    const store = instrument(createMemoryStore(), { beforeSaveMessage: (message) => void writes.push(message.id) });
    const { handle } = setup({ store });
    const body = statusBody('m1', 'DELIVERED', 'rcs');
    const first = await handle(signed(body, 'evt-dup'));
    const second = await handle(signed(body, 'evt-dup'));
    const third = await handle(signed(body, 'evt-dup'));
    assert.deepEqual(await first.json(), { ok: true, applied: true });
    assert.deepEqual(await second.json(), { ok: true, duplicate: true });
    assert.deepEqual(await third.json(), { ok: true, duplicate: true });
    assert.deepEqual(writes, ['m1']);
  });

  test('a duplicate of a charge does not add the price twice', async () => {
    const { handle, store } = setup();
    await handle(signed(statusBody('m1', 'DELIVERED', 'sms'), 'evt-1'));
    const charge = JSON.stringify({ field: 'message', event: 'message.charged', payload: { account_id: ACCOUNT, message_id: 'm1', charge_id: 'chg-1', price: 0.5 } });
    for (let i = 0; i < 3; i += 1) assert.equal((await handle(signed(charge, 'evt-charge'))).status, 200);
    assert.equal((await store.getMessage('m1'))?.price, 0.5);
    // The same charge under another delivery id is ignored by the charge id.
    const again = await handle(signed(charge, 'evt-charge-2'));
    assert.deepEqual(await again.json(), { ok: true, ignored: true });
    assert.equal((await store.getMessage('m1'))?.price, 0.5);
  });

  test('a version 1 delivery is a duplicate when its body is, whatever event id, delivery id or timestamp its headers carry', async () => {
    const { handle } = setup();
    const body = statusBody('m1', 'DELIVERED', 'sms');
    const v1 = (signedId: string, eventId: string, at = NOW_S) =>
      new Request('http://localhost/webhooks/sent', {
        method: 'POST',
        body,
        headers: { 'x-webhook-id': signedId, 'x-webhook-timestamp': String(at), 'x-webhook-signature': signPayload(body, signedId, String(at), SECRET), 'x-webhook-event-id': eventId },
      });
    assert.deepEqual(await (await handle(v1('delivery-a', 'event-1'))).json(), { ok: true, applied: true });
    assert.deepEqual(await (await handle(v1('delivery-b', 'event-1'))).json(), { ok: true, duplicate: true });
    // A captured delivery replayed with another event id header, which the signature does not cover, cannot be made to count as a new event.
    assert.deepEqual(await (await handle(v1('delivery-a', 'event-forged'))).json(), { ok: true, duplicate: true });
    assert.deepEqual(await (await handle(v1('delivery-c', 'event-2', NOW_S + 5))).json(), { ok: true, duplicate: true });
  });

  test('an event that fails to apply releases the claim, rejects, and the redelivery is applied', async () => {
    let failures = 1;
    const store = instrument(createMemoryStore(), {
      beforeSaveMessage: () => {
        if (failures-- > 0) throw new Error('disk is full');
      },
    });
    const { handle } = setup({ store });
    const body = statusBody('m1', 'DELIVERED', 'sms');
    await assert.rejects(handle(signed(body, 'evt-retry')), /disk is full/);
    assert.equal(await store.getMessage('m1'), null);
    const redelivery = await handle(signed(body, 'evt-retry'));
    assert.equal(redelivery.status, 200);
    assert.deepEqual(await redelivery.json(), { ok: true, applied: true });
    assert.equal((await store.getMessage('m1'))?.status, 'DELIVERED');
    assert.deepEqual(await (await handle(signed(body, 'evt-retry'))).json(), { ok: true, duplicate: true });
  });

  test('a lookup of the account id that fails rejects, so the route answers 500', async () => {
    const { handle, store } = setup({
      accountId: async () => {
        throw new Error('Sent is unreachable');
      },
    });
    await assert.rejects(handle(signed(statusBody('m1', 'DELIVERED', 'sms'), 'evt-1')), /Sent is unreachable/);
    assert.equal(await store.getMessage('m1'), null);
    assert.equal(await store.claimEvent('evt-1', 'x'), true);
  });

  test('replies and opt outs arrive through the same door', async () => {
    const { handle, store } = setup();
    const reply = JSON.stringify({ field: 'message', event: 'message.received', payload: { account_id: ACCOUNT, message_id: 'in-1', inbound_number: PHONE, text: 'STOP', channel: 'rcs', received_at: '2025-10-31T10:10:40Z' } });
    assert.equal((await handle(signed(reply, 'evt-in'))).status, 200);
    assert.equal((await store.getOptOut(PHONE))?.optedOut, true);
    assert.equal((await store.listReplies(10))[0]?.optOut, true);
  });
});

describe('ordering', () => {
  test('a status event that arrives before the send was stored leaves a stub that the send fills in', async () => {
    const store = createMemoryStore();
    const { handle } = setup({ store });
    const definition = reminderCard;
    const template: TemplateRecord = {
      id: 'tpl-local',
      definition,
      payload: toTemplatePayload(definition),
      sentId: 'sent-template-1',
      status: 'APPROVED',
      channels: ['sms', 'rcs'],
      simulated: false,
      createdAt: '2025-10-31T10:00:00.000Z',
      updatedAt: '2025-10-31T10:00:00.000Z',
    };
    await store.saveTemplate(template);

    const messageId = 'msg-ordering-1';
    let stubSeen: { sendId: string; status: string } | null = null;
    const sent: Sent = {
      async me() {
        return { id: ACCOUNT, name: null };
      },
      async channels() {
        throw new Error('not used');
      },
      async contact() {
        throw new Error('not used');
      },
      async createTemplate() {
        throw new Error('not used');
      },
      async getTemplate() {
        throw new Error('not used');
      },
      async getMessage() {
        throw new Error('not used');
      },
      async send() {
        // The delivered event beats the answer to POST /v3/messages.
        const response = await handle(signed(statusBody(messageId, 'DELIVERED', 'rcs', { body: 'Hi Maya, this is a reminder' }), 'evt-early'));
        assert.equal(response.status, 200);
        const stub = await store.getMessage(messageId);
        stubSeen = stub ? { sendId: stub.sendId, status: stub.status } : null;
        assert.deepEqual(await store.listMessages(10), [], 'a stub is not listed');
        return { status: 'QUEUED', templateId: 'sent-template-1', requestId: null, recipients: [{ messageId, to: PHONE, channel: null, body: 'Hi Maya, this is a reminder' }] };
      },
    };
    const sender = createSender({ sent, store, now: () => NOW_MS, sleep: async () => undefined });
    const send = await sender.send({ requestId: 'req-ordering-0001', templateId: 'tpl-local', to: PHONE, mode: 'auto' });
    assert.equal(send.error, null);
    assert.equal(send.state, 'accepted');
    assert.deepEqual(stubSeen, { sendId: '', status: 'DELIVERED' });

    const message = await store.getMessage(messageId);
    assert.ok(message);
    assert.equal(message.sendId, send.id);
    assert.equal(message.status, 'DELIVERED', 'the status of the early event is kept');
    assert.equal(message.channel, 'rcs');
    assert.deepEqual(message.attempts, ['rcs']);
    assert.equal(message.body, 'Hi Maya, this is a reminder');
    assert.deepEqual((await store.listMessages(10)).map((m) => m.id), [messageId]);
  });
});

describe('createAccountId', () => {
  test('reads once and keeps the answer, in lower case', async () => {
    let calls = 0;
    const account = createAccountId(async () => {
      calls += 1;
      return { id: 'ABC-123' };
    });
    assert.equal(await account(), 'abc-123');
    assert.equal(await account(), 'abc-123');
    assert.equal(calls, 1);
  });

  test('concurrent callers share one read', async () => {
    let calls = 0;
    const gate = Promise.withResolvers<void>();
    const account = createAccountId(async () => {
      calls += 1;
      await gate.promise;
      return { id: 'abc' };
    });
    const all = Promise.all([account(), account(), account()]);
    gate.resolve();
    assert.deepEqual(await all, ['abc', 'abc', 'abc']);
    assert.equal(calls, 1);
  });

  test('a read that fails is not kept', async () => {
    let calls = 0;
    const account = createAccountId(async () => {
      calls += 1;
      if (calls === 1) throw new Error('down');
      return { id: 'abc' };
    });
    await assert.rejects(account(), /down/);
    assert.equal(await account(), 'abc');
    assert.equal(calls, 2);
  });

  test('an answer without an id is an error and is not kept', async () => {
    let id = '';
    const account = createAccountId(async () => ({ id }));
    await assert.rejects(account(), /did not say which account/);
    id = 'abc';
    assert.equal(await account(), 'abc');
  });

  test('a fixed id is used without a read', async () => {
    const account = createAccountId(async () => {
      throw new Error('must not be called');
    }, 'FIXED-ID');
    assert.equal(await account(), 'fixed-id');
  });
});
