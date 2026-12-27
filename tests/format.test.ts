import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { whyText } from '../lib/client/format.ts';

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
