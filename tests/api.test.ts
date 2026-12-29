import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { reminderCard, roastsCarousel } from '../src/examples.ts';
import type { RichMessage } from '../src/model.ts';
import type { StateView } from '../lib/client/types';
import { CONSOLE_PASSWORD, MOCK_KEY, OTHER_PHONE, RCS_PHONE, SESSION_SECRET, SMS_ONLY_PHONE, type Stack, stack, until, WEBHOOK_SECRET } from './helpers';

interface CallOptions {
  method?: string;
  body?: unknown;
  rawBody?: string;
  cookie?: string | null;
  headers?: Record<string, string>;
}

// A request to the API, signed in unless the cookie is null.
async function call(s: Stack, path: string, options: CallOptions = {}): Promise<{ status: number; body: Record<string, unknown>; response: Response }> {
  const headers: Record<string, string> = { ...options.headers };
  const cookie = options.cookie === undefined ? s.sessionCookie : options.cookie;
  if (cookie) headers.cookie = cookie;
  const method = options.method ?? (options.body !== undefined || options.rawBody !== undefined ? 'POST' : 'GET');
  if (method === 'POST' && !('content-type' in headers)) headers['content-type'] = 'application/json';
  const init: RequestInit = { method, headers };
  if (options.rawBody !== undefined) init.body = options.rawBody;
  else if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const response = await s.api(new Request(`http://localhost${path}`, init));
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {}, response };
}

async function publishAndWait(s: Stack, definition: RichMessage): Promise<string> {
  const created = await call(s, '/api/templates', { body: { definition } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.id as string;
  await until(async () => {
    const record = await s.store.getTemplate(id);
    return record?.channels.includes('sms') && record.channels.includes('rcs');
  }, 'the template to be approved');
  return id;
}

describe('sessions', () => {
  let s: Stack;
  before(async () => {
    s = await stack();
  });
  after(() => s.stop());

  test('401 without a session on every route that needs one', async () => {
    for (const [method, path] of [
      ['GET', '/api/channels'],
      ['GET', '/api/recipient?phone=%2B12125550142'],
      ['GET', '/api/state'],
      ['POST', '/api/templates'],
      ['POST', '/api/templates/abc/refresh'],
      ['POST', '/api/sends'],
      ['POST', '/api/sends/abc/retry'],
      ['POST', '/api/messages/abc/refresh'],
    ] as const) {
      const found = await call(s, path, { method, cookie: null, ...(method === 'POST' && { body: {} }) });
      assert.equal(found.status, 401, `${method} ${path}`);
      assert.equal(found.body.code, 'signed_out');
    }
  });

  test('a cookie that is not signed with the secret, or that has expired, is not a session', async () => {
    const forged = `${s.sessionCookie.split('=')[0]}=${Date.now() + 100_000}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    assert.equal((await call(s, '/api/state', { cookie: forged })).status, 401);
    assert.equal((await call(s, '/api/state', { cookie: 'rcs_console_session=garbage' })).status, 401);
    const expired = `${s.sessionCookie.split('=')[0]}=1000.AAAA`;
    assert.equal((await call(s, '/api/state', { cookie: expired })).status, 401);
  });

  test('login with the passphrase answers 200 and a cookie that is HttpOnly and SameSite=Lax', async () => {
    const found = await call(s, '/api/session/login', { cookie: null, body: { passphrase: CONSOLE_PASSWORD } });
    assert.equal(found.status, 200);
    assert.deepEqual(found.body, { ok: true });
    const cookie = found.response.headers.get('set-cookie') ?? '';
    assert.match(cookie, /^rcs_console_session=\d+\.[A-Za-z0-9_-]+;/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//);
    assert.match(cookie, /Max-Age=43200/);
    assert.doesNotMatch(cookie, /Secure/, 'plain http, as on localhost');
    assert.doesNotMatch(cookie, new RegExp(SESSION_SECRET));
    const session = await call(s, '/api/session', { cookie: cookie.split(';')[0] as string });
    assert.deepEqual(session.body, { signedIn: true });
    assert.deepEqual((await call(s, '/api/session', { cookie: null })).body, { signedIn: false });
  });

  test('the cookie is Secure behind an https proxy', async () => {
    const found = await call(s, '/api/session/login', { cookie: null, body: { passphrase: CONSOLE_PASSWORD }, headers: { 'x-forwarded-proto': 'https' } });
    assert.match(found.response.headers.get('set-cookie') ?? '', /; Secure/);
  });

  test('a wrong passphrase is 401 and sets no cookie', async () => {
    const found = await call(s, '/api/session/login', { cookie: null, body: { passphrase: 'not the passphrase' } });
    assert.equal(found.status, 401);
    assert.equal(found.body.code, 'invalid_credentials');
    assert.equal(found.response.headers.get('set-cookie'), null);
    assert.equal((await call(s, '/api/session/login', { cookie: null, body: {} })).status, 401);
    assert.equal((await call(s, '/api/session/login', { cookie: null, body: { passphrase: 42 } })).status, 401);
  });

  test('logout clears the cookie', async () => {
    const found = await call(s, '/api/session/logout', { cookie: null, body: {} });
    assert.equal(found.status, 200);
    assert.match(found.response.headers.get('set-cookie') ?? '', /^rcs_console_session=;.*Max-Age=0/);
  });
});

describe('login rate limit', () => {
  let s: Stack;
  before(async () => {
    s = await stack();
  });
  after(() => s.stop());

  test('the 11th attempt in a row is 429, even with the right passphrase', async () => {
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const found = await call(s, '/api/session/login', { cookie: null, body: { passphrase: `wrong ${attempt}` } });
      assert.equal(found.status, 401, `attempt ${attempt}`);
    }
    const eleventh = await call(s, '/api/session/login', { cookie: null, body: { passphrase: 'wrong 11' } });
    assert.equal(eleventh.status, 429);
    assert.equal(eleventh.body.code, 'rate_limited');
    assert.equal(eleventh.response.headers.get('retry-after'), '600');
    const right = await call(s, '/api/session/login', { cookie: null, body: { passphrase: CONSOLE_PASSWORD } });
    assert.equal(right.status, 429);
    assert.equal(right.response.headers.get('set-cookie'), null);
  });
});

describe('a successful login resets the counter', () => {
  let s: Stack;
  before(async () => {
    s = await stack();
  });
  after(() => s.stop());

  test('nine failures, a success, and nine more failures are all answered', async () => {
    for (let round = 0; round < 2; round += 1) {
      for (let attempt = 0; attempt < 9; attempt += 1) assert.equal((await call(s, '/api/session/login', { cookie: null, body: { passphrase: 'nope' } })).status, 401);
      assert.equal((await call(s, '/api/session/login', { cookie: null, body: { passphrase: CONSOLE_PASSWORD } })).status, 200);
    }
  });
});

describe('request checks', () => {
  let s: Stack;
  before(async () => {
    s = await stack();
  });
  after(() => s.stop());

  test('403 when the Origin is another site, before anything else is read', async () => {
    const found = await call(s, '/api/sends', { body: {}, headers: { origin: 'https://evil.example' } });
    assert.equal(found.status, 403);
    assert.equal(found.body.code, 'bad_origin');
    assert.equal((await call(s, '/api/session/login', { cookie: null, body: { passphrase: CONSOLE_PASSWORD }, headers: { origin: 'https://evil.example' } })).status, 403);
  });

  test('an Origin of this site is fine, and so is no Origin', async () => {
    assert.equal((await call(s, '/api/session/login', { cookie: null, body: { passphrase: CONSOLE_PASSWORD }, headers: { origin: 'http://localhost' } })).status, 200);
    assert.equal((await call(s, '/api/session/login', { cookie: null, body: { passphrase: CONSOLE_PASSWORD } })).status, 200);
  });

  test('a malformed Origin is refused', async () => {
    assert.equal((await call(s, '/api/sends', { body: {}, headers: { origin: 'not a url' } })).status, 403);
  });

  test('GET is not subject to the Origin check', async () => {
    assert.equal((await call(s, '/api/config', { headers: { origin: 'https://evil.example' } })).status, 200);
  });

  test('415 without a JSON content type', async () => {
    const found = await call(s, '/api/sends', { method: 'POST', rawBody: '{}', headers: { 'content-type': 'text/plain' } });
    assert.equal(found.status, 415);
    assert.equal(found.body.code, 'unsupported_media_type');
    const none = await s.api(new Request('http://localhost/api/sends', { method: 'POST', body: '{}', headers: { cookie: s.sessionCookie, 'content-type': '' } }));
    assert.equal(none.status, 415);
  });

  test('a JSON content type with a charset is accepted', async () => {
    const found = await call(s, '/api/sends', { method: 'POST', rawBody: '{}', headers: { 'content-type': 'application/json; charset=utf-8' } });
    assert.equal(found.status, 400, 'it got as far as the validation');
  });

  test('405 on a wrong method', async () => {
    assert.equal((await call(s, '/api/state', { method: 'POST', body: {} })).status, 405);
    assert.equal((await call(s, '/api/state', { method: 'DELETE' })).status, 405);
    assert.equal((await call(s, '/api/sends')).status, 405);
    assert.equal((await call(s, '/api/config', { method: 'POST', body: {} })).status, 405);
    assert.equal((await call(s, '/api/session/login')).status, 405);
    assert.equal((await call(s, '/api/templates/abc/refresh')).status, 405);
  });

  test('404 for an unknown route', async () => {
    for (const path of ['/api/nope', '/api', '/', '/api/state/extra', '/api/templates/abc/unknown', '/api/templates/a%20b/refresh', `/api/templates/${'a'.repeat(65)}/refresh`]) {
      const found = await call(s, path);
      assert.equal(found.status, 404, path);
      assert.equal(found.body.error, 'Not found.');
    }
  });

  test('a body of 100001 bytes is 413', async () => {
    const found = await call(s, '/api/sends', { method: 'POST', rawBody: JSON.stringify({ pad: 'x'.repeat(100_000) }) });
    assert.equal(found.status, 413);
  });

  test('a body that is not JSON is 400', async () => {
    const found = await call(s, '/api/sends', { method: 'POST', rawBody: '{not json' });
    assert.equal(found.status, 400);
    assert.match(found.body.error as string, /not valid JSON/);
  });

  test('every answer is JSON and none is cached', async () => {
    const found = await call(s, '/api/config');
    assert.match(found.response.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(found.response.headers.get('cache-control'), 'no-store');
  });
});

describe('GET /api/config', () => {
  let s: Stack;
  before(async () => {
    s = await stack();
  });
  after(() => s.stop());

  test('is public and says what the page needs', async () => {
    const found = await call(s, '/api/config', { cookie: null });
    assert.equal(found.status, 200);
    assert.equal(found.body.brandName, 'Harbor Coffee Roasters');
    assert.equal(found.body.sandbox, false);
    assert.equal(found.body.standIn, false);
    assert.equal(found.body.webhookUrl, 'https://cards.example.com/webhooks/sent');
    assert.equal(found.body.webhookSecretSet, true);
  });

  test('holds no secret', async () => {
    const text = JSON.stringify((await call(s, '/api/config', { cookie: null })).body);
    for (const secret of [MOCK_KEY, WEBHOOK_SECRET, CONSOLE_PASSWORD, SESSION_SECRET, WEBHOOK_SECRET.replace('whsec_', '')]) assert.equal(text.includes(secret), false);
    assert.doesNotMatch(text, /whsec_|api[_-]?key|password|"[^"]*secret[^"]*":"/i);
  });
});

describe('with an RCS agent', () => {
  let s: Stack;
  before(async () => {
    s = await stack({ rcs: 'capable' });
  });
  after(() => s.stop());

  test('GET /api/channels reports the agent as active', async () => {
    const found = await call(s, '/api/channels');
    assert.equal(found.status, 200);
    const rcs = found.body.rcs as { state: string; status: string };
    assert.equal(rcs.state, 'active');
    assert.equal(rcs.status, 'ACTIVE');
    assert.deepEqual(found.body.sms, { active: 1, total: 1 });
    assert.equal(found.body.error, null);
    assert.match(found.body.checkedAt as string, /^\d{4}-\d\d-\d\dT/);
  });

  test('the answer is kept for a moment, and refresh=1 reads it again', async () => {
    await s.control('mode', { rcs: 'unavailable' });
    assert.equal(((await call(s, '/api/channels')).body.rcs as { state: string }).state, 'active');
    assert.equal(((await call(s, '/api/channels?refresh=1')).body.rcs as { state: string }).state, 'missing');
    await s.control('mode', { rcs: 'capable' });
    assert.equal(((await call(s, '/api/channels?refresh=1')).body.rcs as { state: string }).state, 'active');
  });

  test('GET /api/recipient: a number Sent does not know is not known (404 at Sent), and the route is predicted', async () => {
    const found = await call(s, `/api/recipient?phone=${encodeURIComponent('+12125550177')}`);
    assert.equal(found.status, 200);
    assert.equal(found.body.phone, '+12125550177');
    assert.equal(found.body.known, false);
    assert.deepEqual(found.body.availableChannels, []);
    assert.equal(found.body.rcsListed, null);
    assert.equal(found.body.optOut, false);
    assert.equal((found.body.route as { expect: string }).expect, 'rcs');
  });

  test('GET /api/recipient: an invalid number is 400', async () => {
    for (const phone of ['abc', '', '123', '+1212555']) {
      const found = await call(s, `/api/recipient?phone=${encodeURIComponent(phone)}`);
      assert.equal(found.status, 400, phone);
      assert.equal(found.body.code, 'invalid_phone');
    }
    assert.equal((await call(s, '/api/recipient')).status, 400);
  });

  test('a number is written in E.164 whatever way it is typed', async () => {
    const found = await call(s, `/api/recipient?phone=${encodeURIComponent('(212) 555-0177')}`);
    assert.equal(found.body.phone, '+12125550177');
  });

  test('an opt out on this side is shown even when Sent has not heard of it', async () => {
    await s.store.setOptOut({ phone: '+12125550178', optedOut: true, at: new Date().toISOString() });
    const found = await call(s, `/api/recipient?phone=${encodeURIComponent('+12125550178')}`);
    assert.equal(found.body.optOut, true);
    assert.equal((found.body.route as { expect: string }).expect, 'refused');
  });

  test('POST /api/templates with an invalid definition is 400 with the issues', async () => {
    const bad = { ...reminderCard, name: '', title: 'h'.repeat(61), actions: [{ type: 'reply', label: 'l'.repeat(26), keyword: 'STOP' }] };
    const found = await call(s, '/api/templates', { body: { definition: bad } });
    assert.equal(found.status, 400);
    assert.equal(found.body.code, 'invalid_definition');
    const issues = found.body.issues as { severity: string; path: string; rule: string; message: string }[];
    assert.ok(Array.isArray(issues));
    const rules = issues.map((issue) => issue.rule);
    for (const rule of ['name-required', 'header-too-long', 'label-too-long', 'keyword-reserved']) assert.ok(rules.includes(rule), rule);
    assert.ok(issues.every((issue) => typeof issue.path === 'string' && typeof issue.message === 'string'));
    assert.equal(s.mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/v3/templates').length, 0, 'Sent was not called');
  });

  test('the flow: publish, send on auto, the timeline shows the route, the template is ready', async () => {
    const templateId = await publishAndWait(s, reminderCard);

    const first = await call(s, '/api/sends', { body: { requestId: 'api-req-rcs-0001', templateId, to: RCS_PHONE, mode: 'auto', values: { firstName: 'Sam' } } });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.state, 'accepted');
    assert.equal(first.body.retryable, false);
    assert.equal(first.body.error, null);
    assert.equal(first.body.simulated, false);
    const sendId = first.body.sendId as string;
    assert.ok((await s.store.getSend(sendId))?.requestJson.includes('"firstName":"Sam"'));
    assert.equal(JSON.parse((await s.store.getSend(sendId))?.requestJson ?? '{}').channel, undefined);

    const again = await call(s, '/api/sends', { body: { requestId: 'api-req-rcs-0001', templateId, to: RCS_PHONE, mode: 'auto', values: { firstName: 'Sam' } } });
    assert.equal(again.body.sendId, sendId, 'a double click is one send');

    const toSms = await call(s, '/api/sends', { body: { requestId: 'api-req-sms-0001', templateId, to: SMS_ONLY_PHONE, mode: 'auto' } });
    assert.equal(toSms.body.state, 'accepted');
    const pinned = await call(s, '/api/sends', { body: { requestId: 'api-req-pin-0001', templateId, to: OTHER_PHONE, mode: 'sms' } });
    assert.equal(pinned.body.state, 'accepted');

    await until(async () => {
      const messages = await s.store.listMessages(10);
      return messages.length === 3 && messages.every((m) => m.status === 'DELIVERED') ? messages : null;
    }, 'all three messages delivered');

    const state = (await call(s, '/api/state')).body as unknown as StateView;
    const byPhone = Object.fromEntries(state.timeline.map((item) => [item.to, item]));
    assert.equal(byPhone[RCS_PHONE]?.route, 'rcs');
    assert.equal(byPhone[RCS_PHONE]?.channel, 'rcs');
    assert.equal(byPhone[SMS_ONLY_PHONE]?.route, 'sms-fallback');
    assert.equal(byPhone[SMS_ONLY_PHONE]?.channel, 'sms');
    assert.equal(byPhone[OTHER_PHONE]?.route, 'sms', 'pinned to SMS is not a fallback');
    assert.equal(state.timeline.length, 3);
    assert.ok(state.timeline.every((item) => item.status === 'DELIVERED' && item.sendState === 'accepted'));
    assert.equal(state.templates.length, 1);
    assert.equal(state.templates[0]?.ready, true);
    assert.equal(state.templates[0]?.id, templateId);
    assert.equal(state.templates[0]?.kind, 'card');
    assert.ok(state.templates[0]?.channels.includes('rcs') && state.templates[0]?.channels.includes('sms'));
  });

  test('an invalid mode is a 400 that names the allowed values, and a missing mode is auto', async () => {
    const [template] = await s.store.listTemplates();
    assert.ok(template);
    for (const [index, mode] of ['RCS', ['rcs', 'sms'], { channel: 'rcs' }].entries()) {
      const found = await call(s, '/api/sends', { body: { requestId: `api-req-mode-bad-${index}`, templateId: template.id, to: RCS_PHONE, mode } });
      assert.equal(found.status, 400, JSON.stringify(mode));
      assert.equal(found.body.code, 'invalid_mode');
      assert.match(found.body.error as string, /auto, rcs, sms/);
    }
    const lookup = await call(s, `/api/recipient?phone=${encodeURIComponent(RCS_PHONE)}&mode=banana`);
    assert.equal(lookup.status, 400);
    assert.equal(lookup.body.code, 'invalid_mode');
    const missing = await call(s, '/api/sends', { body: { requestId: 'api-req-mode-0002', templateId: template.id, to: RCS_PHONE } });
    assert.equal((await s.store.getSend(missing.body.sendId as string))?.mode, 'auto');
  });

  test('a send left prepared by a crash is offered for a retry once it is 30 seconds old, and not before', async () => {
    const [template] = await s.store.listTemplates();
    assert.ok(template);
    const prepared = (id: string, updatedAt: string) => ({ id, requestId: `req-${id}-0001`, templateId: template.id, to: '+12125550199', mode: 'auto' as const, values: {}, idempotencyKey: `key-${id}`, requestJson: '{}', state: 'prepared' as const, attempts: 0, retryable: false, errorCode: null, error: null, simulated: false, createdAt: '2020-01-01T00:00:00.000Z', updatedAt });
    await s.store.saveSend(prepared('crash-old', new Date(Date.now() - 60_000).toISOString()));
    await s.store.saveSend(prepared('crash-new', new Date().toISOString()));
    const state = (await call(s, '/api/state')).body as unknown as { timeline: { sendId: string; retryable: boolean }[] };
    assert.equal(state.timeline.find((item) => item.sendId === 'crash-old')?.retryable, true);
    assert.equal(state.timeline.find((item) => item.sendId === 'crash-new')?.retryable, false);
  });

  test('POST /api/sends refuses what the sender refuses, with its code', async () => {
    const [template] = await s.store.listTemplates();
    assert.ok(template);
    const phone = '+12125550179';
    const base = { templateId: template.id, to: phone, mode: 'auto' };
    assert.equal((await call(s, '/api/sends', { body: { ...base, requestId: 'api-req-bad-0001', to: 'abc' } })).body.code, 'invalid_phone');
    assert.equal((await call(s, '/api/sends', { body: { ...base, requestId: 'short' } })).body.code, 'invalid_request_id');
    assert.equal((await call(s, '/api/sends', { body: { ...base, requestId: 'api-req-bad-0002', templateId: 'missing' } })).status, 404);
    assert.equal((await call(s, '/api/sends', { body: { ...base, requestId: 'api-req-bad-0003', values: { firstName: 'a\nb' } } })).body.code, 'VALIDATION_008');
    assert.equal((await call(s, '/api/sends', { body: { ...base, requestId: 'api-req-bad-0004', values: { firstName: 5 } } })).body.code, 'invalid_values');
    assert.equal((await call(s, '/api/sends', { body: { ...base, requestId: 'api-req-bad-0005', values: ['x'] } })).body.code, 'invalid_values');
    assert.equal((await call(s, '/api/sends', { body: { ...base, requestId: 'api-req-bad-0006', values: { firstName: 'x'.repeat(501) } } })).body.code, 'invalid_values');
    await s.store.setOptOut({ phone, optedOut: true, at: new Date().toISOString() });
    const optedOut = await call(s, '/api/sends', { body: { ...base, requestId: 'api-req-bad-0007' } });
    assert.equal(optedOut.status, 409);
    assert.equal(optedOut.body.code, 'BUSINESS_004');
    assert.ok(typeof optedOut.body.fix === 'string');
    assert.equal(s.mock.state.requests.filter((r) => r.method === 'POST' && r.path === '/v3/messages' && JSON.stringify(r).includes(phone)).length, 0);
  });

  test('retry, refresh and the template refresh answer for what exists, and 404 for what does not', async () => {
    const [send] = await s.store.listSends(1);
    const message = (await s.store.listMessages(50)).find((m) => m.status === 'DELIVERED');
    const [template] = await s.store.listTemplates();
    assert.ok(send && message && template);
    const retried = await call(s, `/api/sends/${send.id}/retry`, { body: {} });
    assert.equal(retried.status, 200);
    assert.equal(retried.body.state, 'accepted');
    const refreshed = await call(s, `/api/messages/${message.id}/refresh`, { body: {} });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.id, message.id);
    assert.equal(refreshed.body.status, 'DELIVERED');
    const row = await call(s, `/api/templates/${template.id}/refresh`, { body: {} });
    assert.equal(row.status, 200);
    assert.equal(row.body.id, template.id);
    assert.equal((await call(s, '/api/sends/nope/retry', { body: {} })).status, 404);
    assert.equal((await call(s, '/api/messages/nope/refresh', { body: {} })).status, 404);
    assert.equal((await call(s, '/api/templates/nope/refresh', { body: {} })).status, 404);
  });

  test('a carousel is published and listed as a carousel', async () => {
    const id = await publishAndWait(s, roastsCarousel);
    const state = (await call(s, '/api/state')).body as unknown as StateView;
    assert.equal(state.templates.find((row) => row.id === id)?.kind, 'carousel');
  });
});

describe('with no RCS agent', () => {
  let s: Stack;
  before(async () => {
    s = await stack({ rcs: 'unavailable' });
  });
  after(() => s.stop());

  test('GET /api/channels reports rcs as missing', async () => {
    const found = await call(s, '/api/channels');
    assert.equal(found.status, 200);
    const rcs = found.body.rcs as { state: string; status: string | null; reasonCode: string | null };
    assert.equal(rcs.state, 'missing');
    assert.equal(rcs.status, null);
    assert.deepEqual(found.body.sms, { active: 1, total: 1 });
  });

  test('the predicted route is SMS for a number that lists RCS, and refused for a pinned RCS send', async () => {
    const auto = await call(s, `/api/recipient?phone=${encodeURIComponent(RCS_PHONE)}&mode=auto`);
    assert.equal((auto.body.route as { expect: string }).expect, 'sms');
    const pinned = await call(s, `/api/recipient?phone=${encodeURIComponent(RCS_PHONE)}&mode=rcs`);
    assert.equal((pinned.body.route as { expect: string }).expect, 'refused');
    const sms = await call(s, `/api/recipient?phone=${encodeURIComponent(RCS_PHONE)}&mode=sms`);
    assert.equal((sms.body.route as { expect: string }).expect, 'sms');
  });

  test('numbers Sent lists once it has met them: RCS_PHONE lists rcs, SMS_ONLY_PHONE does not', async () => {
    const templateId = await publishAndWait(s, reminderCard);
    await call(s, '/api/sends', { body: { requestId: 'api-nocap-0001', templateId, to: RCS_PHONE, mode: 'auto' } });
    await call(s, '/api/sends', { body: { requestId: 'api-nocap-0002', templateId, to: SMS_ONLY_PHONE, mode: 'auto' } });
    const withRcs = (await call(s, `/api/recipient?phone=${encodeURIComponent(RCS_PHONE)}`)).body;
    assert.equal(withRcs.known, true);
    assert.deepEqual(withRcs.availableChannels, ['sms', 'rcs']);
    assert.equal(withRcs.rcsListed, true);
    const smsOnly = (await call(s, `/api/recipient?phone=${encodeURIComponent(SMS_ONLY_PHONE)}`)).body;
    assert.equal(smsOnly.known, true);
    assert.deepEqual(smsOnly.availableChannels, ['sms']);
    assert.equal(smsOnly.rcsListed, false);
    assert.equal((smsOnly.route as { expect: string }).expect, 'sms');
  });

  test('automatic sends go out as SMS and the timeline calls it SMS, not a fallback of an agent that is not there', async () => {
    await until(async () => {
      const messages = await s.store.listMessages(10);
      return messages.length === 2 && messages.every((m) => m.status === 'DELIVERED');
    }, 'both messages delivered');
    const state = (await call(s, '/api/state')).body as unknown as StateView;
    assert.ok(state.timeline.every((item) => item.channel === 'sms'));
    assert.ok(state.timeline.every((item) => item.route === 'sms-fallback'));
  });
});

describe('hostile input', () => {
  let s: Stack;
  before(async () => {
    s = await stack();
  });
  after(() => s.stop());

  const good = { ...reminderCard };
  const post = (definition: unknown) => call(s, '/api/templates', { body: { definition } });

  const cases: [string, unknown][] = [
    ['a string instead of an object', 'text'],
    ['a list instead of an object', [good]],
    ['null', null],
    ['an unknown kind', { ...good, kind: 'banner' }],
    ['a name that is a number', { ...good, name: 5 }],
    ['a title longer than 500 characters', { ...good, title: 't'.repeat(501) }],
    ['a description longer than 4000 characters', { ...good, description: 'd'.repeat(4001) }],
    ['actions that are not a list', { ...good, actions: { type: 'reply' } }],
    ['an unknown action type', { ...good, actions: [{ type: 'sms', label: 'Text us' }] }],
    ['an action that is a string', { ...good, actions: ['reply'] }],
    ['more than 20 actions', { ...good, actions: Array.from({ length: 21 }, (_, i) => ({ type: 'reply', label: `L${i}` })) }],
    ['a url longer than 2100 characters', { ...good, actions: [{ type: 'url', label: 'Open', url: `https://example.com/${'a'.repeat(2100)}` }] }],
    ['a picture without an alt text field', { ...good, picture: { url: 'https://example.com/a.jpg' } }],
    ['a category that is not one', { ...good, category: 'FREE' }],
    ['variables that are not text', { ...good, variables: { firstName: 5 } }],
    ['more than 20 variables', { ...good, variables: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`v${i}`, 'x'])) }],
    ['a carousel with more than 20 cards', { ...roastsCarousel, cards: Array.from({ length: 21 }, (_, i) => ({ title: `C${i}`, description: 'd' })) }],
    ['a carousel card that is null', { ...roastsCarousel, cards: [null, null] }],
  ];

  for (const [name, definition] of cases) {
    test(`400 from parseDefinition for ${name}`, async () => {
      const found = await post(definition);
      assert.equal(found.status, 400, JSON.stringify(found.body));
      assert.equal(found.body.code, 'invalid_definition');
      assert.equal(typeof found.body.error, 'string');
      assert.equal(found.body.issues, undefined, 'a shape error is not a list of issues');
    });
  }

  test('a missing definition is 400', async () => {
    assert.equal((await call(s, '/api/templates', { body: {} })).status, 400);
  });

  test('extra fields do not ride along into the stored definition', async () => {
    const found = await post({ ...good, name: 'Harbor Coffee tasting reminder extra fields', isAdmin: true, __proto__: { polluted: true }, actions: [{ type: 'reply', label: 'Confirm', keyword: 'CONFIRM', extra: 'x' }] });
    assert.equal(found.status, 201, JSON.stringify(found.body));
    const stored = await s.store.getTemplate(found.body.id as string);
    assert.equal('isAdmin' in (stored?.definition ?? {}), false);
    assert.deepEqual(stored?.definition.kind === 'card' ? stored.definition.actions : null, [{ type: 'reply', label: 'Confirm', keyword: 'CONFIRM' }]);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });

  test('a definition at the edge of what the sizes allow reaches the validator instead', async () => {
    const found = await post({ ...good, title: 't'.repeat(500) });
    assert.equal(found.status, 400);
    assert.ok(Array.isArray(found.body.issues));
  });
});

describe('rate limits', () => {
  let s: Stack;
  before(async () => {
    s = await stack();
  });
  after(() => s.stop());

  test('the 21st send in a minute is 429 with Retry-After', async () => {
    for (let n = 1; n <= 20; n += 1) {
      const found = await call(s, '/api/sends', { body: { requestId: 'x', templateId: 'x', to: 'x' } });
      assert.equal(found.status, 400, `request ${n}`);
    }
    const found = await call(s, '/api/sends', { body: { requestId: 'x', templateId: 'x', to: 'x' } });
    assert.equal(found.status, 429);
    assert.equal(found.body.code, 'rate_limited');
    assert.equal(found.response.headers.get('retry-after'), '60');
    const retry = await call(s, '/api/sends/abc/retry', { body: {} });
    assert.equal(retry.status, 429, 'the retry route shares the limit');
  });

  test('reads have a larger limit: 300 pass and the 301st is 429', async () => {
    for (let n = 1; n <= 300; n += 1) assert.equal((await call(s, '/api/state')).status, 200, `request ${n}`);
    assert.equal((await call(s, '/api/state')).status, 429);
    assert.equal((await call(s, '/api/channels')).status, 429, 'every read route shares it');
  });

  test('the config is not limited', async () => {
    for (let n = 0; n < 70; n += 1) assert.equal((await call(s, '/api/config', { cookie: null })).status, 200);
  });
});
