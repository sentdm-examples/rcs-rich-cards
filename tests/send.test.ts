import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type SendRequest, type TemplatePayload, toTemplatePayload } from '../src/compose.ts';
import { ApiError, SentApiError } from '../src/errors.ts';
import { reminderCard, roastsCarousel, shippedCard } from '../src/examples.ts';
import { defineCard, type RichMessage } from '../src/model.ts';
import { createSender, type Sender, ValidationFailed } from '../src/send.ts';
import type { MessageView, Sent, SendResponse, TemplateView } from '../src/sent.ts';
import { createMemoryStore, type SendRecord, type Store, type TemplateRecord } from '../src/store.ts';
import { instrument } from './support.ts';

const NOW_MS = 1_700_000_000_000;
const PHONE = '+12125550142';

interface Call {
  request: SendRequest;
  key: string;
}
type Step = (request: SendRequest, key: string) => SendResponse | Promise<SendResponse>;

const accepted =
  (messageId: string, channel: string | null = null): Step =>
  (request) => ({ status: 'QUEUED', templateId: request.template.id, requestId: 'req-1', recipients: [{ messageId, to: request.to[0] ?? '', channel, body: 'Hello from Harbor Coffee' }] });

const failing =
  (status: number, code: string | undefined, details: { retryAfterSeconds?: number; uncertain?: boolean } = {}): Step =>
  () => {
    throw new SentApiError(status, `Sent said ${status}${code ? ` ${code}` : ''}`, { code, ...details });
  };

interface Fake {
  sent: Sent;
  calls: Call[];
  created: { body: TemplatePayload; idempotencyKey: string; sandbox: boolean }[];
  views: { template: TemplateView; message: MessageView };
}

// A Sent that answers from a list of steps, one per call to send, and records what it was asked. After the list the answer is a plain success.
function fakeSent(steps: Step[] = []): Fake {
  const calls: Call[] = [];
  const created: Fake['created'] = [];
  let counter = 0;
  const views = {
    template: { id: 'sent-tpl-1', status: 'PENDING', channels: [] as string[] },
    message: { id: 'msg-1', status: 'DELIVERED', channel: 'sms', body: 'Hello', price: 0.01, activeContactPrice: 0.005, reasonCode: null, reason: null } as MessageView,
  };
  const sent: Sent = {
    async me() {
      return { id: 'acct', name: null };
    },
    async channels() {
      throw new Error('not used');
    },
    async contact() {
      throw new Error('not used');
    },
    async createTemplate(payload, input) {
      created.push({ body: payload, idempotencyKey: input.idempotencyKey, sandbox: input.sandbox });
      return { ...views.template };
    },
    async getTemplate() {
      return { ...views.template };
    },
    async send(request, key) {
      calls.push({ request: structuredClone(request), key });
      counter += 1;
      const step = steps.shift() ?? accepted(`msg-auto-${counter}`);
      return step(request, key);
    },
    async getMessage() {
      return { ...views.message };
    },
  };
  return { sent, calls, created, views };
}

function templateRecord(definition: RichMessage = reminderCard, over: Partial<TemplateRecord> = {}): TemplateRecord {
  return {
    id: 'tpl-local',
    definition,
    payload: toTemplatePayload(definition),
    sentId: 'sent-tpl-1',
    status: 'APPROVED',
    channels: ['sms', 'rcs'],
    simulated: false,
    createdAt: '2025-10-31T10:00:00.000Z',
    updatedAt: '2025-10-31T10:00:00.000Z',
    ...over,
  };
}

interface Rig {
  store: Store;
  fake: Fake;
  sender: Sender;
  sleeps: number[];
  events: string[];
}

async function rig(options: { steps?: Step[]; sandbox?: boolean; template?: TemplateRecord } = {}): Promise<Rig> {
  const events: string[] = [];
  const store = instrument(createMemoryStore(), { beforeInsertSend: () => void events.push('insert send') });
  await store.saveTemplate(options.template ?? templateRecord());
  const fake = fakeSent(options.steps);
  const sleeps: number[] = [];
  let n = 0;
  const sender = createSender({
    sent: fake.sent,
    store,
    ...(options.sandbox && { sandbox: true }),
    now: () => NOW_MS,
    newId: () => `id-${++n}`,
    sleep: async (ms) => void sleeps.push(ms),
  });
  return { store, fake, sender, sleeps, events };
}

const input = (over: Partial<Parameters<Sender['send']>[0]> = {}) => ({ requestId: 'request-0001', templateId: 'tpl-local', to: PHONE, mode: 'auto' as const, ...over });

async function refused(promise: Promise<unknown>, status: number, code: string): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ApiError, `expected an ApiError, got ${String(error)}`);
    assert.equal(error.status, status);
    assert.equal(error.details.code, code);
    return error;
  }
  throw new Error('Expected the send to be refused');
}

describe('the key and the request are stored before the first call', () => {
  test('the send row exists in state prepared, with the key and the bytes, when Sent is called', async () => {
    const seen: { state: string; key: string; json: string; count: number }[] = [];
    const r = await rig();
    const send = r.fake.sent.send;
    r.fake.sent.send = async (request, key) => {
      r.events.push('call sent');
      const [row] = await r.store.listSends(10);
      assert.ok(row);
      seen.push({ state: row.state, key: row.idempotencyKey, json: row.requestJson, count: (await r.store.listSends(10)).length });
      assert.equal(key, row.idempotencyKey);
      assert.equal(JSON.stringify(request), row.requestJson);
      return send(request, key);
    };
    const result = await r.sender.send(input());
    assert.deepEqual(r.events, ['insert send', 'call sent']);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.state, 'prepared');
    assert.equal(seen[0]?.count, 1);
    assert.equal(result.state, 'accepted');
  });

  test('the stored request is the one Sent receives, template id and parameters included', async () => {
    const r = await rig();
    const send = await r.sender.send(input({ values: { firstName: 'Sam' } }));
    assert.deepEqual(JSON.parse(send.requestJson), { to: [PHONE], template: { id: 'sent-tpl-1', parameters: { firstName: 'Sam' } } });
    assert.deepEqual(r.fake.calls[0]?.request, JSON.parse(send.requestJson));
    assert.equal(r.fake.calls[0]?.key, send.idempotencyKey);
  });

  test('the samples fill every parameter the caller leaves out', async () => {
    const r = await rig({ template: templateRecord(shippedCard) });
    const send = await r.sender.send(input());
    assert.deepEqual(JSON.parse(send.requestJson).template.parameters, { firstName: 'Maya', orderNumber: '#4821', arrivalDate: 'Thursday' });
    assert.deepEqual(send.values, { firstName: 'Maya', orderNumber: '#4821', arrivalDate: 'Thursday' });
  });

  test('a send that Sent accepts is kept as accepted, with one attempt and the messages stored', async () => {
    const r = await rig({ steps: [accepted('msg-1')] });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'accepted');
    assert.equal(send.attempts, 1);
    assert.equal(send.retryable, false);
    assert.equal(send.error, null);
    const messages = await r.store.listMessages(10);
    assert.deepEqual(messages.map((m) => [m.id, m.sendId, m.to, m.channel, m.requestedChannel, m.status]), [['msg-1', send.id, PHONE, 'auto', null, 'QUEUED']]);
    assert.equal((await r.store.getSend(send.id))?.state, 'accepted');
  });

  test('the channel Sent reports on the recipient is the requested channel of the message', async () => {
    const r = await rig({ steps: [accepted('msg-1', 'sent')] });
    await r.sender.send(input());
    const [message] = await r.store.listMessages(10);
    assert.equal(message?.requestedChannel, 'sent');
    assert.equal(message?.channel, 'sent');
  });
});

describe('one logical send is one call', () => {
  test('the same requestId again returns the first send and makes no second call', async () => {
    const r = await rig();
    const first = await r.sender.send(input());
    const second = await r.sender.send(input());
    assert.equal(second.id, first.id);
    assert.equal(r.fake.calls.length, 1);
    assert.equal((await r.store.listSends(10)).length, 1);
  });

  test('a double click, concurrently, makes one call', async () => {
    const gate = Promise.withResolvers<void>();
    const r = await rig({
      steps: [
        async (request) => {
          await gate.promise;
          return accepted('msg-1')(request, 'k');
        },
      ],
    });
    const both = Promise.all([r.sender.send(input()), r.sender.send(input()), r.sender.send(input())]);
    // Let every call reach the store before Sent answers.
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    gate.resolve();
    const results = await both;
    assert.equal(r.fake.calls.length, 1);
    assert.deepEqual(new Set(results.map((s) => s.id)).size, 1);
    assert.ok(results.every((s) => s.state === 'accepted'));
    assert.equal((await r.store.listMessages(10)).length, 1);
  });

  test('another requestId is another send, even for the same number and template', async () => {
    const r = await rig();
    const first = await r.sender.send(input());
    const second = await r.sender.send(input({ requestId: 'request-0002' }));
    assert.notEqual(second.id, first.id);
    assert.notEqual(second.idempotencyKey, first.idempotencyKey);
    assert.equal(r.fake.calls.length, 2);
  });

  test('the same requestId for another number, channel or value is refused, and nothing is sent', async () => {
    const r = await rig();
    const first = await r.sender.send(input());
    await refused(r.sender.send(input({ to: '+12125550143' })), 409, 'request_id_reused');
    await refused(r.sender.send(input({ mode: 'sms' })), 409, 'request_id_reused');
    await refused(r.sender.send(input({ values: { firstName: 'Ana' } })), 409, 'request_id_reused');
    assert.equal(r.fake.calls.length, 1);
    assert.equal((await r.store.listSends(10)).length, 1);
    assert.equal((await r.sender.send(input())).id, first.id);
  });

  test('a rejected send that cannot be repeated is returned as it is by the same requestId', async () => {
    const r = await rig({ steps: [failing(400, 'VALIDATION_001')] });
    const first = await r.sender.send(input());
    const second = await r.sender.send(input());
    assert.equal(second.id, first.id);
    assert.equal(second.state, 'rejected');
    assert.equal(r.fake.calls.length, 1);
  });

  test('an uncertain send sent again with the same requestId is attempted again, with the same key', async () => {
    const r = await rig({ steps: [failing(500, undefined, { uncertain: true })] });
    const first = await r.sender.send(input());
    assert.equal(first.state, 'uncertain');
    const second = await r.sender.send(input());
    assert.equal(second.id, first.id);
    assert.equal(second.state, 'accepted');
    assert.equal(r.fake.calls.length, 2);
    assert.equal(r.fake.calls[1]?.key, r.fake.calls[0]?.key);
  });
});

describe('429', () => {
  test('Retry-After 2 sleeps 2000 ms and then succeeds with the same key and the same bytes', async () => {
    const r = await rig({ steps: [failing(429, 'RATE_LIMIT_001', { retryAfterSeconds: 2 }), accepted('msg-1')] });
    const send = await r.sender.send(input());
    assert.deepEqual(r.sleeps, [2000]);
    assert.equal(send.state, 'accepted');
    assert.equal(send.attempts, 2);
    assert.equal(r.fake.calls.length, 2);
    assert.equal(r.fake.calls[1]?.key, r.fake.calls[0]?.key);
    assert.equal(r.fake.calls[1]?.key, send.idempotencyKey);
    assert.deepEqual(r.fake.calls[1]?.request, r.fake.calls[0]?.request);
    assert.equal(JSON.stringify(r.fake.calls[1]?.request), send.requestJson);
  });

  test('Retry-After 20 is the longest wait, and 21 is left to the person', async () => {
    const waited = await rig({ steps: [failing(429, undefined, { retryAfterSeconds: 20 }), accepted('msg-1')] });
    assert.equal((await waited.sender.send(input())).state, 'accepted');
    assert.deepEqual(waited.sleeps, [20_000]);
    const left = await rig({ steps: [failing(429, undefined, { retryAfterSeconds: 21 })] });
    const send = await left.sender.send(input());
    assert.deepEqual(left.sleeps, []);
    assert.equal(send.state, 'rejected');
    assert.equal(left.fake.calls.length, 1);
  });

  test('Retry-After 300 is not waited for: the send is rejected and retryable, with the seconds in the message', async () => {
    const r = await rig({ steps: [failing(429, 'RATE_LIMIT_001', { retryAfterSeconds: 300 })] });
    const send = await r.sender.send(input());
    assert.deepEqual(r.sleeps, []);
    assert.equal(r.fake.calls.length, 1);
    assert.equal(send.state, 'rejected');
    assert.equal(send.retryable, true);
    assert.equal(send.errorCode, 'RATE_LIMIT_001');
    assert.equal(send.error, 'Sent is rate limiting requests. Try again in 300 seconds.');
    assert.equal((await r.store.getSend(send.id))?.retryable, true);
  });

  test('after the wait the person retries with the same key and the same bytes', async () => {
    const r = await rig({ steps: [failing(429, undefined, { retryAfterSeconds: 300 }), accepted('msg-1')] });
    const first = await r.sender.send(input());
    const second = await r.sender.retry(first.id);
    assert.equal(second.state, 'accepted');
    assert.equal(r.fake.calls[1]?.key, first.idempotencyKey);
    assert.equal(JSON.stringify(r.fake.calls[1]?.request), first.requestJson);
  });

  test('a 429 without Retry-After is not retried and says only that Sent is rate limiting', async () => {
    const r = await rig({ steps: [failing(429, undefined)] });
    const send = await r.sender.send(input());
    assert.deepEqual(r.sleeps, []);
    assert.equal(r.fake.calls.length, 1);
    assert.equal(send.retryable, true);
    assert.equal(send.error, 'Sent is rate limiting requests.');
  });

  test('three 429s in a row stop after three attempts, with two waits', async () => {
    const r = await rig({ steps: [1, 2, 3, 4, 5].map(() => failing(429, 'RATE_LIMIT_001', { retryAfterSeconds: 1 })) });
    const send = await r.sender.send(input());
    assert.equal(r.fake.calls.length, 3);
    assert.deepEqual(r.sleeps, [1000, 1000]);
    assert.equal(send.state, 'rejected');
    assert.equal(send.retryable, true);
    assert.equal(send.attempts, 3);
    assert.equal(send.error, 'Sent is rate limiting requests. Try again in 1 seconds.');
    assert.equal(new Set(r.fake.calls.map((c) => c.key)).size, 1);
    assert.equal(new Set(r.fake.calls.map((c) => JSON.stringify(c.request))).size, 1);
  });

  test('two 429s and then success is accepted on the third attempt', async () => {
    const r = await rig({ steps: [failing(429, undefined, { retryAfterSeconds: 1 }), failing(429, undefined, { retryAfterSeconds: 3 }), accepted('msg-1')] });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'accepted');
    assert.equal(send.attempts, 3);
    assert.deepEqual(r.sleeps, [1000, 3000]);
  });
});

describe('uncertain and refused outcomes', () => {
  test('a 500 leaves the outcome unknown: state uncertain, retryable, no automatic retry', async () => {
    const r = await rig({ steps: [failing(500, 'INTERNAL_001', { uncertain: true })] });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'uncertain');
    assert.equal(send.retryable, true);
    assert.equal(send.errorCode, 'INTERNAL_001');
    assert.equal(r.fake.calls.length, 1);
    assert.deepEqual(r.sleeps, []);
    assert.equal((await r.store.listMessages(10)).length, 0);
  });

  test('a timeout, which is status 0 and uncertain, is the same', async () => {
    const r = await rig({ steps: [failing(0, undefined, { uncertain: true })] });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'uncertain');
    assert.equal(send.retryable, true);
    assert.equal(r.fake.calls.length, 1);
  });

  test('an error that is not a Sent error is uncertain too, because the request may have left', async () => {
    const r = await rig({
      steps: [
        () => {
          throw new Error('socket hang up');
        },
      ],
    });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'uncertain');
    assert.equal(send.error, 'socket hang up');
  });

  test('a 409, an answer that a request with this key is still being processed, is uncertain', async () => {
    const r = await rig({ steps: [failing(409, 'CONFLICT_001', { uncertain: true })] });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'uncertain');
    assert.equal(send.errorCode, 'CONFLICT_001');
  });

  test('retry reuses the key and the bytes, and a success ends it', async () => {
    const r = await rig({ steps: [failing(500, undefined, { uncertain: true }), failing(0, undefined, { uncertain: true }), accepted('msg-1')] });
    const first = await r.sender.send(input());
    const second = await r.sender.retry(first.id);
    assert.equal(second.state, 'uncertain');
    const third = await r.sender.retry(first.id);
    assert.equal(third.state, 'accepted');
    assert.equal(third.attempts, 3);
    assert.equal(new Set(r.fake.calls.map((c) => c.key)).size, 1);
    assert.equal(new Set(r.fake.calls.map((c) => JSON.stringify(c.request))).size, 1);
    assert.equal(r.fake.calls[2]?.key, first.idempotencyKey);
    assert.equal(JSON.stringify(r.fake.calls[2]?.request), first.requestJson);
    assert.equal((await r.store.listMessages(10)).length, 1);
  });

  test('retry of an accepted send makes no call', async () => {
    const r = await rig();
    const first = await r.sender.send(input());
    const again = await r.sender.retry(first.id);
    assert.equal(again.state, 'accepted');
    assert.equal(r.fake.calls.length, 1);
  });

  test('concurrent retries make one call', async () => {
    const gate = Promise.withResolvers<void>();
    const r = await rig({
      steps: [
        failing(500, undefined, { uncertain: true }),
        async (request) => {
          await gate.promise;
          return accepted('msg-1')(request, 'k');
        },
      ],
    });
    const first = await r.sender.send(input());
    const both = Promise.all([r.sender.retry(first.id), r.sender.retry(first.id)]);
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    gate.resolve();
    await both;
    assert.equal(r.fake.calls.length, 2);
  });

  test('a 400 is rejected and not retryable, and retry refuses', async () => {
    const r = await rig({ steps: [failing(400, 'VALIDATION_001')] });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'rejected');
    assert.equal(send.retryable, false);
    assert.equal(send.errorCode, 'VALIDATION_001');
    assert.match(send.error ?? '', /Sent said 400/);
    await refused(r.sender.retry(send.id), 409, 'not_retryable');
    assert.equal(r.fake.calls.length, 1);
  });

  test('a 422 CONFLICT_005, the key used for a different request, stops', async () => {
    const r = await rig({ steps: [failing(422, 'CONFLICT_005')] });
    const send = await r.sender.send(input());
    assert.equal(send.state, 'rejected');
    assert.equal(send.retryable, false);
    assert.equal(send.errorCode, 'CONFLICT_005');
    await refused(r.sender.retry(send.id), 409, 'not_retryable');
    assert.equal(r.fake.calls.length, 1);
    assert.deepEqual(r.sleeps, []);
  });

  test('401 and 403 are rejected and not retryable', async () => {
    for (const status of [401, 403, 404]) {
      const r = await rig({ steps: [failing(status, undefined)] });
      const send = await r.sender.send(input());
      assert.equal(send.state, 'rejected', String(status));
      assert.equal(send.retryable, false, String(status));
    }
  });

  test('retry of an unknown send is a 404', async () => {
    const r = await rig();
    await refused(r.sender.retry('nope'), 404, 'send_not_found');
  });

  test('a rejected send leaves no message behind', async () => {
    const r = await rig({ steps: [failing(400, 'VALIDATION_001')] });
    await r.sender.send(input());
    assert.deepEqual(await r.store.listMessages(10), []);
  });
});

describe('modes', () => {
  test('auto leaves out the channel in the stored request and in the call', async () => {
    const r = await rig();
    const send = await r.sender.send(input({ mode: 'auto' }));
    assert.equal('channel' in JSON.parse(send.requestJson), false);
    assert.equal('channel' in (r.fake.calls[0]?.request ?? {}), false);
    assert.equal(send.mode, 'auto');
  });

  test('rcs and sms pin one channel', async () => {
    const r = await rig();
    const rcs = await r.sender.send(input({ requestId: 'request-rcs-1', mode: 'rcs' }));
    const sms = await r.sender.send(input({ requestId: 'request-sms-1', mode: 'sms' }));
    assert.deepEqual(JSON.parse(rcs.requestJson).channel, ['rcs']);
    assert.deepEqual(JSON.parse(sms.requestJson).channel, ['sms']);
  });

  test('no mode ever builds two channels', async () => {
    const r = await rig();
    for (const mode of ['auto', 'rcs', 'sms'] as const) {
      const send = await r.sender.send(input({ requestId: `request-${mode}-1`, mode }));
      assert.doesNotMatch(send.requestJson, /"rcs","sms"|"sms","rcs"/);
    }
  });

  test('an unknown mode is refused before anything is stored', async () => {
    const r = await rig();
    await refused(r.sender.send(input({ mode: 'both' as never })), 400, 'invalid_mode');
    assert.deepEqual(await r.store.listSends(10), []);
  });

  test('the sandbox flag is in the request, the send is simulated and its messages are SIMULATED', async () => {
    const r = await rig({ sandbox: true, template: templateRecord(reminderCard, { simulated: true, channels: [], status: 'DRAFT' }) });
    const send = await r.sender.send(input());
    assert.equal(JSON.parse(send.requestJson).sandbox, true);
    assert.equal(r.fake.calls[0]?.request.sandbox, true);
    assert.equal(send.simulated, true);
    assert.equal(send.state, 'accepted');
    const [message] = await r.store.listMessages(10);
    assert.equal(message?.status, 'SIMULATED');
  });

  test('without the sandbox the flag is absent and the send is not simulated', async () => {
    const r = await rig();
    const send = await r.sender.send(input());
    assert.equal('sandbox' in JSON.parse(send.requestJson), false);
    assert.equal(send.simulated, false);
  });
});

describe('what is refused before a call', () => {
  const noCalls = (r: Rig) => assert.equal(r.fake.calls.length, 0);

  test('VALIDATION_008: an empty value, a newline, a tab, five spaces', async () => {
    const r = await rig();
    for (const bad of ['', '   ', 'two\nlines', 'a\rb', 'tab\there', `five${' '.repeat(5)}spaces`]) {
      await refused(r.sender.send(input({ requestId: `request-bad-${JSON.stringify(bad).length}-${bad.length}`, values: { firstName: bad } })), 400, 'VALIDATION_008');
    }
    noCalls(r);
    assert.deepEqual(await r.store.listSends(10), []);
  });

  test('four spaces in a row are fine', async () => {
    const r = await rig();
    const send = await r.sender.send(input({ values: { firstName: `a${' '.repeat(4)}b` } }));
    assert.equal(send.state, 'accepted');
  });

  test('the message names the variable', async () => {
    const r = await rig({ template: templateRecord(shippedCard) });
    const error = await refused(r.sender.send(input({ values: { orderNumber: 'a\nb' } })), 400, 'VALIDATION_008');
    assert.match(error.message, /orderNumber/);
    const empty = await refused(r.sender.send(input({ values: { arrivalDate: '' } })), 400, 'VALIDATION_008');
    assert.match(empty.message, /arrivalDate/);
  });

  test('phone numbers are normalised to E.164', async () => {
    const r = await rig();
    const send = await r.sender.send(input({ to: '(212) 555-0142' }));
    assert.equal(send.to, PHONE);
    assert.deepEqual(r.fake.calls[0]?.request.to, [PHONE]);
    const spaced = await r.sender.send(input({ requestId: 'request-0002', to: ' +1 212 555 0142 ' }));
    assert.equal(spaced.to, PHONE);
  });

  test('a number that is not a number is refused', async () => {
    const r = await rig();
    for (const bad of ['', 'abc', '123', '+1212555', '+999999999999999999']) await refused(r.sender.send(input({ requestId: `request-${bad.length}-${bad}`, to: bad })), 400, 'invalid_phone');
    noCalls(r);
  });

  test('a requestId of 7 or 256 characters is refused, 8 and 255 are fine', async () => {
    const r = await rig();
    await refused(r.sender.send(input({ requestId: 'a'.repeat(7) })), 400, 'invalid_request_id');
    await refused(r.sender.send(input({ requestId: 'a'.repeat(256) })), 400, 'invalid_request_id');
    assert.equal((await r.sender.send(input({ requestId: 'a'.repeat(8) }))).state, 'accepted');
    assert.equal((await r.sender.send(input({ requestId: 'b'.repeat(255) }))).state, 'accepted');
  });

  test('an opted out number is refused with BUSINESS_004 and no call', async () => {
    const r = await rig();
    await r.store.setOptOut({ phone: PHONE, optedOut: true, at: '2025-10-31T10:00:00.000Z' });
    const error = await refused(r.sender.send(input()), 409, 'BUSINESS_004');
    assert.match(error.message, /opted out/);
    assert.match(error.details.fix ?? '', /START/);
    noCalls(r);
    assert.deepEqual(await r.store.listSends(10), []);
  });

  test('a number that opted back in can be sent to again', async () => {
    const r = await rig();
    await r.store.setOptOut({ phone: PHONE, optedOut: true, at: '2025-10-31T10:00:00.000Z' });
    await r.store.setOptOut({ phone: PHONE, optedOut: false, at: '2025-10-31T11:00:00.000Z' });
    assert.equal((await r.sender.send(input())).state, 'accepted');
  });

  test('another number is not affected by an opt out', async () => {
    const r = await rig();
    await r.store.setOptOut({ phone: '+12125550143', optedOut: true, at: '2025-10-31T10:00:00.000Z' });
    assert.equal((await r.sender.send(input())).state, 'accepted');
  });

  test('a template that is not approved is a 409 BUSINESS_005 and no call', async () => {
    const r = await rig({ template: templateRecord(reminderCard, { channels: [], status: 'PENDING' }) });
    const error = await refused(r.sender.send(input()), 409, 'BUSINESS_005');
    assert.match(error.message, /PENDING/);
    noCalls(r);
  });

  test('a rejected, paused, disabled or deleted template is a 409 BUSINESS_005 and no call, whatever channels it is approved on', async () => {
    for (const status of ['REJECTED', 'PAUSED', 'DISABLED', 'DELETED', 'PENDING_DELETION']) {
      const r = await rig({ template: templateRecord(reminderCard, { channels: ['sms', 'rcs'], status }) });
      const error = await refused(r.sender.send(input()), 409, 'BUSINESS_005');
      assert.match(error.message, new RegExp(status.toLowerCase().replace('_', ' ')));
      noCalls(r);
    }
  });

  test('a template that Sent approved as a whole, with no channel named, can be sent', async () => {
    const r = await rig({ template: templateRecord(reminderCard, { channels: [], status: 'APPROVED' }) });
    assert.equal((await r.sender.send(input())).state, 'accepted');
  });

  test('a template approved on one channel can be sent', async () => {
    const r = await rig({ template: templateRecord(reminderCard, { channels: ['sms'] }) });
    assert.equal((await r.sender.send(input())).state, 'accepted');
  });

  test('an unknown template is a 404', async () => {
    const r = await rig();
    await refused(r.sender.send(input({ templateId: 'missing' })), 404, 'template_not_found');
  });
});

describe('publish', () => {
  async function publishRig(options: { sandbox?: boolean } = {}) {
    const store = createMemoryStore();
    const fake = fakeSent();
    let n = 0;
    const sender = createSender({ sent: fake.sent, store, ...(options.sandbox && { sandbox: true }), now: () => NOW_MS, newId: () => `id-${++n}` });
    return { store, fake, sender };
  }

  test('a bad definition throws ValidationFailed with the issues, and Sent is not called', async () => {
    const { sender, fake } = await publishRig();
    const bad = defineCard({ name: '', title: 't'.repeat(61), description: '', actions: [{ type: 'reply', label: 'x'.repeat(26), keyword: 'STOP' }] });
    try {
      await sender.publish(bad);
      assert.fail('publish should have thrown');
    } catch (error) {
      assert.ok(error instanceof ValidationFailed);
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 400);
      assert.equal(error.details.code, 'invalid_definition');
      const rules = error.issues.map((issue) => issue.rule);
      for (const rule of ['name-required', 'header-too-long', 'description-required', 'label-too-long', 'keyword-reserved']) assert.ok(rules.includes(rule), rule);
      assert.match(error.message, /5 error\(s\)|\d+ error\(s\)/);
    }
    assert.equal(fake.created.length, 0);
  });

  test('warnings alone do not stop a publish', async () => {
    const { sender, fake } = await publishRig();
    const record = await sender.publish({ ...reminderCard, variables: { ...reminderCard.variables, spare: 'x' } });
    assert.equal(record.sentId, 'sent-tpl-1');
    assert.equal(fake.created.length, 1);
  });

  test('the template is stored with the payload that was sent, and the status and channels Sent gave', async () => {
    const { sender, store, fake } = await publishRig();
    fake.views.template.status = 'APPROVED';
    fake.views.template.channels = ['sms', 'rcs'];
    const record = await sender.publish(reminderCard);
    assert.deepEqual(await store.getTemplate(record.id), record);
    assert.equal(record.status, 'APPROVED');
    assert.deepEqual(record.channels, ['sms', 'rcs']);
    assert.equal(record.simulated, false);
    assert.deepEqual(fake.created[0]?.body, toTemplatePayload(reminderCard, { submitForReview: true }));
    assert.deepEqual(record.payload, fake.created[0]?.body);
    assert.equal(fake.created[0]?.sandbox, false);
  });

  test('the same definition twice uses the same idempotency key', async () => {
    const { sender, fake } = await publishRig();
    await sender.publish(reminderCard);
    await sender.publish(structuredClone(reminderCard));
    assert.equal(fake.created.length, 2);
    assert.equal(fake.created[0]?.idempotencyKey, fake.created[1]?.idempotencyKey);
    assert.match(fake.created[0]?.idempotencyKey ?? '', /^tpl-[0-9a-f]{48}$/);
  });

  test('the same definition twice is one record, and a definition that only shares the id Sent gave is another', async () => {
    const { sender, store } = await publishRig();
    const first = await sender.publish(reminderCard);
    const second = await sender.publish(structuredClone(reminderCard));
    assert.equal(second.id, first.id);
    assert.equal((await store.listTemplates()).length, 1);
    await sender.publish(shippedCard);
    assert.equal((await store.listTemplates()).length, 2);
  });

  test('another definition makes another key, and so does the sandbox', async () => {
    const live = await publishRig();
    await live.sender.publish(reminderCard);
    await live.sender.publish(shippedCard);
    await live.sender.publish(roastsCarousel);
    assert.equal(new Set(live.fake.created.map((c) => c.idempotencyKey)).size, 3);
    const sandbox = await publishRig({ sandbox: true });
    await sandbox.sender.publish(reminderCard);
    assert.notEqual(sandbox.fake.created[0]?.idempotencyKey, live.fake.created[0]?.idempotencyKey);
    assert.equal(sandbox.fake.created[0]?.sandbox, true);
  });

  test('in the sandbox the template is not submitted for review and the record is simulated', async () => {
    const { sender, fake } = await publishRig({ sandbox: true });
    const record = await sender.publish(reminderCard);
    assert.equal(fake.created[0]?.body.submit_for_review, false);
    assert.equal(record.simulated, true);
  });

  test('a 400 or 422 from Sent is a 400, anything else a 502, with the code', async () => {
    for (const [status, want] of [
      [400, 400],
      [422, 400],
      [500, 502],
      [401, 502],
    ] as const) {
      const store = createMemoryStore();
      const fake = fakeSent();
      fake.sent.createTemplate = async () => {
        throw new SentApiError(status, 'nope', { code: 'VALIDATION_001' });
      };
      const sender = createSender({ sent: fake.sent, store });
      try {
        await sender.publish(reminderCard);
        assert.fail('publish should have thrown');
      } catch (error) {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, want, String(status));
        assert.equal(error.details.code, 'VALIDATION_001');
        assert.match(error.message, /Sent refused the template: nope/);
      }
      assert.deepEqual(await store.listTemplates(), []);
    }
  });

  test('refreshTemplate reads Sent again, and a simulated template is returned as it is', async () => {
    const { sender, fake, store } = await publishRig();
    const record = await sender.publish(reminderCard);
    assert.equal(record.status, 'PENDING');
    fake.views.template.status = 'approved';
    fake.views.template.channels = ['sms'];
    const refreshed = await sender.refreshTemplate(record.id);
    assert.equal(refreshed.status, 'approved');
    assert.deepEqual((await store.getTemplate(record.id))?.channels, ['sms']);
    const simulated = await publishRig({ sandbox: true });
    const sim = await simulated.sender.publish(reminderCard);
    fake.views.template.status = 'APPROVED';
    assert.deepEqual(await simulated.sender.refreshTemplate(sim.id), sim);
    await refused(sender.refreshTemplate('missing'), 404, 'template_not_found');
  });

  test('refreshTemplate drops what Sent no longer reports as declined', async () => {
    const { sender, fake, store } = await publishRig();
    const record = await sender.publish(reminderCard);
    await store.saveTemplate({ ...record, status: 'PAUSED', channels: ['sms'], declined: { template: { status: 'PAUSED', reason: 'Low quality' }, rcs: { status: 'REJECTED', reason: 'Policy' }, mms: { status: 'REJECTED', reason: null } } });
    fake.views.template.status = 'APPROVED';
    fake.views.template.channels = ['sms', 'mms'];
    const refreshed = await sender.refreshTemplate(record.id);
    assert.deepEqual(refreshed.declined, { rcs: { status: 'REJECTED', reason: 'Policy' } });
  });
});

describe('reconcile', () => {
  async function accepted1() {
    const r = await rig({ steps: [accepted('msg-1', 'sent')] });
    const send = await r.sender.send(input());
    return { r, send };
  }

  test('applies the status, the channel and the body of GET /v3/messages/{id}', async () => {
    const { r } = await accepted1();
    const message = await r.sender.reconcile('msg-1');
    assert.equal(message.status, 'DELIVERED');
    assert.equal(message.channel, 'sms');
    assert.deepEqual(message.attempts, ['sms']);
    assert.equal((await r.store.getMessage('msg-1'))?.status, 'DELIVERED');
  });

  test('adds the price once: the charge and the active contact price together, however often it runs', async () => {
    const { r } = await accepted1();
    const first = await r.sender.reconcile('msg-1');
    assert.equal(first.price, 0.015);
    const second = await r.sender.reconcile('msg-1');
    assert.equal(second.price, 0.015);
    assert.equal((await r.store.getMessage('msg-1'))?.price, 0.015);
  });

  test('a price that a charge webhook already set is left alone', async () => {
    const { r } = await accepted1();
    const stored = await r.store.getMessage('msg-1');
    assert.ok(stored);
    await r.store.saveMessage({ ...stored, price: 0.02, charges: ['chg-1'] });
    assert.equal((await r.sender.reconcile('msg-1')).price, 0.02);
  });

  test('no price in the answer leaves the price empty', async () => {
    const { r } = await accepted1();
    r.fake.views.message.price = null;
    assert.equal((await r.sender.reconcile('msg-1')).price, null);
  });

  test('without an active contact price the price is the charge', async () => {
    const { r } = await accepted1();
    r.fake.views.message.activeContactPrice = null;
    assert.equal((await r.sender.reconcile('msg-1')).price, 0.01);
  });

  test('a status that would move backward does not', async () => {
    const { r } = await accepted1();
    await r.sender.reconcile('msg-1');
    r.fake.views.message.status = 'SENT';
    assert.equal((await r.sender.reconcile('msg-1')).status, 'DELIVERED');
  });

  test('an unknown message, and a stub, are a 404', async () => {
    const { r } = await accepted1();
    await refused(r.sender.reconcile('nope'), 404, 'message_not_found');
    const stored = await r.store.getMessage('msg-1');
    assert.ok(stored);
    await r.store.saveMessage({ ...stored, id: 'stub-1', sendId: '' });
    await refused(r.sender.reconcile('stub-1'), 404, 'message_not_found');
  });

  test('an error of Sent is a 502', async () => {
    const { r } = await accepted1();
    r.fake.sent.getMessage = async () => {
      throw new SentApiError(500, 'down', { code: 'INTERNAL_001' });
    };
    await refused(r.sender.reconcile('msg-1'), 502, 'INTERNAL_001');
  });
});

describe('the send record', () => {
  test('is stored with the values, the mode and the number', async () => {
    const r = await rig();
    const send: SendRecord = await r.sender.send(input({ mode: 'sms', values: { firstName: 'Sam' } }));
    const stored = await r.store.getSend(send.id);
    assert.equal(stored?.mode, 'sms');
    assert.deepEqual(stored?.values, { firstName: 'Sam' });
    assert.equal(stored?.to, PHONE);
    assert.equal(stored?.templateId, 'tpl-local');
    assert.equal(stored?.requestId, 'request-0001');
    assert.equal(stored?.createdAt, new Date(NOW_MS).toISOString());
  });
});
