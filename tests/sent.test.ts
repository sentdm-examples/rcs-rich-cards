import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type SentDm from '@sentdm/sentdm';
import { reminderCard } from '../src/examples.ts';
import { ApiError } from '../src/errors.ts';
import { createSender } from '../src/send.ts';
import { createSent } from '../src/sent.ts';
import { createMemoryStore, isSendable } from '../src/store.ts';

// The answers below have the shape Sent gives for a template (GET and POST /v3/templates): the top level `channels` lists every channel the content could
// serve, and `versions[].channels[]` holds the review of each channel. A template approved on SMS, rejected on WhatsApp and never reviewed on RCS and MMS
// was read from a live account with all four channels in the top level list.
interface Leg {
  channel: string;
  status: string;
  live: boolean;
  reason: string | null;
  updated_at: string;
}
const leg = (channel: string, status: string, live = false, reason: string | null = null): Leg => ({ channel, status, live, reason, updated_at: '2026-12-14T12:01:06.690329+00:00' });
const template = (status: string, legs: Leg[]) => ({
  id: 'tpl-1',
  status,
  channels: ['sms', 'whatsapp', 'rcs', 'mms'],
  versions: [{ version: 1, status, submitted_at: '2026-12-14T12:00:48Z', channels: legs }],
});

function clientFor(answer: () => unknown): SentDm {
  const reply = async () => ({ data: answer() });
  return { templates: { create: reply, retrieve: reply } } as unknown as SentDm;
}

const view = async (data: unknown) => createSent(clientFor(() => data)).getTemplate('tpl-1');

describe('the review of a template as Sent reports it', () => {
  test('a template approved on SMS, rejected on WhatsApp and never reviewed on RCS and MMS is approved on SMS only', async () => {
    const found = await view(template('APPROVED', [leg('sms', 'APPROVED', true), leg('whatsapp', 'REJECTED'), leg('rcs', 'DRAFT'), leg('mms', 'DRAFT')]));
    assert.deepEqual(found.channels, ['sms']);
    assert.deepEqual(found.declined, { whatsapp: { status: 'REJECTED', reason: null } });
    assert.equal(found.status, 'APPROVED');
  });

  test('a template in review is approved on no channel, although its channels list names four', async () => {
    const found = await view(template('PENDING', [leg('sms', 'PENDING'), leg('whatsapp', 'PENDING'), leg('rcs', 'DRAFT'), leg('mms', 'DRAFT')]));
    assert.deepEqual(found.channels, []);
    assert.deepEqual(found.declined, {});
  });

  test('a channel that an older revision still sends on counts as approved while a newer revision is in review', async () => {
    const found = await view({
      id: 'tpl-1',
      status: 'PENDING',
      channels: ['sms', 'whatsapp'],
      versions: [
        { version: 2, status: 'PENDING', channels: [leg('sms', 'PENDING'), leg('whatsapp', 'APPROVED', true)] },
        { version: 1, status: 'APPROVED', channels: [leg('sms', 'APPROVED', true)] },
      ],
    });
    assert.deepEqual(found.channels.sort(), ['sms', 'whatsapp']);
  });

  test('an approved leg that is not live does not send, and the reason of a rejected leg is kept', async () => {
    const found = await view(template('PENDING', [leg('sms', 'APPROVED', false), leg('rcs', 'REJECTED', false, 'Policy')]));
    assert.deepEqual(found.channels, []);
    assert.deepEqual(found.declined, { rcs: { status: 'REJECTED', reason: 'Policy' } });
  });

  test('a response that has no review of the channels is read from its channels list', async () => {
    const found = await view({ id: 'tpl-1', status: 'APPROVED', channels: ['SMS', 'RCS'] });
    assert.deepEqual(found.channels, ['sms', 'rcs']);
    assert.equal(found.declined, undefined);
  });

  test('POST /v3/templates is read the same way', async () => {
    const created = await createSent(clientFor(() => template('PENDING', [leg('sms', 'PENDING')]))).createTemplate(
      { name: 'x', category: 'UTILITY', language: 'en_US', definition: { body: { multiChannel: { type: 'text', template: 'hi' }, rcs: { type: 'text', template: 'hi' } }, definitionVersion: '1.0' }, submit_for_review: true },
      { idempotencyKey: 'tpl-key', sandbox: false },
    );
    assert.deepEqual(created.channels, []);
    assert.equal(created.status, 'PENDING');
  });
});

describe('a template that Sent is still reviewing', () => {
  test('is not sent: the console waits for the approval, and sends once Sent approves SMS', async () => {
    let data: unknown = template('PENDING', [leg('sms', 'PENDING'), leg('whatsapp', 'PENDING'), leg('rcs', 'DRAFT'), leg('mms', 'DRAFT')]);
    let sends = 0;
    const client = {
      templates: { create: async () => ({ data }), retrieve: async () => ({ data }) },
      messages: {
        send: async () => {
          sends += 1;
          return { data: { status: 'QUEUED', recipients: [{ message_id: 'msg-1', to: '+12125550142', channel: 'sms', body: null }] } };
        },
      },
    } as unknown as SentDm;
    const store = createMemoryStore();
    const sender = createSender({ sent: createSent(client), store });
    const record = await sender.publish(reminderCard);
    assert.equal(isSendable(record), false);
    const input = { requestId: 'request-0001', templateId: record.id, to: '+12125550142', mode: 'auto' as const, values: { firstName: 'Maya' } };
    await assert.rejects(sender.send(input), (error) => error instanceof ApiError && error.status === 409 && error.details.code === 'BUSINESS_005');
    assert.equal(sends, 0);

    data = template('APPROVED', [leg('sms', 'APPROVED', true), leg('whatsapp', 'REJECTED'), leg('rcs', 'DRAFT'), leg('mms', 'DRAFT')]);
    const refreshed = await sender.refreshTemplate(record.id);
    assert.deepEqual(refreshed.channels, ['sms']);
    assert.deepEqual(refreshed.declined, { whatsapp: { status: 'REJECTED', reason: null } });
    assert.equal(isSendable(refreshed), true);
    const send = await sender.send(input);
    assert.equal(send.state, 'accepted');
    assert.equal(sends, 1);
  });
});
