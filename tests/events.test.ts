import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type ChargedEvent, parseEvent, type ReceivedEvent, type SentEvent, type StatusEvent } from '../src/events.ts';

const ACCOUNT = '7ba7b820-9dad-11d1-80b4-00c04fd430c8';
const RECEIVED = new Date('2026-01-02T03:04:05.000Z');
const STAMP = '2025-10-31T10:10:42Z';

const message = (event: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ field: 'message', event, timestamp: STAMP, payload: { account_id: ACCOUNT, message_id: 'msg-1', ...payload }, ...extra });
const parse = (body: unknown): SentEvent | null => parseEvent(body, RECEIVED);

function statusOf(body: unknown): StatusEvent {
  const event = parse(body);
  if (event?.kind !== 'status') throw new Error(`Expected a status event, got ${JSON.stringify(event)}`);
  return event;
}

function receivedOf(body: unknown): ReceivedEvent {
  const event = parse(body);
  if (event?.kind !== 'received') throw new Error(`Expected a received event, got ${JSON.stringify(event)}`);
  return event;
}

function chargedOf(body: unknown): ChargedEvent {
  const event = parse(body);
  if (event?.kind !== 'charged') throw new Error(`Expected a charged event, got ${JSON.stringify(event)}`);
  return event;
}

describe('message status events', () => {
  test('message.queued with the pseudo channel sent', () => {
    const event = parse(message('message.queued', { outbound_number: '+12125550142', message_status: 'QUEUED', channel: 'sent', updated_at: '2025-10-31T10:10:41Z' }));
    assert.deepEqual(event, {
      kind: 'status',
      event: 'message.queued',
      accountId: ACCOUNT,
      messageId: 'msg-1',
      to: '+12125550142',
      status: 'QUEUED',
      channel: 'sent',
      body: null,
      reasonCode: null,
      reason: null,
      at: '2025-10-31T10:10:41.000Z',
    });
  });

  test('message.delivered on rcs carries the body', () => {
    const event = parse(message('message.delivered', { outbound_number: '+12125550142', message_status: 'DELIVERED', channel: 'rcs', body: 'Hi Maya, your order has shipped.', updated_at: '2025-10-31T10:10:41Z' }));
    assert.equal(event?.kind, 'status');
    if (event?.kind !== 'status') return;
    assert.equal(event.status, 'DELIVERED');
    assert.equal(event.channel, 'rcs');
    assert.equal(event.body, 'Hi Maya, your order has shipped.');
  });

  test('message.failed with a reason code and a reason', () => {
    const event = parse(message('message.failed', { outbound_number: '+12125550143', message_status: 'FAILED', channel: 'rcs', reason_code: 'DELIVERY_007', reason: 'Recipient is not RCS capable' }));
    assert.equal(event?.kind, 'status');
    if (event?.kind !== 'status') return;
    assert.equal(event.status, 'FAILED');
    assert.equal(event.reasonCode, 'DELIVERY_007');
    assert.equal(event.reason, 'Recipient is not RCS capable');
  });

  test('every outbound status is read, in any case, and the event name is kept', () => {
    for (const status of ['QUEUED', 'ROUTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SCHEDULED', 'CANCELLED', 'FILTERED', 'BLOCKED']) {
      const event = parse(message(`message.${status.toLowerCase()}`, { message_status: status.toLowerCase(), channel: 'sms' }));
      assert.equal(event?.kind, 'status', status);
      assert.equal(event?.kind === 'status' ? event.status : '', status);
    }
  });

  test('the channel is lower case, and defaults to auto when absent', () => {
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT', channel: 'RCS' })).channel, 'rcs');
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT' })).channel, 'auto');
  });

  test('the time is updated_at, then the envelope timestamp, then the time of receipt', () => {
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT', updated_at: '2025-10-31T10:10:41Z' })).at, '2025-10-31T10:10:41.000Z');
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT' })).at, '2025-10-31T10:10:42.000Z');
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT', updated_at: 'garbage' })).at, '2025-10-31T10:10:42.000Z');
    assert.equal(statusOf({ ...message('message.sent', { message_status: 'SENT' }), timestamp: 'garbage' }).at, RECEIVED.toISOString());
    assert.equal(statusOf({ ...message('message.sent', { message_status: 'SENT' }), timestamp: undefined }).at, RECEIVED.toISOString());
  });

  test('the account id is lower case, and null when absent', () => {
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT', account_id: ACCOUNT.toUpperCase() })).accountId, ACCOUNT);
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT', account_id: undefined })).accountId, null);
  });

  test('an invalid recipient number is null, not a failure', () => {
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT', outbound_number: 'nope' })).to, null);
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT' })).to, null);
  });

  test('a number without a plus sign is read as a US number', () => {
    assert.equal(statusOf(message('message.sent', { message_status: 'SENT', outbound_number: '(212) 555-0142' })).to, '+12125550142');
  });

  test('a status event that is not an outbound status is not an event of this app', () => {
    assert.equal(parse(message('message.delivered', { message_status: 'WEIRD' })), null);
    assert.equal(parse(message('message.delivered', {})), null);
    assert.equal(parse(message('message.delivered', { message_status: 5 })), null);
  });

  test('an event name that is not a message event is refused, even with a status', () => {
    assert.equal(parse(message('channel.activated', { message_status: 'SENT' })), null);
    assert.equal(parse(message('', { message_status: 'SENT' })), null);
    assert.equal(parse({ field: 'message', payload: { message_id: 'm', message_status: 'SENT' } }), null);
  });
});

describe('message.charged', () => {
  test('reads the charge id and the price', () => {
    const event = parse(message('message.charged', { message_status: 'DELIVERED', charge_id: 'chg-1', price: 0.0123 }));
    assert.deepEqual(event, { kind: 'charged', accountId: ACCOUNT, messageId: 'msg-1', chargeId: 'chg-1', price: 0.0123, at: '2025-10-31T10:10:42.000Z' });
  });

  test('a price of zero is a price', () => {
    assert.equal(chargedOf(message('message.charged', { charge_id: 'c', price: 0 })).price, 0);
  });

  test('a missing charge id, or a price that is not a finite number, is refused', () => {
    assert.equal(parse(message('message.charged', { price: 1 })), null);
    assert.equal(parse(message('message.charged', { charge_id: 'c' })), null);
    assert.equal(parse(message('message.charged', { charge_id: 'c', price: '0.01' })), null);
    assert.equal(parse(message('message.charged', { charge_id: 'c', price: null })), null);
    assert.equal(parse(message('message.charged', { charge_id: 'c', price: Number.POSITIVE_INFINITY })), null);
    assert.equal(parse(message('message.charged', { charge_id: 'c', price: Number.NaN })), null);
  });
});

describe('message.received', () => {
  const received = (payload: Record<string, unknown> = {}) =>
    message('message.received', { inbound_number: '+12125550142', outbound_number: '+12125550100', text: 'Tapped: Confirm', channel: 'rcs', received_at: '2025-10-31T10:10:40Z', ...payload });

  test('on rcs', () => {
    assert.deepEqual(parse(received()), {
      kind: 'received',
      accountId: ACCOUNT,
      messageId: 'msg-1',
      from: '+12125550142',
      channel: 'rcs',
      text: 'Tapped: Confirm',
      receivedAt: '2025-10-31T10:10:40.000Z',
    });
  });

  test('the channel defaults to sms, and the receipt time to the envelope time', () => {
    const event = receivedOf(received({ channel: undefined, received_at: undefined }));
    assert.equal(event.channel, 'sms');
    assert.equal(event.receivedAt, '2025-10-31T10:10:42.000Z');
  });

  test('a null text is an empty text', () => {
    assert.equal(receivedOf(received({ text: null })).text, '');
  });

  test('a number that cannot be read is refused', () => {
    assert.equal(parse(received({ inbound_number: 'hello' })), null);
    assert.equal(parse(received({ inbound_number: undefined })), null);
  });

  test('a missing message id is refused', () => {
    assert.equal(parse(received({ message_id: undefined })), null);
    assert.equal(parse(received({ message_id: '   ' })), null);
  });
});

describe('contact events', () => {
  const contact = (event: string, payload: Record<string, unknown> = {}) => ({
    field: 'contact',
    event,
    timestamp: '2026-09-24T14:00:00Z',
    payload: { account_id: ACCOUNT, contact_id: 'c1', from: '+12125550142', to: '+12125550100', opt_out: true, source: 'INBOUND_KEYWORD', channel: 'sms', text: 'STOP', ...payload },
  });

  test('contact.opt_out', () => {
    assert.deepEqual(parse(contact('contact.opt_out')), { kind: 'consent', event: 'contact.opt_out', accountId: ACCOUNT, phone: '+12125550142', optOut: true, at: '2026-09-24T14:00:00.000Z' });
  });

  test('contact.opt_out on RCS has to: null and an agent_id', () => {
    const event = parse(contact('contact.opt_out', { to: null, agent_id: 'agent-1', channel: 'rcs', source: 'INBOUND_KEYWORD' }));
    assert.deepEqual(event, { kind: 'consent', event: 'contact.opt_out', accountId: ACCOUNT, phone: '+12125550142', optOut: true, at: '2026-09-24T14:00:00.000Z' });
  });

  test('contact.opt_in', () => {
    const event = parse(contact('contact.opt_in', { opt_out: false, text: 'START' }));
    assert.equal(event?.kind, 'consent');
    assert.equal(event?.kind === 'consent' ? event.optOut : null, false);
    assert.equal(event?.kind === 'consent' ? event.event : null, 'contact.opt_in');
  });

  test('help and custom keyword events do not change consent and are not events of this app', () => {
    assert.equal(parse(contact('contact.help', { opt_out: false })), null);
    assert.equal(parse(contact('contact.custom_keyword', { opt_out: false })), null);
  });

  test('opt_out has to be a boolean, and the number has to be readable', () => {
    assert.equal(parse(contact('contact.opt_out', { opt_out: 'true' })), null);
    assert.equal(parse(contact('contact.opt_out', { opt_out: undefined })), null);
    assert.equal(parse(contact('contact.opt_out', { from: 'x' })), null);
    assert.equal(parse(contact('contact.opt_out', { from: null })), null);
  });
});

describe('template events', () => {
  const template = (payload: Record<string, unknown> = {}, event = 'templates.approved') => ({
    field: 'templates',
    event,
    timestamp: '2025-10-31T12:18:14Z',
    payload: { account_id: ACCOUNT, template_id: 'tpl-1', template_name: 'order_confirmation', status: 'APPROVED', language: 'en_US', category: 'UTILITY', ...payload },
  });

  test('templates.approved for one channel', () => {
    assert.deepEqual(parse(template({ channel: 'whatsapp' })), { kind: 'template', accountId: ACCOUNT, templateId: 'tpl-1', status: 'APPROVED', channel: 'whatsapp', reason: null });
  });

  test('templates.approved without a channel is about the whole template', () => {
    assert.deepEqual(parse(template()), { kind: 'template', accountId: ACCOUNT, templateId: 'tpl-1', status: 'APPROVED', channel: null, reason: null });
  });

  test('a rejection carries its reason, and the status is upper case', () => {
    const event = parse(template({ status: 'rejected', reason: 'Content policy', channel: 'RCS' }, 'templates.rejected'));
    assert.deepEqual(event, { kind: 'template', accountId: ACCOUNT, templateId: 'tpl-1', status: 'REJECTED', channel: 'rcs', reason: 'Content policy' });
  });

  test('the event name is optional: the field routes', () => {
    const { event: _event, ...body } = template();
    assert.equal(parse(body)?.kind, 'template');
  });

  test('a missing template id or status is refused', () => {
    assert.equal(parse(template({ template_id: undefined })), null);
    assert.equal(parse(template({ status: undefined })), null);
    assert.equal(parse(template({ status: '' })), null);
  });
});

describe('what is not an event of this app', () => {
  test('an unknown field', () => {
    for (const field of ['channel', 'link', 'call', 'agent', 'unknown', '', 5, null]) {
      assert.equal(parse({ field, event: 'channel.activated', timestamp: STAMP, payload: { account_id: ACCOUNT, message_id: 'm', template_id: 't', status: 'APPROVED' } }), null, String(field));
    }
  });

  test('an unknown event of a known field', () => {
    assert.equal(parse({ field: 'contact', event: 'contact.something', timestamp: STAMP, payload: { from: '+12125550142', opt_out: true } }), null);
    assert.equal(parse(message('message.mystery', {})), null);
  });

  test('missing ids', () => {
    assert.equal(parse(message('message.delivered', { message_id: undefined, message_status: 'DELIVERED' })), null);
    assert.equal(parse(message('message.charged', { message_id: undefined, charge_id: 'c', price: 1 })), null);
    assert.equal(parse({ field: 'message', event: 'message.delivered', payload: {} }), null);
  });

  test('a body that is not an object', () => {
    for (const body of [null, undefined, 5, 'text', true, [], [{ field: 'message' }]]) assert.equal(parse(body), null);
  });

  test('a payload that is not an object', () => {
    assert.equal(parse({ field: 'message', event: 'message.delivered', payload: 'x' }), null);
    assert.equal(parse({ field: 'message', event: 'message.delivered', payload: [1] }), null);
    assert.equal(parse({ field: 'message', event: 'message.delivered' }), null);
  });
});

describe('hostile strings', () => {
  test('control characters, zero width characters and bidirectional overrides are removed from a body', () => {
    const event = parse(message('message.delivered', { message_status: 'DELIVERED', channel: 'sms', body: 'Pay\u202e 1000\u200b now\u0000\u0007 ok' }));
    assert.equal(event?.kind === 'status' ? event.body : '', 'Pay 1000 now ok');
  });

  test('and from a reply text, where tabs and line breaks are kept', () => {
    const event = parse(message('message.received', { inbound_number: '+12125550142', text: 'a\u202eb\r\nc\td\u0000', channel: 'sms' }));
    assert.equal(event?.kind === 'received' ? event.text : '', 'ab\nc\td');
  });

  test('markup is kept as text for the page to escape', () => {
    const event = parse(message('message.received', { inbound_number: '+12125550142', text: '<img src=x onerror=alert(1)>', channel: 'sms' }));
    assert.equal(event?.kind === 'received' ? event.text : '', '<img src=x onerror=alert(1)>');
  });

  test('a non string body is null and a non string text is empty', () => {
    assert.equal(statusOf(message('message.delivered', { message_status: 'DELIVERED', body: { x: 1 } })).body, null);
    assert.equal(receivedOf(message('message.received', { inbound_number: '+12125550142', text: 42 })).text, '');
  });

  test('prototype keys in the payload are not read', () => {
    const body = JSON.parse('{"field":"message","event":"message.delivered","payload":{"__proto__":{"message_id":"x","message_status":"SENT"}}}');
    assert.equal(parse(body), null);
  });
});
