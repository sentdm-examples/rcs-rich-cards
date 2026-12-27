import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { compose } from '../src/compose.ts';
import { reminderCard, roastsCarousel, shippedCard } from '../src/examples.ts';
import { defineCard, defineCarousel } from '../src/model.ts';
import { renderRcs, renderSms } from '../src/render.ts';
import { smsLength } from '../src/text.ts';

describe('renderRcs', () => {
  test('the shipped card: header, text with the samples, footer, three chips and the STOP chip', () => {
    const rendering = renderRcs(shippedCard);
    assert.equal(rendering.header, 'Your order has shipped');
    assert.equal(rendering.text, 'Hi Maya, your Harbor Coffee order #4821 is on its way and should arrive by Thursday at your door.');
    assert.equal(rendering.footer, 'Harbor Coffee Roasters');
    assert.deepEqual(rendering.chips, [
      { label: 'Track order', kind: 'url', target: 'https://example.com/track' },
      { label: 'Reschedule', kind: 'reply', target: null },
      { label: 'Call support', kind: 'call', target: '+12125550142' },
    ]);
    assert.equal(rendering.stopChip, true);
  });

  test('the RCS text has no opt out line and does not repeat the title or the footer', () => {
    for (const example of [shippedCard, reminderCard, roastsCarousel]) {
      const { text } = renderRcs(example);
      assert.doesNotMatch(text, /STOP/);
      assert.doesNotMatch(text, /Harbor Coffee Roasters/);
    }
  });

  test('the card note, the STOP note and, for a picture, the picture note', () => {
    const plain = renderRcs(shippedCard).notes;
    assert.equal(plain.length, 2);
    assert.match(plain[0] ?? '', /text with up to 4 suggestion chips/);
    assert.match(plain[1] ?? '', /Sent adds the STOP chip itself/);
    const picture = renderRcs(reminderCard).notes;
    assert.equal(picture.length, 3);
    assert.ok(picture.includes('A picture is carried as a link in the text.'));
  });

  test('the carousel note says rich cards and carousels are not sent yet, and the chips are one per card', () => {
    const rendering = renderRcs(roastsCarousel);
    assert.match(rendering.notes[0] ?? '', /does not send rich cards or carousels yet/);
    assert.deepEqual(rendering.chips.map((chip) => chip.label), ['Order Ethiopia', 'Order Colombia', 'Order Sumatra']);
    assert.ok(rendering.notes.includes('A picture is carried as a link in the text.'));
  });

  test('a chip label is cut at 25 characters, and a shorter one is kept', () => {
    const card = defineCard({
      name: 'long',
      title: 'T',
      description: 'D',
      actions: [
        { type: 'reply', label: 'L'.repeat(25), keyword: 'ONE' },
        { type: 'reply', label: 'M'.repeat(30), keyword: 'TWO' },
      ],
    });
    const [first, second] = renderRcs(card).chips;
    assert.equal(first?.label.length, 25);
    assert.equal(second?.label, 'M'.repeat(25));
  });

  test('only four chips are shown, and the note names the rest', () => {
    const card = defineCard({ name: 'many', title: 'T', description: 'D', actions: ['A', 'B', 'C', 'D', 'E', 'F'].map((label) => ({ type: 'reply' as const, label, keyword: `K${label}` })) });
    const rendering = renderRcs(card);
    assert.equal(rendering.chips.length, 4);
    assert.ok(rendering.notes.some((note) => /Action 5 onward is written into the text/.test(note)));
    assert.match(rendering.text, /E: reply KE\nF: reply KF/);
  });

  test('header and footer are null when empty', () => {
    const rendering = renderRcs(defineCard({ name: 'bare', title: '', description: 'Only text', actions: [] }));
    assert.equal(rendering.header, null);
    assert.equal(rendering.footer, null);
    assert.equal(rendering.text, 'Only text');
    assert.deepEqual(rendering.chips, []);
    assert.equal(rendering.stopChip, true);
  });

  test('a carousel without a footer has none', () => {
    const rendering = renderRcs(defineCarousel({ name: 'c', title: 'T', cards: [{ title: 'A', description: 'a' }, { title: 'B', description: 'b' }] }));
    assert.equal(rendering.footer, null);
    assert.equal(rendering.header, 'T');
  });

  test('a variable in the title is filled in', () => {
    const rendering = renderRcs(defineCard({ name: 'v', title: 'Hello {{who}}', description: 'D', actions: [], variables: { who: 'Maya' } }));
    assert.equal(rendering.header, 'Hello Maya');
  });
});

describe('variable overrides', () => {
  test('given values replace the samples, in the header, the text and the SMS', () => {
    const given = { firstName: 'Sam', orderNumber: '#9000' };
    const rcs = renderRcs(shippedCard, given);
    assert.match(rcs.text, /^Hi Sam, your Harbor Coffee order #9000 is on its way and should arrive by Thursday/);
    assert.match(renderSms(shippedCard, given).text, /Hi Sam, your Harbor Coffee order #9000/);
  });

  test('a name the card does not declare is ignored', () => {
    assert.equal(renderRcs(shippedCard, { nothing: 'x' }).text, renderRcs(shippedCard).text);
  });

  test('an empty value is used as it is', () => {
    assert.match(renderRcs(shippedCard, { firstName: '' }).text, /^Hi , your/);
  });

  test('a placeholder that is not declared stays visible', () => {
    const rendering = renderRcs(defineCard({ name: 'u', title: 'T', description: 'Hi {{who}} friend', actions: [] }));
    assert.equal(rendering.text, 'Hi {{who}} friend');
  });

  test('the carousel intro takes the value', () => {
    assert.match(renderRcs(roastsCarousel, { firstName: 'Dana' }).text, /^Hi Dana, three beans/);
  });
});

describe('renderSms', () => {
  test('the shipped card as the person reads it, with its length', () => {
    const rendering = renderSms(shippedCard);
    assert.equal(
      rendering.text,
      [
        'Your order has shipped',
        'Hi Maya, your Harbor Coffee order #4821 is on its way and should arrive by Thursday at your door.',
        '',
        'Track order: https://example.com/track',
        'Reschedule: reply RESCHEDULE',
        'Call support: +12125550142',
        '',
        'Harbor Coffee Roasters',
        'Reply STOP to opt out.',
      ].join('\n'),
    );
    assert.equal(rendering.encoding, 'GSM-7');
    assert.equal(rendering.units, rendering.text.length);
    assert.deepEqual({ ...rendering, text: undefined }, { ...smsLength(rendering.text), text: undefined });
    assert.ok(rendering.segments >= 2);
  });

  test('the SMS text of the reminder holds the picture line and both reply words', () => {
    const { text } = renderSms(reminderCard);
    assert.match(text, /Photo \(The roastery tasting room\): https:\/\/example\.com\/images\/roastery\.jpg/);
    assert.match(text, /Confirm: reply CONFIRM\nReschedule: reply RESCHEDULE\nGet directions: https:\/\/example\.com\/directions/);
  });

  test('the carousel as SMS numbers the cards and lists each reply word', () => {
    const { text } = renderSms(roastsCarousel);
    assert.match(text, /1\. Ethiopia Yirgacheffe/);
    assert.match(text, /Order Colombia: reply COLOMBIA/);
    assert.match(text, /3\. Sumatra Mandheling/);
  });

  test('the opt out line option reaches the preview', () => {
    assert.doesNotMatch(renderSms(shippedCard, {}, { optOutLine: false }).text, /STOP/);
    assert.ok(renderSms(shippedCard, {}, { optOutLine: 'Text STOP to end.' }).text.endsWith('Text STOP to end.'));
  });

  test('the text of the preview is the composed text with the values put in', () => {
    const composed = compose(reminderCard).smsBody;
    assert.equal(renderSms(reminderCard, { firstName: '{{firstName}}' }).text, composed);
  });

  test('an emoji in a value turns the SMS into Unicode', () => {
    const rendering = renderSms(shippedCard, { firstName: 'Maya \u{1F600}' });
    assert.equal(rendering.encoding, 'UCS-2');
    assert.equal(rendering.perSegment, 67);
  });
});
