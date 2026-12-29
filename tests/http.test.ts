import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sameOrigin } from '../src/http.ts';

const post = (headers: Record<string, string>) => new Request('http://cards.internal:3000/api/sends', { method: 'POST', headers });

describe('sameOrigin', () => {
  test('a request with no Origin, or an Origin of this host, passes, and another host does not', () => {
    assert.equal(sameOrigin(post({})), true);
    assert.equal(sameOrigin(post({ origin: 'http://cards.internal:3000' })), true);
    assert.equal(sameOrigin(post({ origin: 'https://evil.example' })), false);
    assert.equal(sameOrigin(post({ origin: 'null' })), false);
  });

  test('a host that a proxy forwarded counts only when TRUST_PROXY says a proxy writes that header', () => {
    const forwarded = post({ origin: 'https://cards.example.com', 'x-forwarded-host': 'cards.example.com' });
    assert.equal(sameOrigin(forwarded, 1), true);
    assert.equal(sameOrigin(forwarded), false);
    assert.equal(sameOrigin(forwarded, false), false);
    // The header of an attacker names the attacker's own site, and nothing trusts it without a proxy.
    assert.equal(sameOrigin(post({ origin: 'https://evil.example', 'x-forwarded-host': 'evil.example' })), false);
  });
});
