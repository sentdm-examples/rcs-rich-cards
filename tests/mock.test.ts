import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { toTemplatePayload } from '../src/compose.ts';
import { defineCard } from '../src/model.ts';
import { EXAMPLES } from '../src/examples.ts';
import { verifySignature, webhookHeaders } from '../src/signature.ts';
import { checkDefinition, type MockSent, MOCK_API_KEY, NO_RCS_NUMBER, RCS_NUMBER, startMock } from '../scripts/mock-sent';
import { fakeSecret, serve, until } from './helpers';

// The mock of Sent is a stand in, and the library is tested against it, so the mock is tested too: it has to answer the shapes of the docs, check a
// template with its own reading of the rules, replay an idempotent request and sign its webhooks.

const SECRET = fakeSecret('mock-test-secret-0123456789');
const headers = { 'x-api-key': MOCK_API_KEY, 'content-type': 'application/json' };

// How many channels Sent has approved, read where Sent reports it: the review of each channel in `versions`. The `channels` list is every channel the content could serve.
const approvedLegs = (data: { versions: { channels: { status: string; live: boolean }[] }[] }): number => data.versions[0]?.channels.filter((leg) => leg.status === 'APPROVED' && leg.live).length ?? 0;

describe('checkDefinition, the second reading of the template rules', () => {
  test('the payloads of the three examples pass', () => {
    for (const message of Object.values(EXAMPLES)) {
      const { definition, name } = toTemplatePayload(message);
      assert.deepEqual(checkDefinition(definition as never, name), {}, message.name);
    }
  });

  const base = () => structuredClone(toTemplatePayload(EXAMPLES.shipped).definition) as unknown as Parameters<typeof checkDefinition>[0];

  test('an rcs body alone, both strategies together and a missing body are refused with the message of the docs', () => {
    const rcsOnly = base();
    rcsOnly.body = { rcs: rcsOnly.body.rcs as never };
    assert.match(checkDefinition(rcsOnly, 'x')['definition.body']?.[0] ?? '', /cannot stand on its own/);
    const both = base();
    both.body.sms = both.body.multiChannel as never;
    assert.match(checkDefinition(both, 'x')['definition.body']?.[0] ?? '', /not both strategies/);
  });

  test('limits: header 60, footer 60, body 1024 and 3072, label 25, three link buttons', () => {
    const header = base();
    (header.header as { template: string }).template = 'x'.repeat(61);
    assert.ok(checkDefinition(header, 'x')['definition.header.template']);
    const footer = base();
    (footer.footer as { template: string }).template = 'y'.repeat(61);
    assert.ok(checkDefinition(footer, 'x')['definition.footer.template']);
    const body = base();
    (body.body.multiChannel as { template: string }).template = `Hello there ${'z'.repeat(1030)}`;
    assert.ok(checkDefinition(body, 'x')['definition.body.multiChannel']);
    const rcs = base();
    (rcs.body.rcs as { template: string }).template = `Hello there ${'z'.repeat(1030)}`;
    assert.deepEqual(checkDefinition(rcs, 'x')['definition.body.rcs'], undefined);
    const label = base();
    (label.buttons?.[0]?.props as { text: string }).text = 'l'.repeat(26);
    assert.ok(checkDefinition(label, 'x')['definition.buttons[0].props.text']);
    const links = base();
    links.buttons = [1, 2, 3].map((id) => ({ id, type: 'URL', props: { text: `Link ${id}`, urlType: 'static', url: 'https://example.com/x' } }));
    assert.ok(checkDefinition(links, 'x')['definition.buttons']);
  });

  test('a button label with a variable, a line break or an emoji, the sent_ prefix and duplicate button ids are refused', () => {
    for (const text of ['Hello {{0:variable}}', 'two\nlines', 'Yes please \u{1F600}', 'bold *yes*']) {
      const definition = base();
      (definition.buttons?.[0]?.props as { text: string }).text = text;
      assert.match(checkDefinition(definition, 'x')['definition.buttons[0].props.text']?.[0] ?? '', /Buttons can't have any variables/, text);
    }
    assert.ok(checkDefinition(base(), 'sent_card').name);
    const duplicate = base();
    (duplicate.buttons?.[1] as { id: number }).id = 1;
    assert.match(checkDefinition(duplicate, 'x')['definition.buttons']?.[0] ?? '', /unique/);
  });

  test('a body needs a letter before the first and after the last variable, enough words, and no adjacent variables', () => {
    const make = (template: string) => {
      const definition = base();
      definition.body.multiChannel = { type: 'text', template, variables: [{ id: 0, name: 'a', type: 'variable', props: { sample: 'x' } }, { id: 1, name: 'b', type: 'variable', props: { sample: 'y' } }] };
      return checkDefinition(definition, 'x')['definition.body.multiChannel'] ?? [];
    };
    assert.deepEqual(make('Hello {{0:variable}}, your order {{1:variable}} ships tomorrow and we are glad.'), []);
    assert.ok(make('{{0:variable}} is here and the order {{1:variable}} ships tomorrow and we are glad.').length > 0);
    assert.ok(make('Hello {{0:variable}}, your order {{1:variable}}.').length > 0);
    assert.ok(make('Hello {{0:variable}} {{1:variable}} ships tomorrow and we are glad to see you.').length > 0);
  });
});

describe('the API of the mock', () => {
  let mock: MockSent;
  const received: { raw: string; headers: Headers }[] = [];
  let receiver: Awaited<ReturnType<typeof serve>>;

  before(async () => {
    receiver = await serve(async (request) => {
      received.push({ raw: await request.text(), headers: request.headers });
      return new Response('ok');
    });
    mock = await startMock({ port: 0, webhookUrl: `${receiver.url}/hook`, webhookSecret: SECRET, deliveryDelayMs: 5 });
  });
  after(async () => {
    await mock.close();
    await receiver.close();
  });

  const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const response = await fetch(`${mock.url}${path}`, { method, headers: { ...headers, ...extra }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    // biome-ignore lint/suspicious/noExplicitAny: the answers are read field by field in many shapes, and a type for each would repeat the docs
    return { status: response.status, headers: response.headers, json: (await response.json()) as Record<string, any> };
  };

  test('a request without the key is 401', async () => {
    const response = await fetch(`${mock.url}/v3/channels`);
    assert.equal(response.status, 401);
  });

  test('GET /v3/channels reports rcs as an object with an ACTIVE status in one mode and as null in the other', async () => {
    await call('POST', '/__mock/mode', undefined);
    await fetch(`${mock.url}/__mock/mode`, { method: 'POST', body: JSON.stringify({ rcs: 'capable' }) });
    const active = await call('GET', '/v3/channels');
    assert.equal(active.json.data.rcs.status, 'ACTIVE');
    assert.equal(active.json.data.sms[0].status, 'ACTIVE');
    await fetch(`${mock.url}/__mock/mode`, { method: 'POST', body: JSON.stringify({ rcs: 'unavailable' }) });
    assert.equal((await call('GET', '/v3/channels')).json.data.rcs, null);
    await fetch(`${mock.url}/__mock/mode`, { method: 'POST', body: JSON.stringify({ rcs: 'capable' }) });
  });

  test('GET /v3/contacts?phone= is 404 RESOURCE_001 for a number Sent has not met', async () => {
    const answer = await call('GET', `/v3/contacts?phone=${encodeURIComponent('+12125550190')}`);
    assert.equal(answer.status, 404);
    assert.equal(answer.json.error.code, 'RESOURCE_001');
  });

  async function approved(name: string) {
    const created = await call('POST', '/v3/templates', toTemplatePayload({ ...EXAMPLES.reminder, name }), { 'idempotency-key': `key-${name}` });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const id = created.json.data.id as string;
    await until(async () => (approvedLegs((await call('GET', `/v3/templates/${id}`)).json.data) === 3 ? true : null), 'approval');
    return id;
  }

  test('POST /v3/templates answers 400 VALIDATION_001 with the field of the problem, and replays an idempotent request', async () => {
    const bad = await call('POST', '/v3/templates', { definition: { body: { rcs: { type: 'text', template: 'only rcs' } } } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'VALIDATION_001');
    assert.ok(bad.json.error.details['definition.body']);
    const payload = toTemplatePayload({ ...EXAMPLES.shipped, name: 'Replay template' });
    const first = await call('POST', '/v3/templates', payload, { 'idempotency-key': 'replay-1' });
    const second = await call('POST', '/v3/templates', payload, { 'idempotency-key': 'replay-1' });
    assert.equal(second.json.data.id, first.json.data.id);
    assert.equal(second.headers.get('idempotent-replayed'), 'true');
    const other = await call('POST', '/v3/templates', { ...payload, name: 'Another' }, { 'idempotency-key': 'replay-1' });
    assert.equal(other.status, 422);
    assert.equal(other.json.error.code, 'CONFLICT_005');
  });

  test('a template is reported as Sent reports it: every channel in the list, the review of each channel in versions', async () => {
    const created = await call('POST', '/v3/templates', toTemplatePayload({ ...EXAMPLES.reminder, name: 'Review shape' }), { 'idempotency-key': 'key-review-shape' });
    const id = created.json.data.id as string;
    assert.deepEqual(created.json.data.channels, ['sms', 'rcs', 'mms']);
    assert.deepEqual(
      created.json.data.versions[0].channels.map((leg: { channel: string; status: string; live: boolean }) => `${leg.channel} ${leg.status} ${leg.live}`),
      ['sms PENDING false', 'rcs PENDING false', 'mms PENDING false'],
    );
    await until(async () => (approvedLegs((await call('GET', `/v3/templates/${id}`)).json.data) === 3 ? true : null), 'approval');
    await call('POST', '/__mock/template', { templateId: id, channel: 'rcs', status: 'REJECTED', reason: 'Policy' });
    const read = (await call('GET', `/v3/templates/${id}`)).json.data;
    const rcs = read.versions[0].channels.find((leg: { channel: string }) => leg.channel === 'rcs');
    assert.deepEqual({ status: rcs.status, live: rcs.live, reason: rcs.reason }, { status: 'REJECTED', live: false, reason: 'Policy' });
    assert.equal(approvedLegs(read), 2);
    assert.deepEqual(read.channels, ['sms', 'rcs', 'mms']);
  });

  test('POST /v3/messages: a replay of the same key and body returns the same message ids, another body with the key is 422', async () => {
    const id = await approved('Message replay');
    const request = { to: [RCS_NUMBER], template: { id, parameters: { firstName: 'Maya' } } };
    const first = await call('POST', '/v3/messages', request, { 'idempotency-key': 'send-1' });
    assert.equal(first.status, 202);
    assert.equal(first.json.data.status, 'QUEUED');
    assert.equal(first.json.data.recipients[0].channel, 'sent');
    const again = await call('POST', '/v3/messages', request, { 'idempotency-key': 'send-1' });
    assert.deepEqual(again.json.data.recipients, first.json.data.recipients);
    assert.equal(again.headers.get('idempotent-replayed'), 'true');
    const changed = await call('POST', '/v3/messages', { ...request, to: [NO_RCS_NUMBER] }, { 'idempotency-key': 'send-1' });
    assert.equal(changed.status, 422);
    assert.equal(mock.state.messages.filter((m) => m.direction === 'OUTBOUND' && m.phone === RCS_NUMBER).length, 1);
  });

  test('a sandbox send answers 202 with X-Sandbox, a null channel when none was asked for, and stores nothing', async () => {
    const before = mock.state.messages.length;
    const answer = await call('POST', '/v3/messages', { to: [RCS_NUMBER], sandbox: true, template: { id: '7ba7b820-9dad-11d1-80b4-00c04fd430c8', parameters: {} } });
    assert.equal(answer.status, 202);
    assert.equal(answer.headers.get('x-sandbox'), 'true');
    assert.equal(answer.json.data.recipients[0].channel, null);
    assert.equal(mock.state.messages.length, before);
  });

  test('a channel list the template is not approved on is 400 BUSINESS_012, an unknown channel is 400 VALIDATION_006, and a missing variable is 400 VALIDATION_008', async () => {
    const id = await approved('Channel checks');
    const whatsapp = await call('POST', '/v3/messages', { to: [RCS_NUMBER], channel: ['whatsapp'], template: { id, parameters: { firstName: 'Maya' } } });
    assert.equal(whatsapp.json.error.code, 'BUSINESS_012');
    const unknown = await call('POST', '/v3/messages', { to: [RCS_NUMBER], channel: ['fax'], template: { id, parameters: {} } });
    assert.equal(unknown.json.error.code, 'VALIDATION_006');
    const missing = await call('POST', '/v3/messages', { to: [RCS_NUMBER], template: { id, parameters: {} } });
    assert.equal(missing.json.error.code, 'VALIDATION_008');
    const spaced = await call('POST', '/v3/messages', { to: [RCS_NUMBER], template: { id, parameters: { firstName: 'a     b' } } });
    assert.equal(spaced.json.error.code, 'VALIDATION_008');
  });

  test('every webhook is signed over its raw bytes with the secret, within the replay window, with a stable id', async () => {
    received.length = 0;
    await fetch(`${mock.url}/__mock/inbound`, { method: 'POST', body: JSON.stringify({ from: RCS_NUMBER, text: 'Confirm', channel: 'rcs' }) });
    const delivery = await until(async () => received.find((entry) => entry.raw.includes('"message.received"')) ?? null, 'the reply delivery');
    const parsed = webhookHeaders(delivery?.headers as Headers);
    assert.ok(parsed);
    assert.equal(verifySignature(Buffer.from(delivery?.raw ?? ''), parsed, SECRET), true);
    assert.equal(verifySignature(Buffer.from(`${delivery?.raw} `), parsed, SECRET), false);
    const event = JSON.parse(delivery?.raw ?? '{}');
    assert.equal(event.event, 'message.received');
    assert.equal(event.payload.channel, 'rcs');
  });

  test('a message of the mock reads back with the shape of GET /v3/messages/{id}', async () => {
    const message = mock.state.messages.find((m) => m.direction === 'OUTBOUND');
    assert.ok(message);
    const answer = await call('GET', `/v3/messages/${message.id}`);
    assert.equal(answer.status, 200);
    for (const key of ['id', 'phone', 'channel', 'message_body', 'status', 'direction', 'price', 'active_contact_price', 'reason_code']) assert.ok(key in answer.json.data, key);
    assert.equal((await call('GET', `/v3/messages/${'0'.repeat(8)}-0000-0000-0000-000000000000`)).status, 404);
  });

  test('an SMS is charged by segment as the docs count them: one up to 160 GSM characters and 70 UCS-2, then 153 and 67', async () => {
    // The text of the SMS is the title, a line break and the description, so a description of n characters makes a text of n + 6.
    const segmentsOf = async (name: string, text: string) => {
      const message = defineCard({ name, title: 'Hello', description: text, actions: [] });
      const created = await call('POST', '/v3/templates', toTemplatePayload(message, { optOutLine: false }), { 'idempotency-key': `key-${name}` });
      assert.equal(created.status, 201, JSON.stringify(created.json));
      const id = created.json.data.id as string;
      await until(async () => (approvedLegs((await call('GET', `/v3/templates/${id}`)).json.data) === 3 ? true : null), 'approval');
      const before = received.length;
      await call('POST', '/v3/messages', { to: [NO_RCS_NUMBER], channel: ['sms'], template: { id, parameters: {} } }, { 'idempotency-key': `seg-${name}` });
      const event = await until(async () => received.slice(before).map((entry) => JSON.parse(entry.raw)).find((body) => body.event === 'message.charged') ?? null, 'the charge');
      return event.payload.segments as number;
    };
    assert.equal(await segmentsOf('Seg gsm 154', 'a'.repeat(148)), 1);
    assert.equal(await segmentsOf('Seg gsm 160', 'a'.repeat(154)), 1);
    assert.equal(await segmentsOf('Seg gsm 161', 'a'.repeat(155)), 2);
    assert.equal(await segmentsOf('Seg gsm 306', 'a'.repeat(300)), 2);
    assert.equal(await segmentsOf('Seg gsm 307', 'a'.repeat(301)), 3);
    assert.equal(await segmentsOf('Seg ucs 70', `\u00e7\u0107${'a'.repeat(62)}`), 1);
    assert.equal(await segmentsOf('Seg ucs 71', `\u00e7\u0107${'a'.repeat(63)}`), 2);
  });

  test('a fault makes the next send answer 429 with Retry-After, then the one after succeeds', async () => {
    const id = await approved('Fault template');
    await fetch(`${mock.url}/__mock/faults`, { method: 'POST', body: JSON.stringify({ api: 'messages', status: 429, times: 1, retryAfterSeconds: 2 }) });
    const request = { to: [RCS_NUMBER], template: { id, parameters: { firstName: 'Maya' } } };
    const limited = await call('POST', '/v3/messages', request, { 'idempotency-key': 'fault-1' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '2');
    assert.equal((await call('POST', '/v3/messages', request, { 'idempotency-key': 'fault-1' })).status, 202);
  });
});
