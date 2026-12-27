import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { dollars, whyText } from '../lib/client/format.ts';

describe('dollars', () => {
  test('shows every digit Sent reports, up to six, and at least two decimals', () => {
    assert.equal(dollars(0.0125), '$0.0125');
    assert.equal(dollars(0.0079), '$0.0079');
    assert.equal(dollars(0.0237), '$0.0237');
    assert.equal(dollars(0.024), '$0.024');
    assert.equal(dollars(0.01), '$0.01');
    assert.equal(dollars(1.5), '$1.50');
    assert.equal(dollars(12), '$12.00');
    assert.equal(dollars(0), '$0.00');
    assert.equal(dollars(0.1 + 0.2), '$0.30');
  });
});

describe('whyText', () => {
  test('shows a reason that the help repeats once, as the help', () => {
    const help = 'The recipient is not on this channel: no RCS capable handset. Use automatic routing so Sent can fall back to SMS.';
    assert.deepEqual(whyText('The recipient is not on this channel: no RCS-capable handset', help), { reason: null, help });
  });
  test('keeps a reason and a help that say different things', () => {
    assert.deepEqual(whyText('Carrier rejected the message', 'Check the content.'), { reason: 'Carrier rejected the message', help: 'Check the content.' });
    assert.deepEqual(whyText(null, 'Check the content.'), { reason: null, help: 'Check the content.' });
    assert.deepEqual(whyText('Only a reason', null), { reason: 'Only a reason', help: null });
  });
});
