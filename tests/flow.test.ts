import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { EXAMPLES, reminderCard, roastsCarousel, shippedCard } from '../src/examples.ts';
import type { RichMessage } from '../src/model.ts';
import type { MessageRecord, TemplateRecord } from '../src/store.ts';
import { NO_RCS_NUMBER, RCS_NUMBER } from '../scripts/mock-sent';
import { OTHER_PHONE, type Stack, stack, until } from './helpers';

// The whole path against the mock of Sent: publish a template, wait for its approval to arrive as signed webhooks, send, and watch the status events
// and the replies come back over real HTTP. Both modes of the RCS agent.

async function ready(s: Stack, definition: RichMessage): Promise<TemplateRecord> {
  const record = await s.sender.publish(definition);
  return until(async () => {
    const current = await s.store.getTemplate(record.id);
    return current?.channels.includes('sms') && current.channels.includes('rcs') ? current : null;
  }, 'the template to be approved on sms and rcs');
}

const terminal = (s: Stack, id: string, status: string) => until(async () => ((await s.store.getMessage(id))?.status === status ? await s.store.getMessage(id) : null), `message ${status}`);

describe('RCS agent active', () => {
  let s: Stack;
  before(async () => {
    s = await stack({ rcs: 'capable' });
  });
  after(() => s.stop());

  test('a card is published, approved by webhook, sent on RCS and delivered with its price', async () => {
    const template = await ready(s, reminderCard);
    assert.equal(template.status, 'APPROVED');
    const send = await s.sender.send({ requestId: 'req-card-rcs-0001', templateId: template.id, to: RCS_NUMBER, mode: 'auto' });
    assert.equal(send.state, 'accepted');
    const [message] = await s.store.listMessages(10);
    assert.ok(message);
    assert.equal(message.requestedChannel, 'sent');
    const delivered = await terminal(s, message.id, 'DELIVERED');
    assert.equal(delivered.channel, 'rcs');
    assert.deepEqual(delivered.attempts, ['rcs']);
    assert.match(delivered.body ?? '', /Please confirm that you can come/);
    const priced = await until(async () => {
      const current = await s.store.getMessage(message.id);
      return current && current.price !== null ? current : null;
    }, 'the charge');
    assert.equal(priced.charges.length, 1);
  });

  test('the RCS text the mock stored is the rcs body: no title, no footer, no opt out line', async () => {
    const [message] = await s.store.listMessages(1);
    assert.ok(message?.body);
    assert.doesNotMatch(message.body, /Reply STOP/);
    assert.doesNotMatch(message.body, /Tasting tomorrow/);
  });

  test('automatic routing falls back to SMS for a number Sent does not list RCS for, and the SMS text is the readable one', async () => {
    const template = await ready(s, shippedCard);
    await s.sender.send({ requestId: 'req-card-sms-0001', templateId: template.id, to: NO_RCS_NUMBER, mode: 'auto' });
    const message = (await s.store.listMessages(10)).find((m) => m.to === NO_RCS_NUMBER) as MessageRecord;
    const delivered = await terminal(s, message.id, 'DELIVERED');
    assert.equal(delivered.channel, 'sms');
    assert.match(delivered.body ?? '', /Track order: https:\/\/example\.com\/track/);
    assert.match(delivered.body ?? '', /Reschedule: reply RESCHEDULE/);
    assert.match(delivered.body ?? '', /Reply STOP to opt out\./);
  });

  test('a message that RCS fails is rerouted to SMS under the same id, and the failure does not end it', async () => {
    const template = await ready(s, { ...shippedCard, name: 'Harbor Coffee order shipped again' });
    await s.control('reroute', { times: 1 });
    await s.sender.send({ requestId: 'req-card-reroute-0001', templateId: template.id, to: OTHER_PHONE, mode: 'auto' });
    const message = (await s.store.listMessages(10)).find((m) => m.to === OTHER_PHONE) as MessageRecord;
    const delivered = await terminal(s, message.id, 'DELIVERED');
    assert.equal(delivered.channel, 'sms');
    assert.deepEqual(delivered.attempts, ['rcs', 'sms']);
    assert.equal(delivered.reasonCode, null);
  });

  test('pinned to SMS the card goes out as SMS and pinned to RCS it stays on RCS', async () => {
    const template = await ready(s, { ...reminderCard, name: 'Harbor Coffee tasting reminder pinned' });
    await s.sender.send({ requestId: 'req-card-pin-sms-001', templateId: template.id, to: RCS_NUMBER, mode: 'sms' });
    await s.sender.send({ requestId: 'req-card-pin-rcs-001', templateId: template.id, to: RCS_NUMBER, mode: 'rcs' });
    const messages = (await s.store.listMessages(10)).filter((m) => m.to === RCS_NUMBER && m.requestedChannel !== 'sent');
    const sms = messages.find((m) => m.requestedChannel === 'sms') as MessageRecord;
    const rcs = messages.find((m) => m.requestedChannel === 'rcs') as MessageRecord;
    assert.equal((await terminal(s, sms.id, 'DELIVERED')).channel, 'sms');
    assert.equal((await terminal(s, rcs.id, 'DELIVERED')).channel, 'rcs');
  });

  test('pinned to RCS for a number without an RCS handset fails and never falls back', async () => {
    const template = await ready(s, { ...reminderCard, name: 'Harbor Coffee tasting reminder strict' });
    await s.sender.send({ requestId: 'req-card-strict-0001', templateId: template.id, to: NO_RCS_NUMBER, mode: 'rcs' });
    const message = (await s.store.listMessages(10)).find((m) => m.to === NO_RCS_NUMBER && m.requestedChannel === 'rcs') as MessageRecord;
    const failed = await terminal(s, message.id, 'FAILED');
    assert.equal(failed.channel, 'rcs');
    assert.equal(failed.reasonCode, 'DELIVERY_007');
  });

  test('a chip tap and a typed reply word both reach the inbox with the action they match', async () => {
    const template = await ready(s, { ...reminderCard, name: 'Harbor Coffee tasting reminder replies' });
    const phone = '+12125550150';
    await s.sender.send({ requestId: 'req-card-reply-0001', templateId: template.id, to: phone, mode: 'auto' });
    await s.control('inbound', { from: phone, text: 'Tapped: Confirm', channel: 'rcs' });
    await s.control('inbound', { from: phone, text: 'reschedule', channel: 'sms' });
    await s.control('inbound', { from: phone, text: 'Is parking free?', channel: 'sms' });
    const replies = await until(async () => {
      const found = (await s.store.listReplies(20)).filter((reply) => reply.from === phone);
      return found.length === 3 ? found : null;
    }, 'three replies');
    const byText = Object.fromEntries(replies.map((reply) => [reply.text, reply]));
    assert.equal(byText['Tapped: Confirm']?.actionLabel, 'Confirm');
    assert.equal(byText['Tapped: Confirm']?.via, 'label');
    assert.equal(byText.reschedule?.actionLabel, 'Reschedule');
    assert.equal(byText.reschedule?.via, 'label');
    assert.equal(byText['Is parking free?']?.actionLabel, null);
    assert.ok(replies.every((reply) => reply.sendId !== null));
  });

  test('STOP on RCS opts the number out, and a send to it is refused without a call to Sent', async () => {
    const template = await ready(s, { ...reminderCard, name: 'Harbor Coffee tasting reminder stop' });
    const phone = '+12125550151';
    await s.sender.send({ requestId: 'req-card-stop-0001', templateId: template.id, to: phone, mode: 'auto' });
    await s.control('inbound', { from: phone, text: 'STOP', channel: 'rcs' });
    await until(async () => (await s.store.getOptOut(phone))?.optedOut === true, 'the opt out');
    const before = s.mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/v3/messages').length;
    await assert.rejects(s.sender.send({ requestId: 'req-card-stop-0002', templateId: template.id, to: phone, mode: 'auto' }), /opted out/);
    assert.equal(s.mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/v3/messages').length, before);
    await s.control('inbound', { from: phone, text: 'START', channel: 'sms' });
    await until(async () => (await s.store.getOptOut(phone))?.optedOut === false, 'the opt in');
  });

  test('a carousel is sent as one message with chips, and its reply word matches the card it names', async () => {
    const template = await ready(s, roastsCarousel);
    const phone = '+12125550152';
    await s.sender.send({ requestId: 'req-carousel-0001', templateId: template.id, to: phone, mode: 'auto' });
    await s.control('inbound', { from: phone, text: 'Order Colombia', channel: 'rcs' });
    await s.control('inbound', { from: phone, text: 'sumatra', channel: 'sms' });
    const replies = await until(async () => {
      const found = (await s.store.listReplies(20)).filter((r) => r.from === phone);
      return found.length === 2 ? found : null;
    }, 'both replies');
    const tap = replies.find((r) => r.text === 'Order Colombia');
    const typed = replies.find((r) => r.text === 'sumatra');
    assert.deepEqual([tap?.actionIndex, tap?.actionLabel, tap?.via], [1, 'Order Colombia', 'label']);
    assert.deepEqual([typed?.actionIndex, typed?.actionLabel, typed?.via], [2, 'Order Sumatra', 'keyword']);
    const messages = (await s.store.listMessages(50)).filter((m) => m.to === phone);
    assert.equal(messages.length, 1);
  });
});

describe('no RCS agent', () => {
  let s: Stack;
  before(async () => {
    s = await stack({ rcs: 'unavailable' });
  });
  after(() => s.stop());

  test('GET /v3/channels reports rcs as null, and the capability says so', async () => {
    const capability = await s.sent.channels();
    assert.equal(capability.rcs.state, 'missing');
    assert.equal(capability.sms.active, 1);
  });

  test('automatic routing sends the readable text as SMS, even to a number that lists RCS', async () => {
    const template = await ready(s, EXAMPLES.reminder);
    await s.sender.send({ requestId: 'req-nocap-auto-0001', templateId: template.id, to: RCS_NUMBER, mode: 'auto' });
    const [message] = await s.store.listMessages(1);
    const delivered = await terminal(s, (message as MessageRecord).id, 'DELIVERED');
    assert.equal(delivered.channel, 'sms');
    assert.match(delivered.body ?? '', /Confirm: reply CONFIRM/);
  });

  test('a send pinned to RCS fails with DELIVERY_003 because no route exists', async () => {
    const template = await ready(s, { ...reminderCard, name: 'Harbor Coffee tasting reminder pinned fail' });
    await s.sender.send({ requestId: 'req-nocap-rcs-0001', templateId: template.id, to: RCS_NUMBER, mode: 'rcs' });
    const message = (await s.store.listMessages(5)).find((m) => m.requestedChannel === 'rcs') as MessageRecord;
    const failed = await terminal(s, message.id, 'FAILED');
    assert.equal(failed.reasonCode, 'DELIVERY_003');
  });
});
