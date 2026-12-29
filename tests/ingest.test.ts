import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { toTemplatePayload } from '../src/compose.ts';
import type { ChargedEvent, ConsentEvent, ReceivedEvent, StatusEvent, TemplateEvent } from '../src/events.ts';
import { reminderCard, roastsCarousel, shippedCard } from '../src/examples.ts';
import { applyEvent, isRealChannel, observe, stubMessage } from '../src/ingest.ts';
import type { RichMessage } from '../src/model.ts';
import { createMemoryStore, isSendable, type MessageRecord, type SendRecord, type Store, type TemplateRecord } from '../src/store.ts';

const PHONE = '+12125550142';
const ACCOUNT = '7ba7b820-9dad-11d1-80b4-00c04fd430c8';
const NOW = new Date('2025-11-01T00:00:00.000Z');
const t = (minute: number) => `2025-10-31T10:${String(minute).padStart(2, '0')}:00.000Z`;

const seen = (status: string, channel: string, minute: number, extra: Partial<{ body: string | null; reasonCode: string | null; reason: string | null }> = {}) => ({ status, channel, body: null, reasonCode: null, reason: null, at: t(minute), ...extra });

const messageOn = (channel: string, status: string, minute: number, attempts: string[] = isRealChannel(channel) ? [channel] : []): MessageRecord => ({ ...stubMessage('msg-1', PHONE, t(0)), channel, attempts, status, statusAt: t(minute), updatedAt: t(minute) });

describe('observe: the first route', () => {
  test('a stub learns its channel from the first report on a real channel', () => {
    const next = observe(stubMessage('m', PHONE, t(0)), seen('QUEUED', 'rcs', 1));
    assert.equal(next.channel, 'rcs');
    assert.deepEqual(next.attempts, ['rcs']);
    assert.equal(next.status, 'QUEUED');
    assert.equal(next.statusAt, t(1));
  });

  test('a report on the pseudo channel sent or auto is no route: the channel and the attempts stay empty', () => {
    for (const pseudo of ['sent', 'auto']) {
      const next = observe(stubMessage('m', PHONE, t(0)), seen('ROUTED', pseudo, 1));
      assert.equal(next.channel, 'auto', pseudo);
      assert.deepEqual(next.attempts, [], pseudo);
      assert.equal(next.status, 'ROUTED', 'the status still moves forward');
    }
  });

  test('a pseudo channel report does not change a real channel, and moves the status forward only', () => {
    const current = messageOn('rcs', 'QUEUED', 1);
    const next = observe(current, seen('ROUTED', 'sent', 2));
    assert.equal(next.channel, 'rcs');
    assert.equal(next.status, 'ROUTED');
    assert.deepEqual(next.attempts, ['rcs']);
    assert.equal(observe(messageOn('rcs', 'SENT', 2), seen('QUEUED', 'sent', 3)).status, 'SENT');
  });

  test('the channels sms, mms, whatsapp and rcs are real, and only those', () => {
    for (const real of ['sms', 'mms', 'whatsapp', 'rcs']) assert.equal(isRealChannel(real), true, real);
    for (const other of ['sent', 'auto', '', 'email', 'RCS']) assert.equal(isRealChannel(other), false, other);
  });

  test('a message of an unknown channel such as mms is a route like any other', () => {
    const next = observe(stubMessage('m', PHONE, t(0)), seen('SENT', 'mms', 1));
    assert.equal(next.channel, 'mms');
    assert.deepEqual(next.attempts, ['mms']);
  });
});

describe('observe: a reroute', () => {
  test('rcs FAILED, then sms SENT: the sms attempt replaces the failure', () => {
    const failed = messageOn('rcs', 'FAILED', 1);
    const next = observe({ ...failed, reasonCode: 'DELIVERY_007', reason: 'Not RCS capable' }, seen('SENT', 'sms', 2));
    assert.equal(next.channel, 'sms');
    assert.equal(next.status, 'SENT');
    assert.deepEqual(next.attempts, ['rcs', 'sms']);
    assert.equal(next.reasonCode, null);
    assert.equal(next.reason, null);
    assert.equal(next.statusAt, t(2));
  });

  test('the whole path: rcs queued, rcs failed, sms queued, sms sent, sms delivered', () => {
    let message = stubMessage('m', PHONE, t(0));
    message = observe(message, seen('QUEUED', 'sent', 1));
    message = observe(message, seen('QUEUED', 'rcs', 2));
    message = observe(message, seen('FAILED', 'rcs', 3, { reasonCode: 'DELIVERY_007', reason: 'No RCS' }));
    assert.equal(message.status, 'FAILED');
    assert.equal(message.reasonCode, 'DELIVERY_007');
    message = observe(message, seen('QUEUED', 'sms', 4));
    assert.equal(message.channel, 'sms');
    assert.equal(message.status, 'QUEUED');
    assert.equal(message.reasonCode, null);
    message = observe(message, seen('SENT', 'sms', 5));
    message = observe(message, seen('DELIVERED', 'sms', 6, { body: 'Hello by SMS' }));
    assert.equal(message.status, 'DELIVERED');
    assert.equal(message.channel, 'sms');
    assert.deepEqual(message.attempts, ['rcs', 'sms']);
    assert.equal(message.body, 'Hello by SMS');
    assert.equal(message.reasonCode, null);
  });

  test('a report that is the same age as the stored one is a reroute too', () => {
    const next = observe(messageOn('rcs', 'FAILED', 1), seen('QUEUED', 'sms', 1));
    assert.equal(next.channel, 'sms');
  });

  test('an older FAILED on rcs that arrives after the sms SENT does not replace it', () => {
    let message = stubMessage('m', PHONE, t(0));
    message = observe(message, seen('QUEUED', 'rcs', 1));
    message = observe(message, seen('SENT', 'sms', 3));
    assert.equal(message.channel, 'sms');
    assert.equal(message.status, 'SENT');
    const late = observe(message, seen('FAILED', 'rcs', 2, { reasonCode: 'DELIVERY_007' }));
    assert.equal(late.channel, 'sms');
    assert.equal(late.status, 'SENT');
    assert.equal(late.reasonCode, null);
    assert.deepEqual(late.attempts, ['rcs', 'sms']);
  });

  test('an older report on the first channel is still counted as an attempt', () => {
    const message = messageOn('sms', 'SENT', 3, ['sms']);
    const late = observe(message, seen('FAILED', 'rcs', 2));
    assert.deepEqual(late.attempts, ['sms', 'rcs']);
    assert.equal(late.channel, 'sms');
  });

  test('a reroute is not repeated in the attempts', () => {
    let message = observe(stubMessage('m', PHONE, t(0)), seen('FAILED', 'rcs', 1));
    message = observe(message, seen('SENT', 'sms', 2));
    message = observe(message, seen('DELIVERED', 'sms', 3));
    message = observe(message, seen('SENT', 'sms', 2));
    assert.deepEqual(message.attempts, ['rcs', 'sms']);
  });

  test('a reroute back, from sms to rcs, is also the newer attempt', () => {
    const next = observe(messageOn('sms', 'FAILED', 1, ['rcs', 'sms']), seen('QUEUED', 'rcs', 2));
    assert.equal(next.channel, 'rcs');
    assert.deepEqual(next.attempts, ['rcs', 'sms']);
  });
});

describe('observe: the same channel', () => {
  test('moves forward: queued, routed, sent, delivered', () => {
    let message = stubMessage('m', PHONE, t(0));
    for (const [status, minute] of [['QUEUED', 1], ['ROUTED', 2], ['SENT', 3], ['DELIVERED', 4]] as const) {
      message = observe(message, seen(status, 'rcs', minute));
      assert.equal(message.status, status);
    }
    message = observe(message, seen('READ', 'rcs', 5));
    assert.equal(message.status, 'READ');
  });

  test('never moves backward', () => {
    const delivered = messageOn('rcs', 'DELIVERED', 4);
    for (const status of ['QUEUED', 'ROUTED', 'SENT', 'SCHEDULED']) {
      const next = observe(delivered, seen(status, 'rcs', 5));
      assert.equal(next.status, 'DELIVERED', status);
      assert.equal(next.statusAt, t(4), status);
    }
  });

  test('the same status again changes nothing', () => {
    const delivered = messageOn('rcs', 'DELIVERED', 4);
    assert.deepEqual(observe(delivered, seen('DELIVERED', 'rcs', 4)), delivered);
  });

  test('READ is locked', () => {
    const read = messageOn('rcs', 'READ', 5);
    for (const status of ['QUEUED', 'SENT', 'DELIVERED', 'FAILED']) assert.equal(observe(read, seen(status, 'rcs', 6)).status, 'READ', status);
  });

  test('FAILED, BLOCKED, FILTERED and CANCELLED are locked on the same channel', () => {
    for (const locked of ['FAILED', 'BLOCKED', 'FILTERED', 'CANCELLED']) {
      const message = messageOn('sms', locked, 3);
      assert.equal(observe(message, seen('DELIVERED', 'sms', 4)).status, locked, locked);
    }
  });

  test('a status Sent does not use is ignored', () => {
    assert.equal(observe(messageOn('sms', 'SENT', 3), seen('WEIRD', 'sms', 4)).status, 'SENT');
  });

  test('the reason and the body come with the advance, and are not erased by a report that has none', () => {
    let message = messageOn('rcs', 'SENT', 3);
    message = observe(message, seen('FAILED', 'rcs', 4, { reasonCode: 'DELIVERY_013', reason: 'Phone off', body: 'Hello' }));
    assert.equal(message.reasonCode, 'DELIVERY_013');
    assert.equal(message.reason, 'Phone off');
    assert.equal(message.body, 'Hello');
    const again = observe(message, seen('FAILED', 'rcs', 5));
    assert.equal(again.reasonCode, 'DELIVERY_013');
  });

  test('a body arriving without an advance fills an empty body only', () => {
    const delivered = messageOn('rcs', 'DELIVERED', 4);
    const filled = observe(delivered, seen('SENT', 'rcs', 3, { body: 'First text' }));
    assert.equal(filled.body, 'First text');
    assert.equal(filled.status, 'DELIVERED');
    const kept = observe(filled, seen('SENT', 'rcs', 3, { body: 'Other text' }));
    assert.equal(kept.body, 'First text');
  });

  test('updatedAt only moves forward', () => {
    const message = messageOn('rcs', 'DELIVERED', 4);
    assert.equal(observe(message, seen('QUEUED', 'rcs', 1)).updatedAt, t(4));
    assert.equal(observe(message, seen('READ', 'rcs', 9)).updatedAt, t(9));
  });

  test('the record that was passed in is not changed', () => {
    const message = messageOn('rcs', 'FAILED', 1);
    const copy = structuredClone(message);
    observe(message, seen('SENT', 'sms', 2));
    assert.deepEqual(message, copy);
  });
});

const store = () => createMemoryStore();

const status = (over: Partial<StatusEvent> = {}): StatusEvent => ({ kind: 'status', event: 'message.delivered', accountId: ACCOUNT, messageId: 'msg-1', to: PHONE, status: 'DELIVERED', channel: 'rcs', body: null, reasonCode: null, reason: null, at: t(5), ...over });
const charged = (over: Partial<ChargedEvent> = {}): ChargedEvent => ({ kind: 'charged', accountId: ACCOUNT, messageId: 'msg-1', chargeId: 'chg-1', price: 0.01, at: t(6), ...over });
const received = (text: string, over: Partial<ReceivedEvent> = {}): ReceivedEvent => ({ kind: 'received', accountId: ACCOUNT, messageId: `in-${text}`, from: PHONE, channel: 'rcs', text, receivedAt: t(20), ...over });
const consent = (optOut: boolean, minute: number): ConsentEvent => ({ kind: 'consent', event: optOut ? 'contact.opt_out' : 'contact.opt_in', accountId: ACCOUNT, phone: PHONE, optOut, at: t(minute) });
const templateEvent = (over: Partial<TemplateEvent> = {}): TemplateEvent => ({ kind: 'template', accountId: ACCOUNT, templateId: 'sent-tpl-1', status: 'APPROVED', channel: null, reason: null, ...over });

const template = (definition: RichMessage, id: string, over: Partial<TemplateRecord> = {}): TemplateRecord => ({
  id,
  definition,
  payload: toTemplatePayload(definition),
  sentId: `sent-${id}`,
  status: 'APPROVED',
  channels: ['sms', 'rcs'],
  simulated: false,
  createdAt: t(0),
  updatedAt: t(0),
  ...over,
});

const send = (id: string, templateId: string, minute: number, over: Partial<SendRecord> = {}): SendRecord => ({
  id,
  requestId: `request-${id}`,
  templateId,
  to: PHONE,
  mode: 'auto',
  values: {},
  idempotencyKey: `key-${id}`,
  requestJson: '{}',
  state: 'accepted',
  attempts: 1,
  retryable: false,
  errorCode: null,
  error: null,
  simulated: false,
  createdAt: t(minute),
  updatedAt: t(minute),
  ...over,
});

async function seeded(): Promise<Store> {
  const s = store();
  await s.saveTemplate(template(reminderCard, 'tpl-reminder'));
  await s.saveTemplate(template(roastsCarousel, 'tpl-roasts'));
  await s.saveTemplate(template(shippedCard, 'tpl-shipped'));
  return s;
}

describe('applyEvent: status', () => {
  test('a status event for an unknown message creates a stub with the number from the event', async () => {
    const s = store();
    assert.equal(await applyEvent(s, status(), NOW), 'applied');
    const message = await s.getMessage('msg-1');
    assert.equal(message?.sendId, '');
    assert.equal(message?.to, PHONE);
    assert.equal(message?.status, 'DELIVERED');
    assert.equal(message?.channel, 'rcs');
    assert.deepEqual(await s.listMessages(10), []);
  });

  test('the same event again is ignored', async () => {
    const s = store();
    await applyEvent(s, status(), NOW);
    assert.equal(await applyEvent(s, status(), NOW), 'ignored');
  });

  test('an event that moves nothing is ignored, and one that moves something is applied', async () => {
    const s = store();
    await applyEvent(s, status(), NOW);
    assert.equal(await applyEvent(s, status({ status: 'SENT', at: t(4) }), NOW), 'ignored');
    assert.equal(await applyEvent(s, status({ status: 'READ', at: t(7) }), NOW), 'applied');
    assert.equal((await s.getMessage('msg-1'))?.status, 'READ');
  });

  test('a reroute through events keeps one message with two attempts', async () => {
    const s = store();
    await applyEvent(s, status({ status: 'QUEUED', channel: 'rcs', at: t(1) }), NOW);
    await applyEvent(s, status({ status: 'FAILED', channel: 'rcs', reasonCode: 'DELIVERY_007', at: t(2) }), NOW);
    await applyEvent(s, status({ status: 'SENT', channel: 'sms', at: t(3) }), NOW);
    await applyEvent(s, status({ status: 'DELIVERED', channel: 'sms', at: t(4) }), NOW);
    const message = await s.getMessage('msg-1');
    assert.equal(message?.channel, 'sms');
    assert.equal(message?.status, 'DELIVERED');
    assert.deepEqual(message?.attempts, ['rcs', 'sms']);
    assert.equal(message?.reasonCode, null);
  });

  test('events that arrive in the wrong order end in the same place', async () => {
    const events = [
      status({ status: 'QUEUED', channel: 'rcs', at: t(1) }),
      status({ status: 'FAILED', channel: 'rcs', at: t(2) }),
      status({ status: 'SENT', channel: 'sms', at: t(3) }),
      status({ status: 'DELIVERED', channel: 'sms', at: t(4) }),
    ];
    const s = store();
    for (const event of [events[0], events[2], events[1], events[3]]) await applyEvent(s, event as StatusEvent, NOW);
    const message = await s.getMessage('msg-1');
    assert.equal(message?.channel, 'sms');
    assert.equal(message?.status, 'DELIVERED');
  });
});

describe('applyEvent: charges', () => {
  test('a charge for a message that no event or send has named is kept on a stub, and the status that follows keeps the price', async () => {
    const s = store();
    assert.equal(await applyEvent(s, charged({ price: 0.0125 }), NOW), 'applied');
    assert.equal((await s.getMessage('msg-1'))?.sendId, '');
    assert.deepEqual(await s.listMessages(10), []);
    await applyEvent(s, status(), NOW);
    const message = await s.getMessage('msg-1');
    assert.equal(message?.price, 0.0125);
    assert.deepEqual(message?.charges, ['chg-1']);
    assert.equal(message?.status, 'DELIVERED');
    assert.equal(await applyEvent(s, charged({ price: 0.0125 }), NOW), 'ignored');
  });

  test('adds the price and the charge id once', async () => {
    const s = store();
    await applyEvent(s, status(), NOW);
    assert.equal(await applyEvent(s, charged(), NOW), 'applied');
    const message = await s.getMessage('msg-1');
    assert.equal(message?.price, 0.01);
    assert.deepEqual(message?.charges, ['chg-1']);
  });

  test('the same charge_id again is not added twice, whatever delivery carries it', async () => {
    const s = store();
    await applyEvent(s, status(), NOW);
    await applyEvent(s, charged(), NOW);
    assert.equal(await applyEvent(s, charged({ price: 0.01 }), NOW), 'ignored');
    assert.equal((await s.getMessage('msg-1'))?.price, 0.01);
  });

  test('two segments are two charges and their prices are summed without float noise', async () => {
    const s = store();
    await applyEvent(s, status(), NOW);
    await applyEvent(s, charged({ chargeId: 'chg-1', price: 0.1 }), NOW);
    await applyEvent(s, charged({ chargeId: 'chg-2', price: 0.2 }), NOW);
    const message = await s.getMessage('msg-1');
    assert.equal(message?.price, 0.3);
    assert.deepEqual(message?.charges, ['chg-1', 'chg-2']);
  });

  test('the charge does not move the status', async () => {
    const s = store();
    await applyEvent(s, status({ status: 'SENT' }), NOW);
    await applyEvent(s, charged(), NOW);
    assert.equal((await s.getMessage('msg-1'))?.status, 'SENT');
  });
});

describe('applyEvent: replies', () => {
  test('a chip tap is matched to the action of the latest accepted send to that number', async () => {
    const s = await seeded();
    await s.insertSend(send('s1', 'tpl-reminder', 10));
    assert.equal(await applyEvent(s, received('Tapped: Confirm'), NOW), 'applied');
    const [reply] = await s.listReplies(10);
    assert.ok(reply);
    assert.deepEqual([reply.sendId, reply.actionIndex, reply.actionLabel, reply.via, reply.optOut], ['s1', 0, 'Confirm', 'label', false]);
    assert.equal(reply.from, PHONE);
    assert.equal(reply.channel, 'rcs');
    assert.equal(reply.createdAt, NOW.toISOString());
  });

  test('a typed keyword on SMS is matched too', async () => {
    const s = await seeded();
    await s.insertSend(send('s1', 'tpl-roasts', 10));
    await applyEvent(s, received('sumatra', { channel: 'sms' }), NOW);
    const [reply] = await s.listReplies(10);
    assert.deepEqual([reply?.actionIndex, reply?.actionLabel, reply?.via], [2, 'Order Sumatra', 'keyword']);
  });

  test('the latest accepted send wins, and sends that were not accepted do not count', async () => {
    const s = await seeded();
    await s.insertSend(send('s1', 'tpl-reminder', 10));
    await s.insertSend(send('s2', 'tpl-roasts', 20));
    await s.insertSend(send('s3', 'tpl-shipped', 30, { state: 'rejected' }));
    await s.insertSend(send('s4', 'tpl-shipped', 40, { state: 'uncertain' }));
    await applyEvent(s, received('Order Colombia'), NOW);
    const [reply] = await s.listReplies(10);
    assert.equal(reply?.sendId, 's2');
    assert.equal(reply?.actionIndex, 1);
  });

  test('a tap answers the newest send whose card has that chip, not only the latest send', async () => {
    const s = await seeded();
    await s.insertSend(send('s1', 'tpl-reminder', 10));
    await s.insertSend(send('s2', 'tpl-roasts', 20));
    await applyEvent(s, received('Confirm', { messageId: 'in-a' }), NOW);
    await applyEvent(s, received('Order Colombia', { messageId: 'in-b' }), NOW);
    await applyEvent(s, received('Is parking free?', { messageId: 'in-c' }), NOW);
    const byText = Object.fromEntries((await s.listReplies(10)).map((r) => [r.text, [r.sendId, r.actionLabel]]));
    assert.deepEqual(byText, { Confirm: ['s1', 'Confirm'], 'Order Colombia': ['s2', 'Order Colombia'], 'Is parking free?': ['s2', null] });
  });

  test('a label that two recent cards share answers the newer one', async () => {
    const s = await seeded();
    await s.insertSend(send('s1', 'tpl-reminder', 10));
    await s.insertSend(send('s2', 'tpl-shipped', 20));
    await applyEvent(s, received('Reschedule'), NOW);
    assert.equal((await s.listReplies(10))[0]?.sendId, 's2');
  });

  test('free text is stored, unmatched, against the send', async () => {
    const s = await seeded();
    await s.insertSend(send('s1', 'tpl-reminder', 10));
    await applyEvent(s, received('Is parking free?'), NOW);
    const [reply] = await s.listReplies(10);
    assert.deepEqual([reply?.sendId, reply?.actionIndex, reply?.actionLabel, reply?.via, reply?.text], ['s1', null, null, null, 'Is parking free?']);
  });

  test('a reply from a number that was never sent to has no send and no action', async () => {
    const s = await seeded();
    await applyEvent(s, received('Confirm'), NOW);
    const [reply] = await s.listReplies(10);
    assert.deepEqual([reply?.sendId, reply?.actionLabel], [null, null]);
  });

  test('a reply of a send whose template is gone has no action', async () => {
    const s = store();
    await s.insertSend(send('s1', 'tpl-gone', 10));
    await applyEvent(s, received('Confirm'), NOW);
    const [reply] = await s.listReplies(10);
    assert.deepEqual([reply?.sendId, reply?.actionLabel], ['s1', null]);
  });

  test('a url or call label never matches', async () => {
    const s = await seeded();
    await s.insertSend(send('s1', 'tpl-shipped', 10));
    await applyEvent(s, received('Track order'), NOW);
    await applyEvent(s, received('Reschedule'), NOW);
    const replies = Object.fromEntries((await s.listReplies(10)).map((r) => [r.text, r.actionLabel]));
    assert.deepEqual(replies, { 'Track order': null, Reschedule: 'Reschedule' });
  });

  test('the same inbound message id is applied once', async () => {
    const s = await seeded();
    assert.equal(await applyEvent(s, received('Confirm'), NOW), 'applied');
    assert.equal(await applyEvent(s, received('Confirm'), NOW), 'ignored');
    assert.equal((await s.listReplies(10)).length, 1);
  });
});

describe('applyEvent: opt out and opt in', () => {
  test('STOP in a reply opts the number out, at the time the reply was received, and marks the reply', async () => {
    const s = await seeded();
    await applyEvent(s, received('STOP'), NOW);
    assert.deepEqual(await s.getOptOut(PHONE), { phone: PHONE, optedOut: true, at: t(20) });
    assert.equal((await s.listReplies(10))[0]?.optOut, true);
  });

  test('every opt out keyword, in any case, and START in any case opts back in later', async () => {
    for (const word of ['stop', 'Cancel', 'UNSUBSCRIBE', 'quit', 'End']) {
      const s = await seeded();
      await applyEvent(s, received(word), NOW);
      assert.equal((await s.getOptOut(PHONE))?.optedOut, true, word);
    }
    for (const word of ['start', 'Unstop', 'SUBSCRIBE']) {
      const s = await seeded();
      await applyEvent(s, received('STOP', { receivedAt: t(10) }), NOW);
      await applyEvent(s, received(word, { receivedAt: t(20) }), NOW);
      assert.equal((await s.getOptOut(PHONE))?.optedOut, false, word);
      assert.equal((await s.listReplies(10)).find((r) => r.text === word)?.optOut, false);
    }
  });

  test('please stop is a reply, not an opt out', async () => {
    const s = await seeded();
    await applyEvent(s, received('please stop'), NOW);
    assert.equal(await s.getOptOut(PHONE), null);
  });

  test('HELP changes nothing', async () => {
    const s = await seeded();
    await applyEvent(s, received('HELP'), NOW);
    assert.equal(await s.getOptOut(PHONE), null);
  });

  test('a contact.opt_out event and a contact.opt_in event set the state', async () => {
    const s = store();
    assert.equal(await applyEvent(s, consent(true, 10), NOW), 'applied');
    assert.equal((await s.getOptOut(PHONE))?.optedOut, true);
    await applyEvent(s, consent(false, 20), NOW);
    assert.deepEqual(await s.getOptOut(PHONE), { phone: PHONE, optedOut: false, at: t(20) });
  });

  test('an older signal never overwrites a newer one, whichever way it arrives', async () => {
    const s = store();
    await applyEvent(s, consent(true, 30), NOW);
    await applyEvent(s, consent(false, 20), NOW);
    assert.deepEqual(await s.getOptOut(PHONE), { phone: PHONE, optedOut: true, at: t(30) });
    // A START typed before the STOP that is already stored does not undo it either.
    await applyEvent(s, received('START', { receivedAt: t(25) }), NOW);
    assert.equal((await s.getOptOut(PHONE))?.optedOut, true);
    // A newer START does.
    await applyEvent(s, received('START again', { messageId: 'in-2', receivedAt: t(40) }), NOW);
    assert.equal((await s.getOptOut(PHONE))?.optedOut, true, 'START again is not the keyword');
    await applyEvent(s, received('start', { messageId: 'in-3', receivedAt: t(41) }), NOW);
    assert.equal((await s.getOptOut(PHONE))?.optedOut, false);
  });

  test('the opt out of the text and the event for the same STOP agree', async () => {
    const s = store();
    await applyEvent(s, received('STOP', { receivedAt: t(20) }), NOW);
    await applyEvent(s, consent(true, 20), NOW);
    assert.deepEqual(await s.getOptOut(PHONE), { phone: PHONE, optedOut: true, at: t(20) });
  });

  test('a signal with the same time replaces the stored one', async () => {
    const s = store();
    await applyEvent(s, consent(true, 20), NOW);
    await applyEvent(s, consent(false, 20), NOW);
    assert.equal((await s.getOptOut(PHONE))?.optedOut, false);
  });

  test('another number is not touched', async () => {
    const s = store();
    await applyEvent(s, consent(true, 20), NOW);
    assert.equal(await s.getOptOut('+12125550143'), null);
  });
});

describe('applyEvent: templates', () => {
  async function pending(channels: string[] = [], statusName = 'PENDING') {
    const s = store();
    await s.saveTemplate(template(reminderCard, 'tpl-reminder', { sentId: 'sent-tpl-1', channels, status: statusName }));
    return s;
  }

  test('an event for an unknown template is ignored', async () => {
    assert.equal(await applyEvent(store(), templateEvent(), NOW), 'ignored');
  });

  test('rcs approved adds the leg and sets the status', async () => {
    const s = await pending();
    assert.equal(await applyEvent(s, templateEvent({ channel: 'rcs' }), NOW), 'applied');
    const record = await s.getTemplate('tpl-reminder');
    assert.deepEqual(record?.channels, ['rcs']);
    assert.equal(record?.status, 'APPROVED');
    assert.equal(record?.updatedAt, NOW.toISOString());
  });

  test('both legs approved, once each, and approving a leg twice is one entry', async () => {
    const s = await pending();
    await applyEvent(s, templateEvent({ channel: 'sms' }), NOW);
    await applyEvent(s, templateEvent({ channel: 'rcs' }), NOW);
    await applyEvent(s, templateEvent({ channel: 'rcs' }), NOW);
    assert.deepEqual((await s.getTemplate('tpl-reminder'))?.channels.sort(), ['rcs', 'sms']);
  });

  test('rcs rejected removes the leg and leaves the status of the others alone', async () => {
    const s = await pending(['sms', 'rcs'], 'APPROVED');
    await applyEvent(s, templateEvent({ channel: 'rcs', status: 'REJECTED', reason: 'Policy' }), NOW);
    const record = await s.getTemplate('tpl-reminder');
    assert.deepEqual(record?.channels, ['sms']);
    assert.equal(record?.status, 'APPROVED');
  });

  test('paused, disabled and revoked remove a leg as well', async () => {
    for (const state of ['PAUSED', 'DISABLED', 'REVOKED']) {
      const s = await pending(['sms', 'rcs'], 'APPROVED');
      await applyEvent(s, templateEvent({ channel: 'rcs', status: state }), NOW);
      assert.deepEqual((await s.getTemplate('tpl-reminder'))?.channels, ['sms'], state);
    }
  });

  test('a leg that is pending changes nothing about the channels', async () => {
    const s = await pending(['sms']);
    await applyEvent(s, templateEvent({ channel: 'rcs', status: 'PENDING' }), NOW);
    const record = await s.getTemplate('tpl-reminder');
    assert.deepEqual(record?.channels, ['sms']);
    assert.equal(record?.status, 'PENDING');
  });

  test('an event without a channel sets the status of the whole template and keeps the legs', async () => {
    const s = await pending(['sms', 'rcs'], 'APPROVED');
    await applyEvent(s, templateEvent({ channel: null, status: 'PAUSED' }), NOW);
    const record = await s.getTemplate('tpl-reminder');
    assert.equal(record?.status, 'PAUSED');
    assert.deepEqual(record?.channels, ['sms', 'rcs']);
    await applyEvent(s, templateEvent({ channel: null, status: 'APPROVED' }), NOW);
    assert.equal((await s.getTemplate('tpl-reminder'))?.status, 'APPROVED');
  });

  test('a template event matches on the id Sent gave', async () => {
    const s = await pending();
    await applyEvent(s, templateEvent({ templateId: 'another-id', channel: 'rcs' }), NOW);
    assert.deepEqual((await s.getTemplate('tpl-reminder'))?.channels, []);
  });

  test('the last leg to be declined gives its status to the template, and the reason is kept for the console', async () => {
    const s = await pending(['sms', 'rcs'], 'APPROVED');
    await applyEvent(s, templateEvent({ channel: 'rcs', status: 'REJECTED', reason: 'The text does not match the category' }), NOW);
    let record = await s.getTemplate('tpl-reminder');
    assert.equal(record?.status, 'APPROVED');
    assert.deepEqual(record?.declined, { rcs: { status: 'REJECTED', reason: 'The text does not match the category' } });
    await applyEvent(s, templateEvent({ channel: 'sms', status: 'PAUSED', reason: null }), NOW);
    record = await s.getTemplate('tpl-reminder');
    assert.deepEqual(record?.channels, []);
    assert.equal(record?.status, 'PAUSED');
    assert.equal(isSendable(record as TemplateRecord), false);
    await applyEvent(s, templateEvent({ channel: 'sms', status: 'APPROVED' }), NOW);
    record = await s.getTemplate('tpl-reminder');
    assert.equal(record?.status, 'APPROVED');
    assert.deepEqual(Object.keys(record?.declined ?? {}), ['rcs']);
    assert.equal(isSendable(record as TemplateRecord), true);
  });

  test('a paused whole template is not sendable on the legs it keeps, and is again when it recovers', async () => {
    const s = await pending(['sms', 'rcs'], 'APPROVED');
    await applyEvent(s, templateEvent({ channel: null, status: 'PAUSED', reason: 'Low quality' }), NOW);
    let record = (await s.getTemplate('tpl-reminder')) as TemplateRecord;
    assert.deepEqual(record.channels, ['sms', 'rcs']);
    assert.deepEqual(record.declined, { template: { status: 'PAUSED', reason: 'Low quality' } });
    assert.equal(isSendable(record), false);
    await applyEvent(s, templateEvent({ channel: null, status: 'APPROVED' }), NOW);
    record = (await s.getTemplate('tpl-reminder')) as TemplateRecord;
    assert.deepEqual(record.declined, {});
    assert.equal(isSendable(record), true);
  });

  test('a rejected or deleted whole template is not sendable, whatever legs it keeps', async () => {
    for (const state of ['REJECTED', 'DELETED']) {
      const s = await pending(['sms'], 'APPROVED');
      await applyEvent(s, templateEvent({ channel: null, status: state, reason: 'Policy' }), NOW);
      assert.equal(isSendable((await s.getTemplate('tpl-reminder')) as TemplateRecord), false, state);
    }
  });

  test('an approval of the whole template, with no channel named, makes it sendable', async () => {
    const s = await pending([], 'PENDING');
    assert.equal(isSendable((await s.getTemplate('tpl-reminder')) as TemplateRecord), false);
    await applyEvent(s, templateEvent({ channel: null, status: 'APPROVED' }), NOW);
    assert.equal(isSendable((await s.getTemplate('tpl-reminder')) as TemplateRecord), true);
  });

  test('a quality or category notice is not a state and changes nothing', async () => {
    for (const state of ['QUALITY_UPDATED', 'CATEGORY_UPDATED']) {
      const s = await pending(['sms'], 'APPROVED');
      assert.equal(await applyEvent(s, templateEvent({ channel: null, status: state, reason: 'Quality changed from GREEN to YELLOW' }), NOW), 'ignored');
      const record = (await s.getTemplate('tpl-reminder')) as TemplateRecord;
      assert.equal(record.status, 'APPROVED');
      assert.equal(isSendable(record), true);
    }
  });

  test('a leg declined while the template is still in review does not change its status', async () => {
    const s = await pending([], 'PENDING');
    await applyEvent(s, templateEvent({ channel: 'rcs', status: 'REJECTED', reason: 'Policy' }), NOW);
    assert.equal((await s.getTemplate('tpl-reminder'))?.status, 'PENDING');
  });
});
