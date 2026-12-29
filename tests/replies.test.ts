import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { resolveActions } from '../src/compose.ts';
import { reminderCard, roastsCarousel, shippedCard } from '../src/examples.ts';
import { OPT_IN_KEYWORDS, OPT_OUT_KEYWORDS, RESERVED_KEYWORDS } from '../src/limits.ts';
import { defineCard } from '../src/model.ts';
import { isOptInText, isOptOutText, matchReply } from '../src/replies.ts';

const reminder = resolveActions(reminderCard);
const roasts = resolveActions(roastsCarousel);

describe('matchReply', () => {
  test('the label of a chip', () => {
    assert.deepEqual(matchReply('Confirm', reminder), { actionIndex: 0, label: 'Confirm', via: 'label' });
    assert.deepEqual(matchReply('Reschedule', reminder), { actionIndex: 1, label: 'Reschedule', via: 'label' });
  });

  test('the Tapped: prefix of the docs', () => {
    assert.deepEqual(matchReply('Tapped: Confirm', reminder), { actionIndex: 0, label: 'Confirm', via: 'label' });
    assert.deepEqual(matchReply('tapped:reschedule', reminder), { actionIndex: 1, label: 'Reschedule', via: 'label' });
    assert.deepEqual(matchReply('Tapped:   Order Colombia', roasts), { actionIndex: 1, label: 'Order Colombia', via: 'label' });
  });

  test('the keyword, typed on SMS', () => {
    assert.deepEqual(matchReply('CONFIRM', reminder)?.via, 'label');
    assert.deepEqual(matchReply('ethiopia', roasts), { actionIndex: 0, label: 'Order Ethiopia', via: 'keyword' });
    assert.deepEqual(matchReply('SUMATRA', roasts), { actionIndex: 2, label: 'Order Sumatra', via: 'keyword' });
  });

  test('case, surrounding space and inner space do not matter', () => {
    assert.equal(matchReply('  cOnFiRm  ', reminder)?.actionIndex, 0);
    assert.equal(matchReply('order   colombia', roasts)?.actionIndex, 1);
    assert.equal(matchReply('\nOrder Colombia\n', roasts)?.actionIndex, 1);
  });

  test('a trailing full stop or exclamation mark', () => {
    assert.equal(matchReply('Confirm.', reminder)?.actionIndex, 0);
    assert.equal(matchReply('confirm!', reminder)?.actionIndex, 0);
    assert.equal(matchReply('Tapped: Confirm.', reminder)?.actionIndex, 0);
    assert.equal(matchReply('Sumatra...', roasts)?.actionIndex, 2);
  });

  test('a sentence that only contains the word is not a match', () => {
    assert.equal(matchReply('yes please confirm', reminder), null);
    assert.equal(matchReply('I want sumatra', roasts), null);
    assert.equal(matchReply('Is parking free?', reminder), null);
  });

  test('a url or call action never matches, by label or by anything else', () => {
    const shipped = resolveActions(shippedCard);
    assert.equal(matchReply('Track order', shipped), null);
    assert.equal(matchReply('Tapped: Track order', shipped), null);
    assert.equal(matchReply('Call support', shipped), null);
    assert.equal(matchReply('CALL', shipped), null);
    assert.equal(matchReply('TRACK', shipped), null);
    assert.equal(matchReply('Get directions', reminder), null);
    assert.deepEqual(matchReply('Reschedule', shipped), { actionIndex: 1, label: 'Reschedule', via: 'label' });
  });

  test('no match returns null, for empty text and for no actions', () => {
    assert.equal(matchReply('', reminder), null);
    assert.equal(matchReply('   ', reminder), null);
    assert.equal(matchReply('Confirm', []), null);
  });

  test('a label wins over a keyword of another action', () => {
    const actions = resolveActions(
      defineCard({
        name: 'c',
        title: 't',
        description: 'd',
        actions: [
          { type: 'reply', label: 'Later', keyword: 'YES' },
          { type: 'reply', label: 'Yes', keyword: 'LATER' },
        ],
      }),
    );
    assert.deepEqual(matchReply('Yes', actions), { actionIndex: 1, label: 'Yes', via: 'label' });
    assert.deepEqual(matchReply('Later', actions), { actionIndex: 0, label: 'Later', via: 'label' });
  });

  test('the index is the position among all actions, not among replies', () => {
    const actions = resolveActions(shippedCard);
    assert.equal(matchReply('RESCHEDULE', actions)?.actionIndex, 1);
  });

  test('a label with a trailing full stop is matched against the typed text with one', () => {
    const actions = resolveActions(defineCard({ name: 'c', title: 't', description: 'd', actions: [{ type: 'reply', label: 'Sounds good.', keyword: 'GOOD' }] }));
    assert.equal(matchReply('Sounds good.', actions)?.via, 'label');
    // A tap sends the label as it is, so a label that ends in a full stop is matched exactly.
  });
});

describe('isOptOutText and isOptInText', () => {
  test('the ten default keywords are all reserved, five of them opt out and three opt in', () => {
    assert.equal(RESERVED_KEYWORDS.length, 10);
    assert.deepEqual([...OPT_OUT_KEYWORDS, ...OPT_IN_KEYWORDS, 'HELP', 'INFO'].sort(), [...RESERVED_KEYWORDS].sort());
  });

  for (const word of OPT_OUT_KEYWORDS) {
    test(`${word} opts out, in any case and with space around it`, () => {
      assert.equal(isOptOutText(word), true);
      assert.equal(isOptOutText(word.toLowerCase()), true);
      assert.equal(isOptOutText(`  ${word}\n`), true);
      assert.equal(isOptInText(word), false);
    });
  }

  for (const word of OPT_IN_KEYWORDS) {
    test(`${word} opts in, in any case and with space around it`, () => {
      assert.equal(isOptInText(word), true);
      assert.equal(isOptInText(word.toLowerCase()), true);
      assert.equal(isOptInText(` ${word} `), true);
      assert.equal(isOptOutText(word), false);
    });
  }

  test('HELP and INFO are neither', () => {
    for (const word of ['HELP', 'INFO']) {
      assert.equal(isOptOutText(word), false);
      assert.equal(isOptInText(word), false);
    }
  });

  test('the whole text must be the keyword: please stop is not an opt out', () => {
    assert.equal(isOptOutText('please stop'), false);
    assert.equal(isOptOutText('stop please'), false);
    assert.equal(isOptOutText('STOP.'), false);
    assert.equal(isOptOutText('STOPALL'), false);
    assert.equal(isOptOutText(''), false);
    assert.equal(isOptInText('please start'), false);
    assert.equal(isOptInText('START!'), false);
  });
});

describe('matchReply: Unicode normalization', () => {
  test('a tap in the other normalization form of the label matches', () => {
    const actions = resolveActions(defineCard({ name: 'n', title: 't', description: 'd', actions: [{ type: 'reply', label: 'Caf\u00e9', keyword: 'CAFE' }] }));
    assert.equal(matchReply('Cafe\u0301', actions)?.via, 'label');
  });
});
