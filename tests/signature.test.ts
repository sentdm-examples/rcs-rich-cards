import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, test } from 'node:test';
import { eventKey, REPLAY_WINDOW_SECONDS, signPayload, type SignatureHeaders, verifySignature, webhookHeaders } from '../src/signature.ts';
import { fakeSecret } from './helpers';

const SECRET = fakeSecret('signature-test-secret-0123456789');
const OLD_SECRET = fakeSecret('the-previous-secret-9876543210');
const ID = 'msg_2KWPBgLlAfxdpx2AI54pPJ85f4W';
const NOW = 1_700_000_000;
const BODY = '{"field":"message","event":"message.delivered","payload":{"message_id":"m1"}}';

// A second implementation of the Standard Webhooks signature, written from the spec: HMAC-SHA256 over id.timestamp.body with the decoded key.
const reference = (body: string | Buffer, id: string, timestamp: string, secretName: string) => `v1,${createHmac('sha256', Buffer.from(secretName)).update(Buffer.concat([Buffer.from(`${id}.${timestamp}.`), Buffer.from(body)])).digest('base64')}`;

const headersFor = (body: string | Buffer, secret = SECRET, timestamp = String(NOW), id = ID): SignatureHeaders => ({ signedId: id, timestamp, signature: signPayload(body, id, timestamp, secret) });

describe('signPayload', () => {
  test('matches an independent HMAC over id.timestamp.body with the decoded secret', () => {
    assert.equal(signPayload(BODY, ID, String(NOW), SECRET), reference(BODY, ID, String(NOW), 'signature-test-secret-0123456789'));
  });

  test('is v1, then base64', () => {
    assert.match(signPayload(BODY, ID, String(NOW), SECRET), /^v1,[A-Za-z0-9+/]{43}=$/);
  });

  test('a string body and the same bytes give the same signature', () => {
    assert.equal(signPayload(BODY, ID, String(NOW), SECRET), signPayload(Buffer.from(BODY), ID, String(NOW), SECRET));
  });

  test('a secret without the whsec_ prefix is the same key', () => {
    assert.equal(signPayload(BODY, ID, String(NOW), SECRET.replace('whsec_', '')), signPayload(BODY, ID, String(NOW), SECRET));
  });

  test('the id, the timestamp, the body and the secret each change the signature', () => {
    const base = signPayload(BODY, ID, String(NOW), SECRET);
    assert.notEqual(signPayload(BODY, 'other', String(NOW), SECRET), base);
    assert.notEqual(signPayload(BODY, ID, String(NOW + 1), SECRET), base);
    assert.notEqual(signPayload(`${BODY} `, ID, String(NOW), SECRET), base);
    assert.notEqual(signPayload(BODY, ID, String(NOW), OLD_SECRET), base);
  });

  test('non ASCII bytes are signed as UTF-8 bytes', () => {
    const body = '{"text":"caf\u00e9 \u{1F600}"}';
    assert.equal(signPayload(body, ID, String(NOW), SECRET), reference(body, ID, String(NOW), 'signature-test-secret-0123456789'));
  });
});

describe('verifySignature', () => {
  const raw = Buffer.from(BODY);

  test('a good signature', () => {
    assert.equal(verifySignature(raw, headersFor(BODY), SECRET, NOW), true);
  });

  test('a secret given as a list', () => {
    assert.equal(verifySignature(raw, headersFor(BODY), [SECRET], NOW), true);
  });

  test('the wrong secret', () => {
    assert.equal(verifySignature(raw, headersFor(BODY), OLD_SECRET, NOW), false);
  });

  test('a changed body, even by one byte', () => {
    assert.equal(verifySignature(Buffer.from(`${BODY}\n`), headersFor(BODY), SECRET, NOW), false);
    assert.equal(verifySignature(Buffer.from(BODY.replace('m1', 'm2')), headersFor(BODY), SECRET, NOW), false);
  });

  test('a changed id or timestamp', () => {
    const good = headersFor(BODY);
    assert.equal(verifySignature(raw, { ...good, signedId: 'other' }, SECRET, NOW), false);
    assert.equal(verifySignature(raw, { ...good, timestamp: String(NOW + 1) }, SECRET, NOW), false);
  });

  test('the raw bytes are what is signed, not the JSON they parse to', () => {
    const pretty = Buffer.from(JSON.stringify(JSON.parse(BODY), null, 2));
    const headers = headersFor(pretty);
    assert.equal(verifySignature(pretty, headers, SECRET, NOW), true);
    // The same JSON, re-serialized, is different bytes and fails.
    assert.equal(verifySignature(Buffer.from(JSON.stringify(JSON.parse(pretty.toString()))), headers, SECRET, NOW), false);
    // So is the same JSON with its keys in another order.
    const reordered = Buffer.from('{"payload":{"message_id":"m1"},"event":"message.delivered","field":"message"}');
    assert.equal(verifySignature(reordered, headersFor(BODY), SECRET, NOW), false);
  });

  test('the replay window: 300 seconds pass and 301 do not, in the past', () => {
    assert.equal(REPLAY_WINDOW_SECONDS, 300);
    assert.equal(verifySignature(raw, headersFor(BODY), SECRET, NOW + 300), true);
    assert.equal(verifySignature(raw, headersFor(BODY), SECRET, NOW + 301), false);
  });

  test('the replay window: a timestamp in the future is held to the same edge', () => {
    assert.equal(verifySignature(raw, headersFor(BODY), SECRET, NOW - 300), true);
    assert.equal(verifySignature(raw, headersFor(BODY), SECRET, NOW - 301), false);
  });

  test('a fractional clock is compared as it is', () => {
    assert.equal(verifySignature(raw, headersFor(BODY), SECRET, NOW + 300.4), false);
    assert.equal(verifySignature(raw, headersFor(BODY), SECRET, NOW + 299.9), true);
  });

  test('a timestamp that is not whole seconds is refused, even when the signature matches it', () => {
    for (const bad of ['abc', '', ' ', '-5', '1e9', '1700000000.5', '0x10', `${NOW}000`, '١٧٠٠٠٠٠٠٠٠', `${NOW}abc`, `${NOW} `]) {
      assert.equal(verifySignature(raw, headersFor(BODY, SECRET, bad), SECRET, NOW), false, JSON.stringify(bad));
    }
  });

  test('several signatures: one good one is enough, in any position', () => {
    const good = headersFor(BODY).signature;
    const bad = signPayload(BODY, ID, String(NOW), OLD_SECRET);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: `${bad} ${good}` }, SECRET, NOW), true);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: `${good} ${bad}` }, SECRET, NOW), true);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: `${bad} v1,garbage` }, SECRET, NOW), false);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: `  ${good}   ` }, SECRET, NOW), true);
  });

  test('only the first ten signatures are tried', () => {
    const good = headersFor(BODY).signature;
    const filler = Array.from({ length: 10 }, (_, i) => `v1,bad${i}`);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: [...filler.slice(0, 9), good].join(' ') }, SECRET, NOW), true);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: [...filler, good].join(' ') }, SECRET, NOW), false);
  });

  test('a signature of another version or without the prefix does not match', () => {
    const good = headersFor(BODY).signature;
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: good.replace('v1,', 'v2,') }, SECRET, NOW), false);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: good.slice(3) }, SECRET, NOW), false);
    assert.equal(verifySignature(raw, { ...headersFor(BODY), signature: good.toUpperCase() }, SECRET, NOW), false);
  });

  test('several secrets: a delivery signed with the old or the new one passes while a secret is rotated', () => {
    const both = [SECRET, OLD_SECRET];
    assert.equal(verifySignature(raw, headersFor(BODY, SECRET), both, NOW), true);
    assert.equal(verifySignature(raw, headersFor(BODY, OLD_SECRET), both, NOW), true);
    assert.equal(verifySignature(raw, headersFor(BODY, fakeSecret('a-third-secret-abcdefghijklmnop')), both, NOW), false);
  });

  test('no secret, or only empty ones, never verifies', () => {
    assert.equal(verifySignature(raw, headersFor(BODY), [], NOW), false);
    assert.equal(verifySignature(raw, headersFor(BODY), '', NOW), false);
    assert.equal(verifySignature(raw, headersFor(BODY), ['', ''], NOW), false);
    assert.equal(verifySignature(raw, headersFor(BODY, ''), [''], NOW), false);
  });

  test('an empty secret in the list is skipped and the others still work', () => {
    assert.equal(verifySignature(raw, headersFor(BODY), ['', SECRET], NOW), true);
  });

  test('a missing header part never verifies', () => {
    const good = headersFor(BODY);
    assert.equal(verifySignature(raw, { ...good, signedId: '' }, SECRET, NOW), false);
    assert.equal(verifySignature(raw, { ...good, timestamp: '' }, SECRET, NOW), false);
    assert.equal(verifySignature(raw, { ...good, signature: '' }, SECRET, NOW), false);
  });

  test('an empty body can be signed and verified', () => {
    assert.equal(verifySignature(Buffer.alloc(0), headersFor(''), SECRET, NOW), true);
  });

  test('the clock defaults to now', () => {
    const stamp = String(Math.floor(Date.now() / 1000));
    assert.equal(verifySignature(raw, headersFor(BODY, SECRET, stamp), SECRET), true);
    assert.equal(verifySignature(raw, headersFor(BODY, SECRET, String(Math.floor(Date.now() / 1000) - 400)), SECRET), false);
  });
});

describe('webhookHeaders', () => {
  const v2 = (extra: Record<string, string> = {}) => new Headers({ 'webhook-id': ID, 'webhook-timestamp': String(NOW), 'webhook-signature': 'v1,abc', ...extra });

  test('version 2 headers: the webhook id is the event id', () => {
    assert.deepEqual(webhookHeaders(v2()), { signedId: ID, timestamp: String(NOW), signature: 'v1,abc', eventId: ID });
  });

  test('version 1 headers: the event id header is not read, because the signature does not cover it', () => {
    const headers = new Headers({ 'x-webhook-id': 'delivery-1', 'x-webhook-timestamp': String(NOW), 'x-webhook-signature': 'v1,abc', 'x-webhook-event-id': 'event-9' });
    assert.deepEqual(webhookHeaders(headers), { signedId: 'delivery-1', timestamp: String(NOW), signature: 'v1,abc', eventId: null });
    assert.deepEqual(webhookHeaders(new Headers({ 'x-webhook-id': 'd', 'x-webhook-timestamp': String(NOW), 'x-webhook-signature': 'v1,abc' }))?.eventId, null);
  });

  test('a version 1 delivery verifies with its signed id and is claimed under a hash of its signed body', () => {
    const signed = signPayload(BODY, 'delivery-1', String(NOW), SECRET);
    const headers = webhookHeaders(new Headers({ 'x-webhook-id': 'delivery-1', 'x-webhook-timestamp': String(NOW), 'x-webhook-signature': signed, 'x-webhook-event-id': 'event-9' }));
    assert.ok(headers);
    assert.equal(verifySignature(Buffer.from(BODY), headers, SECRET, NOW), true);
    const key = eventKey(headers, Buffer.from(BODY));
    assert.match(key, /^v1:[0-9a-f]{64}$/);
    // Another event id header, another delivery id or another timestamp does not make another key, and another body does.
    const other = webhookHeaders(new Headers({ 'x-webhook-id': 'delivery-2', 'x-webhook-timestamp': String(NOW + 1), 'x-webhook-signature': 'v1,abc', 'x-webhook-event-id': 'event-10' }));
    assert.equal(eventKey(other as NonNullable<typeof other>, Buffer.from(BODY)), key);
    assert.notEqual(eventKey(headers, Buffer.from(`${BODY} `)), key);
  });

  test('a version 2 delivery is claimed under its signed webhook id', () => {
    const headers = webhookHeaders(v2());
    assert.equal(eventKey(headers as NonNullable<typeof headers>, Buffer.from(BODY)), ID);
  });

  test('version 2 wins when both are present', () => {
    const both = v2({ 'x-webhook-id': 'd', 'x-webhook-timestamp': '1', 'x-webhook-signature': 'v1,zzz', 'x-webhook-event-id': 'e' });
    assert.equal(webhookHeaders(both)?.eventId, ID);
  });

  test('a half version 2 set falls back to version 1 when that is complete', () => {
    const headers = new Headers({ 'webhook-id': ID, 'x-webhook-id': 'd', 'x-webhook-timestamp': String(NOW), 'x-webhook-signature': 'v1,abc', 'x-webhook-event-id': 'e' });
    assert.equal(webhookHeaders(headers)?.eventId, null);
    assert.equal(webhookHeaders(headers)?.signedId, 'd');
  });

  test('missing headers give null', () => {
    assert.equal(webhookHeaders(new Headers()), null);
    for (const drop of ['webhook-id', 'webhook-timestamp', 'webhook-signature']) {
      const headers = v2();
      headers.delete(drop);
      assert.equal(webhookHeaders(headers), null, drop);
    }
  });

  test('blank values are missing, and values are trimmed', () => {
    assert.equal(webhookHeaders(v2({ 'webhook-signature': '   ' })), null);
    assert.equal(webhookHeaders(v2({ 'webhook-id': `  ${ID}  ` }))?.eventId, ID);
  });

  test('header names are not case sensitive', () => {
    const headers = new Headers();
    headers.set('Webhook-Id', ID);
    headers.set('Webhook-Timestamp', String(NOW));
    headers.set('Webhook-Signature', 'v1,abc');
    assert.equal(webhookHeaders(headers)?.signedId, ID);
  });
});
