import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cleanText, hasEmoji, hasMarkup, hasNewline, hasPlaceholder, smsLength, substitute, toSentText, variablesIn, VARIABLE_NAME, wordCount } from '../src/text.ts';

const a = (n: number) => 'a'.repeat(n);

describe('smsLength, GSM-7', () => {
  test('160 characters are one segment, 161 are two', () => {
    assert.deepEqual(smsLength(a(160)), { encoding: 'GSM-7', units: 160, segments: 1, perSegment: 160 });
    assert.deepEqual(smsLength(a(161)), { encoding: 'GSM-7', units: 161, segments: 2, perSegment: 153 });
  });

  test('153 per segment: 306 is two, 307 is three, 459 is three, 460 is four', () => {
    assert.equal(smsLength(a(306)).segments, 2);
    assert.equal(smsLength(a(307)).segments, 3);
    assert.equal(smsLength(a(153 * 3)).segments, 3);
    assert.equal(smsLength(a(153 * 3 + 1)).segments, 4);
  });

  test('an empty text is zero segments', () => {
    assert.equal(smsLength('').segments, 0);
    assert.equal(smsLength('').encoding, 'GSM-7');
  });

  test('the braces count 2 each', () => {
    assert.equal(smsLength('{').units, 2);
    assert.equal(smsLength('{}').units, 4);
    for (const char of ['\\', '|', '^', '€', '[', ']', '~']) assert.equal(smsLength(char).units, 2, char);
  });

  test('Balance: {amount} costs 19 and is still GSM-7', () => {
    assert.equal('Balance: {amount}'.length, 17);
    assert.deepEqual(smsLength('Balance: {amount}'), { encoding: 'GSM-7', units: 19, segments: 1, perSegment: 160 });
  });

  test('160 units with an extension character fit one segment, 161 do not', () => {
    assert.equal(smsLength(a(158) + '{').segments, 1);
    assert.equal(smsLength(a(159) + '{').segments, 2);
  });

  test('accented letters of the GSM-7 set and a line break cost one', () => {
    assert.deepEqual(smsLength('café Ñandù\n£$¥'), { encoding: 'GSM-7', units: 'café Ñandù\n£$¥'.length, segments: 1, perSegment: 160 });
  });

  test('an extension character is not split across a segment boundary', () => {
    // 152 characters and a brace would end at 154 in the first segment, so the brace moves to the second.
    const text = a(152) + '{' + a(152);
    assert.equal(smsLength(text).units, 306);
    assert.equal(Math.ceil(306 / 153), 2);
    assert.equal(smsLength(text).segments, 3);
    // With 151 characters before the brace it fits at the end of the first segment (153) and the text is two segments.
    assert.equal(smsLength(a(151) + '{' + a(153)).segments, 2);
  });
});

describe('smsLength, UCS-2', () => {
  test('one character outside GSM-7 re-encodes the whole text', () => {
    const text = `${a(100)}\u2192`;
    assert.deepEqual(smsLength(text), { encoding: 'UCS-2', units: 101, segments: 2, perSegment: 67 });
  });

  test('70 characters are one segment, 71 are two', () => {
    assert.deepEqual(smsLength('\u2192' + a(69)), { encoding: 'UCS-2', units: 70, segments: 1, perSegment: 70 });
    assert.deepEqual(smsLength('\u2192' + a(70)), { encoding: 'UCS-2', units: 71, segments: 2, perSegment: 67 });
  });

  test('67 per segment: 134 is two, 135 is three', () => {
    assert.equal(smsLength('\u2192' + a(133)).segments, 2);
    assert.equal(smsLength('\u2192' + a(134)).segments, 3);
  });

  test('an emoji is two UTF-16 units', () => {
    assert.deepEqual(smsLength('\u{1F600}'), { encoding: 'UCS-2', units: 2, segments: 1, perSegment: 70 });
    assert.equal(smsLength('\u{1F600}' + a(68)).segments, 1);
    assert.equal(smsLength('\u{1F600}' + a(69)).segments, 2);
  });

  test('the single segment limit counts both units of each emoji', () => {
    const emoji = '\u{1F600}';
    assert.deepEqual(smsLength(emoji.repeat(35)), { encoding: 'UCS-2', units: 70, segments: 1, perSegment: 70 });
    assert.deepEqual(smsLength(emoji.repeat(36)), { encoding: 'UCS-2', units: 72, segments: 2, perSegment: 67 });
  });

  test('67 emoji fill two segments of 33 and need a third for the last one', () => {
    assert.deepEqual(smsLength('\u{1F600}'.repeat(67)), { encoding: 'UCS-2', units: 134, segments: 3, perSegment: 67 });
  });

  test('a surrogate pair moves to the next segment when only one unit is left', () => {
    const emoji = '\u{1F600}';
    assert.equal(smsLength(a(65) + emoji + a(67)).segments, 2);
    assert.equal(smsLength(a(66) + emoji + a(66)).segments, 3);
  });

  test('curly quotes, dashes and the ellipsis are not GSM-7', () => {
    for (const char of ['\u201C', '\u2019', '\u2013', '\u2014', '\u2026', '\u2122']) assert.equal(smsLength(`Hi ${char}`).encoding, 'UCS-2', char);
  });

  test('a brace in a Unicode text costs one unit', () => {
    assert.equal(smsLength('\u2192{').units, 2);
  });
});

describe('variablesIn, substitute, toSentText', () => {
  test('variablesIn lists names once, in order of first use', () => {
    assert.deepEqual(variablesIn('Hi {{b}} and {{a}} and {{b}}'), ['b', 'a']);
    assert.deepEqual(variablesIn('no variables {here}'), []);
    assert.deepEqual(variablesIn(''), []);
  });

  test('variablesIn trims space inside the braces and keeps a bad name for the validator', () => {
    assert.deepEqual(variablesIn('Hi {{ name }}'), ['name']);
    assert.deepEqual(variablesIn('Hi {{1st}} {{a b}}'), ['1st', 'a b']);
    assert.deepEqual(variablesIn('Hi {{}}'), ['']);
  });

  test('variable names are letters, digits and underscores, starting with a letter', () => {
    for (const ok of ['a', 'firstName', 'order_2', 'A1']) assert.match(ok, VARIABLE_NAME);
    for (const bad of ['', '1a', '_a', 'a b', 'a-b', 'é']) assert.doesNotMatch(bad, VARIABLE_NAME);
  });

  test('substitute fills known names and leaves unknown ones as they are', () => {
    assert.equal(substitute('Hi {{a}}, {{b}}!', { a: 'Maya' }), 'Hi Maya, {{b}}!');
    assert.equal(substitute('Hi {{ a }}', { a: 'Maya' }), 'Hi Maya');
    assert.equal(substitute('plain', { a: 'x' }), 'plain');
  });

  test('substitute treats a value as text', () => {
    assert.equal(substitute('Hi {{a}}', { a: '$& $1 {{b}}' }), 'Hi $& $1 {{b}}');
  });

  test('substitute ignores names that only exist on the prototype', () => {
    assert.equal(substitute('{{constructor}} {{toString}} {{__proto__}}', {}), '{{constructor}} {{toString}} {{__proto__}}');
  });

  test('toSentText writes the position of the name, and leaves a name it does not know', () => {
    assert.equal(toSentText('Hi {{b}} and {{a}} and {{b}}', ['b', 'a']), 'Hi {{0:variable}} and {{1:variable}} and {{0:variable}}');
    assert.equal(toSentText('Hi {{ a }}', ['a']), 'Hi {{0:variable}}');
    assert.equal(toSentText('Hi {{zzz}}', ['a']), 'Hi {{zzz}}');
  });
});

describe('cleanText', () => {
  test('anything that is not text is an empty string', () => {
    for (const value of [undefined, null, 5, {}, ['a'], true]) assert.equal(cleanText(value), '');
  });

  test('line breaks are normalised and tabs are kept', () => {
    assert.equal(cleanText('a\r\nb\rc\td'), 'a\nb\nc\td');
  });

  test('control characters, zero width characters and bidirectional overrides are removed', () => {
    assert.equal(cleanText('a\u0000b\u0007c\u001bd\u007fe'), 'abcde');
    assert.equal(cleanText('a\u200bb\u200cc\u200dd\u200ee\u200ff'), 'abcdef');
    assert.equal(cleanText('a\u202eb\u202ac\u202cd\u2028e\u2029f'), 'abcdef');
    assert.equal(cleanText('a\u2060b\ufeffc'), 'abc');
  });

  test('visible text, accents and emoji are kept', () => {
    assert.equal(cleanText('Caf\u00e9 \u{1F600} \u4e2d\u6587'), 'Caf\u00e9 \u{1F600} \u4e2d\u6587');
  });

  test('markup and angle brackets are kept as text, not removed', () => {
    assert.equal(cleanText('<b>hi</b> & *bold*'), '<b>hi</b> & *bold*');
  });
});

describe('wordCount', () => {
  test('words are runs between whitespace, and placeholders are removed first', () => {
    assert.equal(wordCount('Hi {{a}} there'), 2);
    // The `!` and the `.` that follow a placeholder stand alone once it is removed, so each is a word.
    assert.equal(wordCount('Hello {{0:variable}}! Welcome to {{1:variable}}. We are glad to have you on board.'), 13);
    assert.equal(wordCount('  spaced   out\n\nwords '), 3);
    assert.equal(wordCount(''), 0);
    assert.equal(wordCount('{{a}}'), 0);
  });

  test('a symbol standing alone is a word', () => {
    assert.equal(wordCount('{{a}} | {{b}}'), 1);
  });

  test('the placeholder is a break between words', () => {
    assert.equal(wordCount('one{{a}}two'), 2);
  });
});

describe('the character checks', () => {
  test('hasEmoji', () => {
    for (const yes of ['\u{1F600}', 'tea \u2615', '\u{1F1FA}\u{1F1F8}', '1\uFE0F\u20E3', '\u2764\uFE0F']) assert.equal(hasEmoji(yes), true, yes);
    for (const no of ['plain text', '123 #*', 'caf\u00e9', '\u4e2d\u6587', '']) assert.equal(hasEmoji(no), false, no);
  });

  test('hasMarkup is * _ ~', () => {
    assert.equal(hasMarkup('a*b'), true);
    assert.equal(hasMarkup('a_b'), true);
    assert.equal(hasMarkup('a~b'), true);
    assert.equal(hasMarkup('a-b+c'), false);
  });

  test('hasNewline and hasPlaceholder', () => {
    assert.equal(hasNewline('a\nb'), true);
    assert.equal(hasNewline('a\rb'), true);
    assert.equal(hasNewline('a b'), false);
    assert.equal(hasPlaceholder('a {{b}}'), true);
    assert.equal(hasPlaceholder('a {b}'), false);
  });
});
