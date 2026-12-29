import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { compose } from '../src/compose.ts';
import { EXAMPLES } from '../src/examples.ts';
import { RESERVED_KEYWORDS } from '../src/limits.ts';
import { type Action, type Card, type Carousel, defineCard, defineCarousel, type Issue } from '../src/model.ts';
import { hasErrors, validate } from '../src/validate.ts';

const yes: Action = { type: 'reply', label: 'Yes', keyword: 'YES' };

const card = (over: Partial<Omit<Card, 'kind'>> = {}): Card =>
  defineCard({ name: 'Harbor test card', title: 'Hello', description: 'Hi there friends of the roastery', footer: 'Harbor Coffee Roasters', actions: [yes], ...over });

const carousel = (cards: number, over: Partial<Omit<Carousel, 'kind'>> = {}): Carousel =>
  defineCarousel({
    name: 'Harbor test carousel',
    title: 'Hello',
    cards: Array.from({ length: cards }, (_, i) => ({ title: `Card ${i + 1}`, description: `About card ${i + 1}` })),
    ...over,
  });

const rulesOf = (issues: Issue[], severity?: Issue['severity']) => issues.filter((issue) => !severity || issue.severity === severity).map((issue) => issue.rule);
const has = (issues: Issue[], rule: string, severity: Issue['severity'] = 'error') => issues.some((issue) => issue.rule === rule && issue.severity === severity);
const quiet = { optOutLine: false } as const;

const reply = (n: number): Action => ({ type: 'reply', label: `Choice ${n}`, keyword: `CHOICE${n}` });
const url = (n: number): Action => ({ type: 'url', label: `Link ${n}`, url: `https://example.com/${n}` });
const call = (n: number): Action => ({ type: 'call', label: `Call ${n}`, phone: '+12125550142' });

describe('the examples and the base card', () => {
  for (const [name, example] of Object.entries(EXAMPLES)) {
    test(`${name} has no errors`, () => {
      assert.deepEqual(rulesOf(validate(example), 'error'), []);
      assert.equal(hasErrors(validate(example)), false);
    });
  }

  test('the base card used below has no issue at all', () => {
    assert.deepEqual(validate(card()), []);
  });

  test('hasErrors tells an error from a warning', () => {
    assert.equal(hasErrors([{ severity: 'warning', path: '', rule: 'x', message: 'm' }]), false);
    assert.equal(hasErrors([{ severity: 'error', path: '', rule: 'x', message: 'm' }]), true);
    assert.equal(hasErrors([]), false);
  });

  test('every issue has a path, a stable rule code and a message', () => {
    for (const issue of validate(card({ name: '', title: '', description: '' }))) {
      assert.equal(typeof issue.path, 'string');
      assert.match(issue.rule, /^[a-z0-9-]+$/);
      assert.ok(issue.message.length > 0);
    }
  });
});

describe('name, title and footer', () => {
  test('name-required, and the name is trimmed first', () => {
    assert.ok(has(validate(card({ name: '' })), 'name-required'));
    assert.ok(has(validate(card({ name: '   ' })), 'name-required'));
  });

  test('name-too-long at 256, fine at 255', () => {
    assert.equal(has(validate(card({ name: 'n'.repeat(255) })), 'name-too-long'), false);
    assert.ok(has(validate(card({ name: 'n'.repeat(256) })), 'name-too-long'));
  });

  test('name-reserved for sent_ in any case', () => {
    assert.ok(has(validate(card({ name: 'sent_welcome' })), 'name-reserved'));
    assert.ok(has(validate(card({ name: 'SENT_welcome' })), 'name-reserved'));
    assert.equal(has(validate(card({ name: 'sent welcome' })), 'name-reserved'), false);
  });

  test('title-required', () => {
    assert.ok(has(validate(card({ title: '' })), 'title-required'));
  });

  test('header 60 passes and 61 fails', () => {
    assert.equal(has(validate(card({ title: 'h'.repeat(60) })), 'header-too-long'), false);
    assert.ok(has(validate(card({ title: 'h'.repeat(61) })), 'header-too-long'));
  });

  test('header newline, emoji and markup', () => {
    assert.ok(has(validate(card({ title: 'one\ntwo' })), 'header-newline'));
    assert.ok(has(validate(card({ title: 'Hello \u{1F600}' })), 'header-emoji'));
    for (const mark of ['*', '_', '~']) assert.ok(has(validate(card({ title: `Hello ${mark}there${mark}` })), 'header-markup'), mark);
  });

  test('header-variables: one variable is fine, two are not', () => {
    assert.equal(has(validate(card({ title: 'Hello {{a}}', variables: { a: 'x' } })), 'header-variables'), false);
    assert.ok(has(validate(card({ title: '{{a}} and {{b}}', variables: { a: 'x', b: 'y' } })), 'header-variables'));
  });

  test('footer 60 passes and 61 fails', () => {
    assert.equal(has(validate(card({ footer: 'f'.repeat(60) })), 'footer-too-long'), false);
    assert.ok(has(validate(card({ footer: 'f'.repeat(61) })), 'footer-too-long'));
  });

  test('footer newline, emoji, markup and variables', () => {
    assert.ok(has(validate(card({ footer: 'a\nb' })), 'footer-newline'));
    assert.ok(has(validate(card({ footer: 'Roasters \u{2615}' })), 'footer-emoji'));
    assert.ok(has(validate(card({ footer: 'Roasters *' })), 'footer-markup'));
    assert.ok(has(validate(card({ footer: 'Hi {{a}}', variables: { a: 'x' } })), 'footer-variables'));
  });

  test('no footer is fine', () => {
    assert.deepEqual(rulesOf(validate(card({ footer: '' }))), []);
    const { footer: _footer, ...rest } = card();
    assert.deepEqual(rulesOf(validate(defineCard(rest))), []);
  });
});

describe('content', () => {
  test('description-required', () => {
    assert.ok(has(validate(card({ description: '  ' })), 'description-required'));
  });

  test('picture rules: url, alt, variables, length', () => {
    assert.ok(has(validate(card({ picture: { url: 'ftp://example.com/a.jpg', alt: 'A bag' } })), 'picture-url'));
    assert.ok(has(validate(card({ picture: { url: 'not a url', alt: 'A bag' } })), 'picture-url'));
    assert.ok(has(validate(card({ picture: { url: 'https://example.com/a.jpg', alt: '  ' } })), 'picture-alt'));
    assert.ok(has(validate(card({ picture: { url: 'https://example.com/{{x}}.jpg', alt: 'A bag' }, variables: { x: 'y' } })), 'placeholder-not-allowed'));
    assert.ok(has(validate(card({ picture: { url: 'https://example.com/a.jpg', alt: 'A {{x}} bag' }, variables: { x: 'y' } })), 'placeholder-not-allowed'));
    const long = `https://example.com/${'a'.repeat(1981)}`;
    assert.equal(long.length, 2001);
    assert.ok(has(validate(card({ picture: { url: long, alt: 'A bag' } })), 'url-too-long'));
    assert.equal(has(validate(card({ picture: { url: long.slice(0, 2000), alt: 'A bag' } })), 'url-too-long'), false);
  });

  test('a valid picture passes', () => {
    assert.deepEqual(rulesOf(validate(card({ picture: { url: 'https://example.com/a.jpg', alt: 'A bag' } }), quiet), 'error'), []);
  });

  test('carousel cards: 1 fails, 2 passes, 10 passes, 11 fails', () => {
    assert.ok(has(validate(carousel(0)), 'cards-count'));
    assert.ok(has(validate(carousel(1)), 'cards-count'));
    assert.equal(has(validate(carousel(2)), 'cards-count'), false);
    assert.equal(has(validate(carousel(10)), 'cards-count'), false);
    assert.ok(has(validate(carousel(11)), 'cards-count'));
  });

  test('a carousel card needs a title and a description, and its picture is checked', () => {
    const issues = validate(
      carousel(2, {
        cards: [
          { title: '', description: 'x' },
          { title: 'x', description: '', picture: { url: 'nope', alt: '' } },
        ],
      }),
    );
    assert.ok(issues.some((i) => i.rule === 'card-title-required' && i.path === 'cards[0].title'));
    assert.ok(issues.some((i) => i.rule === 'card-description-required' && i.path === 'cards[1].description'));
    assert.ok(issues.some((i) => i.rule === 'picture-url' && i.path === 'cards[1].picture.url'));
    assert.ok(issues.some((i) => i.rule === 'picture-alt' && i.path === 'cards[1].picture.alt'));
  });
});

describe('actions', () => {
  test('four chips are fine, five give the warning, ten give the warning, eleven fail', () => {
    assert.deepEqual(rulesOf(validate(card({ actions: [1, 2, 3, 4].map(reply) }), quiet)), []);
    const five = validate(card({ actions: [1, 2, 3, 4, 5].map(reply) }), quiet);
    assert.ok(has(five, 'actions-beyond-chips', 'warning'));
    assert.equal(hasErrors(five), false);
    assert.match(five.find((i) => i.rule === 'actions-beyond-chips')?.message ?? '', /action 5 appear only as text/);
    const ten = validate(card({ actions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(reply) }), quiet);
    assert.ok(has(ten, 'actions-beyond-chips', 'warning'));
    assert.match(ten.find((i) => i.rule === 'actions-beyond-chips')?.message ?? '', /action 5 to 10/);
    assert.equal(hasErrors(ten), false);
    const eleven = validate(card({ actions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(reply) }), quiet);
    assert.ok(has(eleven, 'too-many-actions'));
    assert.equal(has(eleven, 'actions-beyond-chips', 'warning'), false);
  });

  test('label-required', () => {
    assert.ok(has(validate(card({ actions: [{ type: 'reply', label: '', keyword: 'YES' }] })), 'label-required'));
  });

  test('label 25 passes and 26 fails', () => {
    assert.equal(has(validate(card({ actions: [{ type: 'reply', label: 'l'.repeat(25), keyword: 'YES' }] })), 'label-too-long'), false);
    assert.ok(has(validate(card({ actions: [{ type: 'reply', label: 'l'.repeat(26), keyword: 'YES' }] })), 'label-too-long'));
  });

  test('label newline, emoji, markup and variables', () => {
    const labelled = (label: string) => validate(card({ actions: [{ type: 'reply', label, keyword: 'YES' }], variables: { x: 'y' } }));
    assert.ok(has(labelled('a\nb'), 'label-newline'));
    assert.ok(has(labelled('Yes \u{1F44D}'), 'label-emoji'));
    assert.ok(has(labelled('Yes *'), 'label-markup'));
    assert.ok(has(labelled('Hi {{x}}'), 'label-variables'));
  });

  test('label-duplicate ignores case and names both positions', () => {
    const issues = validate(card({ actions: [{ type: 'reply', label: 'Yes', keyword: 'YES' }, { type: 'reply', label: 'YES', keyword: 'YESS' }] }));
    const found = issues.find((i) => i.rule === 'label-duplicate');
    assert.ok(found);
    assert.equal(found.path, 'actions[1].label');
    assert.match(found.message, /Actions 1 and 2/);
  });

  test('url 2000 passes and 2001 fails', () => {
    const at = (n: number): Action => ({ type: 'url', label: 'Open', url: `https://example.com/${'a'.repeat(n - 20)}` });
    assert.equal(has(validate(card({ actions: [at(2000)] }), quiet), 'url-too-long'), false);
    assert.ok(has(validate(card({ actions: [at(2001)] }), quiet), 'url-too-long'));
  });

  test('url-invalid for other schemes, no host dot and text', () => {
    for (const bad of ['ftp://example.com', 'javascript:alert(1)', 'https://localhost', 'example.com', '']) {
      assert.ok(has(validate(card({ actions: [{ type: 'url', label: 'Open', url: bad }] })), 'url-invalid'), bad);
    }
    assert.equal(has(validate(card({ actions: [{ type: 'url', label: 'Open', url: 'http://example.com/a' }] })), 'url-invalid'), false);
  });

  test('a variable in a button address is refused', () => {
    assert.ok(has(validate(card({ actions: [{ type: 'url', label: 'Open', url: 'https://example.com/{{x}}' }], variables: { x: 'y' } })), 'placeholder-not-allowed'));
  });

  test('phone-invalid without a plus, with letters and for a short number', () => {
    for (const bad of ['2125550142', 'call me', '+1', '']) {
      assert.ok(has(validate(card({ actions: [{ type: 'call', label: 'Call', phone: bad }] })), 'phone-invalid'), bad);
    }
    assert.equal(has(validate(card({ actions: [{ type: 'call', label: 'Call', phone: '+12125550142' }] })), 'phone-invalid'), false);
  });

  test('two url buttons are fine, a third among the first four fails', () => {
    assert.equal(has(validate(card({ actions: [url(1), url(2), reply(1)] })), 'too-many-url-buttons'), false);
    assert.ok(has(validate(card({ actions: [url(1), url(2), url(3)] })), 'too-many-url-buttons'));
    assert.ok(has(validate(card({ actions: [url(1), url(2), reply(1), url(3)] })), 'too-many-url-buttons'));
  });

  test('a third url as the fifth action is fine: it is text, not a button', () => {
    const issues = validate(card({ actions: [url(1), url(2), reply(1), reply(2), url(3)] }), quiet);
    assert.equal(has(issues, 'too-many-url-buttons'), false);
    assert.equal(hasErrors(issues), false);
    assert.ok(has(issues, 'actions-beyond-chips', 'warning'));
  });

  test('one phone button is fine, a second among the first four fails, a second as the fifth is fine', () => {
    assert.equal(has(validate(card({ actions: [call(1), reply(1)] })), 'too-many-phone-buttons'), false);
    const second = { ...call(2), phone: '+12125550143' };
    assert.ok(has(validate(card({ actions: [call(1), second] })), 'too-many-phone-buttons'));
    assert.equal(has(validate(card({ actions: [call(1), reply(1), reply(2), reply(3), second] })), 'too-many-phone-buttons'), false);
  });

  test('a carousel counts the actions of its cards in order', () => {
    const many = carousel(6, { cards: Array.from({ length: 6 }, (_, i) => ({ title: `C${i + 1}`, description: `About ${i + 1}`, action: reply(i + 1) })) });
    const issues = validate(many);
    assert.ok(has(issues, 'actions-beyond-chips', 'warning'));
    assert.equal(hasErrors(issues), false);
  });

  test('action issue paths point at the card of a carousel', () => {
    const c = carousel(2, { cards: [{ title: 'A', description: 'a', action: { type: 'reply', label: '', keyword: 'A' } }, { title: 'B', description: 'b' }] });
    assert.ok(validate(c).some((i) => i.rule === 'label-required' && i.path === 'cards[0].action.label'));
  });
});

describe('reply words', () => {
  test('keyword-reserved for each default keyword, in any case', () => {
    for (const word of RESERVED_KEYWORDS) {
      assert.ok(has(validate(card({ actions: [{ type: 'reply', label: 'Go', keyword: word.toLowerCase() }] })), 'keyword-reserved'), word);
    }
    assert.equal(RESERVED_KEYWORDS.length, 10);
  });

  test('a keyword derived from the label can be reserved too', () => {
    assert.ok(has(validate(card({ actions: [{ type: 'reply', label: 'Stop sending' }] })), 'keyword-reserved'));
  });

  test('keyword-duplicate for two explicit equal words', () => {
    const issues = validate(card({ actions: [{ type: 'reply', label: 'One', keyword: 'GO' }, { type: 'reply', label: 'Two', keyword: 'go' }] }));
    assert.ok(has(issues, 'keyword-duplicate'));
  });

  test('derived duplicates are numbered, so they are not a clash', () => {
    const issues = validate(card({ actions: [{ type: 'reply', label: 'Order one' }, { type: 'reply', label: 'Order two' }] }));
    assert.equal(has(issues, 'keyword-duplicate'), false);
  });

  test('keyword-invalid for spaces, punctuation and more than 20 characters', () => {
    for (const bad of ['NO WAY', 'A-B', 'X'.repeat(21)]) {
      assert.ok(has(validate(card({ actions: [{ type: 'reply', label: 'Go', keyword: bad }] })), 'keyword-invalid'), bad);
    }
    assert.equal(has(validate(card({ actions: [{ type: 'reply', label: 'Go', keyword: 'X'.repeat(20) }] })), 'keyword-invalid'), false);
  });
});

describe('variables', () => {
  test('variable-undeclared', () => {
    assert.ok(has(validate(card({ description: 'Hi {{who}} and friends here' })), 'variable-undeclared'));
  });

  test('variable-unused is a warning', () => {
    const issues = validate(card({ variables: { spare: 'x' } }));
    assert.ok(has(issues, 'variable-unused', 'warning'));
    assert.equal(hasErrors(issues), false);
  });

  test('variable-name for a used name that is not a name and for a declared one', () => {
    assert.ok(has(validate(card({ description: 'Hi {{1st}} and friends here' })), 'variable-name'));
    assert.ok(has(validate(card({ description: 'Hi {{a b}} and friends here' })), 'variable-name'));
    assert.ok(has(validate(card({ variables: { 'bad name': 'x' } })), 'variable-name'));
    assert.ok(has(validate(card({ variables: { '1bad': 'x' } })), 'variable-name'));
    assert.equal(has(validate(card({ description: 'Hi {{first_name2}} and friends here', variables: { first_name2: 'x' } })), 'variable-name'), false);
  });

  test('variable-sample for an empty or blank sample', () => {
    assert.ok(has(validate(card({ description: 'Hi {{who}} and friends here', variables: { who: '' } })), 'variable-sample'));
    assert.ok(has(validate(card({ description: 'Hi {{who}} and friends here', variables: { who: '   ' } })), 'variable-sample'));
    assert.equal(has(validate(card({ description: 'Hi {{who}} and friends here', variables: { who: 'Maya' } })), 'variable-sample'), false);
  });

  test('a variable that only the title uses counts as used', () => {
    assert.equal(has(validate(card({ title: 'Hello {{who}}', variables: { who: 'Maya' } })), 'variable-unused', 'warning'), false);
  });
});

describe('the bodies Sent stores', () => {
  // A description of exactly `stored` characters once its variable is written as {{0:variable}}.
  const prefix = 'Hi {{x}} there ';
  const storedPrefix = 'Hi {{0:variable}} there ';
  const sized = (stored: number) => `${prefix}${'a'.repeat(stored - storedPrefix.length)}`;
  const withX = (description: string) => card({ description, variables: { x: 'Maya' }, footer: '', title: 'T', actions: [] });

  test('rcs body 3072 passes and 3073 fails, counted with {{n:variable}} placeholders', () => {
    const at = sized(3072);
    assert.ok(at.length < 3072, 'the raw text is shorter than the stored text');
    assert.equal(has(validate(withX(at), quiet), 'rcs-body-too-long'), false);
    assert.ok(has(validate(withX(sized(3073)), quiet), 'rcs-body-too-long'));
  });

  test('sms body 1024 passes and 1025 fails, counted with {{n:variable}} placeholders', () => {
    // The SMS text is the title, a line break and the description, so the description may hold 1022.
    assert.equal(has(validate(withX(sized(1022)), quiet), 'sms-body-too-long'), false);
    assert.ok(has(validate(withX(sized(1023)), quiet), 'sms-body-too-long'));
    assert.equal(compose(withX(sized(1022)), quiet).smsBody.replace('{{x}}', '{{0:variable}}').length, 1024);
  });

  test('the message of a too long body names the stored length and the limit', () => {
    const issue = validate(withX(sized(3073)), quiet).find((i) => i.rule === 'rcs-body-too-long');
    assert.match(issue?.message ?? '', /3073 characters\. Sent allows 3072/);
  });

  test('without variables the plain length counts', () => {
    assert.equal(has(validate(card({ title: 'T', footer: '', actions: [], description: 'a'.repeat(1022) }), quiet), 'sms-body-too-long'), false);
    assert.ok(has(validate(card({ title: 'T', footer: '', actions: [], description: 'a'.repeat(1023) }), quiet), 'sms-body-too-long'));
  });

  test('letter before the first variable', () => {
    const issues = validate(withX('{{x}} is here for you today'), quiet);
    assert.ok(has(issues, 'rcs-letter-before'));
    assert.equal(has(issues, 'rcs-letter-after'), false);
    assert.equal(has(validate(withX('1. {{x}} is here for you today'), quiet), 'rcs-letter-before'), true);
    assert.equal(has(validate(withX('A {{x}} is here for you today'), quiet), 'rcs-letter-before'), false);
  });

  test('letter after the last variable: trailing punctuation does not count', () => {
    assert.ok(has(validate(withX('Hello there friend {{x}}.'), quiet), 'rcs-letter-after'));
    assert.ok(has(validate(withX('Hello there friend {{x}}'), quiet), 'rcs-letter-after'));
    assert.equal(has(validate(withX('Hello there friend {{x}} ok'), quiet), 'rcs-letter-after'), false);
  });

  test('words: at least 2n+1 once the placeholders are removed', () => {
    assert.ok(has(validate(withX('Hi {{x}} you'), quiet), 'rcs-words'));
    assert.equal(has(validate(withX('Hi {{x}} you all'), quiet), 'rcs-words'), false);
    const two = card({ title: 'T', footer: '', description: 'Hello {{a}} welcome to {{b}} again', variables: { a: 'x', b: 'y' } });
    assert.ok(has(validate(two, quiet), 'rcs-words'));
    const enough = card({ title: 'T', footer: '', description: 'Hello {{a}} welcome to {{b}} again friend', variables: { a: 'x', b: 'y' } });
    assert.equal(has(validate(enough, quiet), 'rcs-words'), false);
  });

  test('a symbol standing alone counts as a word', () => {
    const alone = card({ title: 'T', footer: '', description: 'Hello there {{a}} | {{b}} dear friends', variables: { a: 'x', b: 'y' } });
    assert.equal(has(validate(alone, quiet), 'rcs-words'), false);
    const missing = card({ title: 'T', footer: '', description: 'Hello {{a}} | {{b}} friends', variables: { a: 'x', b: 'y' } });
    assert.ok(has(validate(missing, quiet), 'rcs-words'));
  });

  test('adjacent variables', () => {
    const c = card({ title: 'T', footer: '', description: 'Hello there {{a}} {{b}} dear friends of ours', variables: { a: 'x', b: 'y' } });
    assert.ok(has(validate(c, quiet), 'rcs-adjacent'));
    const apart = card({ title: 'T', footer: '', description: 'Hello there {{a}} and {{b}} dear friends of ours', variables: { a: 'x', b: 'y' } });
    assert.equal(has(validate(apart, quiet), 'rcs-adjacent'), false);
    const lines = card({ title: 'T', footer: '', description: 'Hello there {{a}}\n{{b}} dear friends of ours', variables: { a: 'x', b: 'y' } });
    assert.ok(has(validate(lines, quiet), 'rcs-adjacent'));
  });

  test('a line break at the edge of the SMS text, through the opt out line', () => {
    const issues = validate(card({ footer: '' }), { optOutLine: 'Reply STOP\n' });
    assert.ok(has(issues, 'sms-edge-newline'));
    assert.equal(has(issues, 'rcs-edge-newline'), false);
  });

  test('three line breaks together, in both texts', () => {
    const issues = validate(card({ description: 'Line one\n\n\nLine two here' }), quiet);
    assert.ok(has(issues, 'rcs-blank-lines'));
    assert.ok(has(issues, 'sms-blank-lines'));
    assert.equal(has(validate(card({ description: 'Line one\n\nLine two here' }), quiet), 'rcs-blank-lines'), false);
  });

  test('five spaces together fail and four pass', () => {
    assert.ok(has(validate(card({ description: `Hello${' '.repeat(5)}there friends` }), quiet), 'rcs-spaces'));
    assert.equal(has(validate(card({ description: `Hello${' '.repeat(4)}there friends` }), quiet), 'rcs-spaces'), false);
  });

  test('the rules run on the SMS text with its own code', () => {
    const issues = validate(card({ description: `Hello${' '.repeat(5)}there friends` }), quiet);
    assert.ok(has(issues, 'sms-spaces'));
  });
});

describe('the SMS fallback cost', () => {
  test('a character outside GSM-7 warns that the text is Unicode', () => {
    const issues = validate(card({ description: 'Hi there \u{1F600} friends of the roastery' }));
    assert.ok(has(issues, 'sms-unicode', 'warning'));
    assert.equal(hasErrors(issues), false);
  });

  test('a text of more than one segment warns about the segments, counted with the sample values', () => {
    const issues = validate(card({ description: `Hi {{x}} ${'word '.repeat(60)}end`, variables: { x: 'Maya' } }));
    assert.ok(has(issues, 'sms-segments', 'warning'));
    assert.equal(has(validate(card()), 'sms-segments', 'warning'), false);
  });

  test('the samples decide: a long sample can tip the text into a second segment', () => {
    const base = card({ title: 'T', footer: '', description: `Hi {{x}} ${'a'.repeat(100)} end`, variables: { x: 'Maya' } });
    assert.equal(has(validate(base, quiet), 'sms-segments', 'warning'), false);
    assert.ok(has(validate({ ...base, variables: { x: 'M'.repeat(100) } }, quiet), 'sms-segments', 'warning'));
  });
});

describe('what the validator counts and refuses matches what is posted', () => {
  test('a variable counts 14 characters in the header, as Sent stores it, and a variable named with an underscore is not markup', () => {
    const at = (written: number) => validate(card({ title: `${'a'.repeat(written)} {{order_id}}`, variables: { order_id: '1' }, description: 'Hi {{order_id}}, please confirm your tasting tomorrow' }));
    assert.equal(has(at(60 - 15), 'header-too-long'), false);
    assert.ok(has(at(60 - 14), 'header-too-long'));
    assert.equal(has(at(10), 'header-markup'), false);
    assert.ok(has(validate(card({ title: 'Order *now*' })), 'header-markup'));
  });

  test('spaces inside the braces of a variable do not hide its length in the body', () => {
    const body = (inner: string) => validate(card({ description: `Hi ${inner}, ${'word '.repeat(190)}ok`, variables: { x: 'Maya' } }), quiet);
    assert.equal(rulesOf(body('{{x}}')).includes('rcs-body-too-long'), rulesOf(body('{{  x  }}')).includes('rcs-body-too-long'));
    assert.equal(rulesOf(body('{{x}}')).includes('sms-body-too-long'), rulesOf(body('{{  x  }}')).includes('sms-body-too-long'));
  });

  test('a label that is a keyword Sent answers itself is refused, whatever its reply word', () => {
    for (const label of ['Stop', 'HELP', ' start ', 'Cancel', 'Info']) assert.ok(has(validate(card({ actions: [{ type: 'reply', label, keyword: 'OTHER' }] })), 'label-reserved'), label);
    assert.equal(has(validate(card({ actions: [{ type: 'reply', label: 'Stop by', keyword: 'OTHER' }] })), 'label-reserved'), false);
  });

  test('two labels that differ only in Unicode normalization are one label', () => {
    const actions: Action[] = [
      { type: 'reply', label: 'Caf\u00e9', keyword: 'ONE' },
      { type: 'reply', label: 'Cafe\u0301', keyword: 'TWO' },
    ];
    assert.ok(has(validate(card({ actions })), 'label-duplicate'));
  });

  test('a call number must be a plus and digits, and the button and the SMS carry the E.164 form', () => {
    const call = (phone: string) => validate(card({ actions: [{ type: 'call', label: 'Call us', phone }] }));
    for (const phone of ['+1 212 555 0142; DROP', '+12125550142\u0000', '+1 212 555 0142 ext. 55', '+\uff11\uff12\uff11\uff12\uff15\uff15\uff15\uff10\uff11\uff14\uff12', '+1\u200b2125550142', '+12125550142\u202e']) assert.ok(has(call(phone), 'phone-invalid'), JSON.stringify(phone));
    assert.equal(has(call('+1 (212) 555-0142'), 'phone-invalid'), false);
    const composed = compose(card({ actions: [{ type: 'call', label: 'Call us', phone: '+1 (212) 555-0142' }] }));
    assert.match(composed.smsBody, /Call us: \+12125550142/);
  });

  test('an address with a missing slash, an empty host part, a space or a hidden character is refused', () => {
    const link = (url: string) => validate(card({ actions: [{ type: 'url', label: 'Open', url }] }));
    for (const url of ['https:a.co', 'https:///a.co', 'https://a..co', 'https://.co', 'https://a.co/a b', 'https://a.co/\nx', 'https://a.co/\u0000', 'https://a.co/\u202ex']) assert.ok(has(link(url), 'url-invalid'), JSON.stringify(url));
    for (const url of ['https://example.com/x', 'HTTP://EXAMPLE.COM/x', ' https://example.com/a?b=c#d ']) assert.equal(has(link(url), 'url-invalid'), false, url);
  });

  test('a control, zero width or direction override character is refused in a title, a label and the text, and the joiners of emoji and Persian are not', () => {
    assert.ok(has(validate(card({ title: '\u200b' })), 'header-hidden'));
    assert.ok(has(validate(card({ actions: [{ type: 'reply', label: 'Yes\u0000', keyword: 'YES' }] })), 'label-hidden'));
    assert.ok(has(validate(card({ description: 'Hello\u202eworld friends of the roastery' }), quiet), 'rcs-hidden'));
    assert.ok(has(validate(card({ description: 'Hello \ud800 friends of the roastery' }), quiet), 'sms-hidden'));
    assert.equal(rulesOf(validate(card({ description: 'Hi \ud83d\udc68\u200d\ud83d\udc69 \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 friends of the roastery' }), quiet)).some((rule) => rule.endsWith('-hidden')), false);
  });
});
