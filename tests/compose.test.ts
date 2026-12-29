import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildSendRequest, compose, deriveKeyword, resolveActions, toTemplatePayload, valuesFor } from '../src/compose.ts';
import { EXAMPLES, reminderCard, roastsCarousel, shippedCard } from '../src/examples.ts';
import { defineCard, defineCarousel } from '../src/model.ts';
import type { Action } from '../src/model.ts';

const replies = (count: number): Action[] => Array.from({ length: count }, (_, i) => ({ type: 'reply', label: `Option ${String.fromCharCode(65 + i)}`, keyword: `OPT${String.fromCharCode(65 + i)}` }));

describe('toTemplatePayload: the three examples', () => {
  test('the shipped card', () => {
    const payload = toTemplatePayload(shippedCard);
    assert.equal(payload.name, 'Harbor Coffee order shipped');
    assert.equal(payload.category, 'UTILITY');
    assert.equal(payload.language, 'en_US');
    assert.equal(payload.submit_for_review, true);
    const { definition } = payload;
    assert.equal(definition.definitionVersion, '1.0');
    assert.equal(definition.header?.type, 'text');
    assert.equal(definition.header?.template, 'Your order has shipped');
    assert.equal(definition.header?.variables, undefined);
    assert.deepEqual(definition.footer, { type: 'text', template: 'Harbor Coffee Roasters' });
    assert.equal(definition.body.rcs.template, 'Hi {{0:variable}}, your Harbor Coffee order {{1:variable}} is on its way and should arrive by {{2:variable}} at your door.');
    assert.deepEqual(definition.body.rcs.variables, [
      { id: 0, name: 'firstName', type: 'variable', props: { variableType: 'text', sample: 'Maya' } },
      { id: 1, name: 'orderNumber', type: 'variable', props: { variableType: 'text', sample: '#4821' } },
      { id: 2, name: 'arrivalDate', type: 'variable', props: { variableType: 'text', sample: 'Thursday' } },
    ]);
    assert.equal(
      definition.body.multiChannel.template,
      [
        'Your order has shipped',
        'Hi {{0:variable}}, your Harbor Coffee order {{1:variable}} is on its way and should arrive by {{2:variable}} at your door.',
        '',
        'Track order: https://example.com/track',
        'Reschedule: reply RESCHEDULE',
        'Call support: +12125550142',
        '',
        'Harbor Coffee Roasters',
        'Reply STOP to opt out.',
      ].join('\n'),
    );
    assert.deepEqual(definition.body.multiChannel.variables?.map((v) => v.name), ['firstName', 'orderNumber', 'arrivalDate']);
    assert.deepEqual(definition.buttons, [
      { id: 1, type: 'URL', props: { text: 'Track order', urlType: 'static', url: 'https://example.com/track' } },
      { id: 2, type: 'QUICK_REPLY', props: { text: 'Reschedule', quickReplyType: 'custom' } },
      { id: 3, type: 'PHONE_NUMBER', props: { text: 'Call support', countryCode: 'US', phoneNumber: '+12125550142' } },
    ]);
  });

  test('the reminder card has a header variable free title, a picture line in both texts and two reply buttons', () => {
    const { definition } = toTemplatePayload(reminderCard);
    assert.equal(definition.header?.template, 'Tasting tomorrow at 10:00');
    assert.match(definition.body.rcs.template, /Please confirm that you can come\.\nPhoto \(The roastery tasting room\): https:\/\/example\.com\/images\/roastery\.jpg$/);
    assert.match(definition.body.multiChannel.template, /^Tasting tomorrow at 10:00\nHi \{\{0:variable\}\}/);
    assert.deepEqual(definition.buttons?.map((b) => [b.id, b.type, b.props.text]), [
      [1, 'QUICK_REPLY', 'Confirm'],
      [2, 'QUICK_REPLY', 'Reschedule'],
      [3, 'URL', 'Get directions'],
    ]);
    assert.deepEqual(definition.body.rcs.variables, [{ id: 0, name: 'firstName', type: 'variable', props: { variableType: 'text', sample: 'Maya' } }]);
  });

  test('the carousel: one text with numbered cards, the intro first, one chip per card action', () => {
    const payload = toTemplatePayload(roastsCarousel);
    assert.equal(payload.category, 'MARKETING');
    const { definition } = payload;
    assert.equal(definition.header?.template, 'This week at Harbor Coffee');
    assert.equal(definition.footer?.template, 'Harbor Coffee Roasters');
    assert.match(definition.body.rcs.template, /^Hi \{\{0:variable\}\}, three beans are fresh this week\./);
    assert.match(definition.body.rcs.template, /\n\n1\. Ethiopia Yirgacheffe\nFloral and bright/);
    assert.match(definition.body.rcs.template, /\n\n2\. Colombia Huila\n/);
    assert.match(definition.body.rcs.template, /\n\n3\. Sumatra Mandheling\n/);
    assert.equal(definition.buttons?.length, 3);
    assert.deepEqual(definition.buttons?.map((b) => b.id), [1, 2, 3]);
    assert.ok(definition.buttons?.every((b) => b.type === 'QUICK_REPLY'));
  });

  test('submitForReview false, a missing category and a missing language use the defaults', () => {
    const payload = toTemplatePayload(defineCard({ name: 'Plain', title: 'T', description: 'D', actions: [] }), { submitForReview: false });
    assert.equal(payload.submit_for_review, false);
    assert.equal(payload.category, 'UTILITY');
    assert.equal(payload.language, 'en_US');
    assert.equal(payload.definition.buttons, undefined);
    assert.equal(payload.definition.footer, undefined);
  });

  test('the name is cut at 255 characters', () => {
    assert.equal(toTemplatePayload(defineCard({ name: 'n'.repeat(300), title: 'T', description: 'D', actions: [] })).name.length, 255);
  });

  test('a card without a title has no header', () => {
    assert.equal(toTemplatePayload(defineCard({ name: 'x', title: '', description: 'D', actions: [] })).definition.header, undefined);
  });

  test('the payload is plain JSON and each example round trips', () => {
    for (const example of Object.values(EXAMPLES)) {
      const payload = toTemplatePayload(example);
      assert.deepEqual(JSON.parse(JSON.stringify(payload)), payload);
    }
  });
});

describe('buttons and the four chip limit', () => {
  test('only the first four actions become buttons, numbered from 1 in order', () => {
    const card = defineCard({ name: 'many', title: 'T', description: 'Pick an option', actions: replies(6) });
    const { definition } = toTemplatePayload(card);
    assert.deepEqual(definition.buttons?.map((b) => [b.id, b.props.text]), [
      [1, 'Option A'],
      [2, 'Option B'],
      [3, 'Option C'],
      [4, 'Option D'],
    ]);
  });

  test('actions beyond four are listed in the RCS text and in the SMS text', () => {
    const card = defineCard({
      name: 'many',
      title: 'T',
      description: 'Pick an option',
      actions: [...replies(4), { type: 'url', label: 'More', url: 'https://example.com/more' }, { type: 'call', label: 'Ring us', phone: '+12125550142' }],
    });
    const composed = compose(card);
    assert.equal(composed.chips.length, 4);
    assert.equal(composed.rcsBody, 'Pick an option\n\nMore: https://example.com/more\nRing us: +12125550142');
    assert.match(composed.smsBody, /Option A: reply OPTA\nOption B: reply OPTB\nOption C: reply OPTC\nOption D: reply OPTD\nMore: https:\/\/example\.com\/more\nRing us: \+12125550142/);
    assert.deepEqual(composed.actions.map((a) => a.chip), [true, true, true, true, false, false]);
  });

  test('four actions leave the RCS text as the description alone', () => {
    const composed = compose(defineCard({ name: 'four', title: 'T', description: 'Pick one', actions: replies(4) }));
    assert.equal(composed.rcsBody, 'Pick one');
  });
});

describe('variables', () => {
  test('a name becomes its position, per text, and a repeated name keeps one id', () => {
    const card = defineCard({ name: 'v', title: 'Hello {{a}}', description: 'Hi {{b}} and {{a}} and {{b}} again', actions: [], variables: { a: 'A1', b: 'B1' } });
    const { definition } = toTemplatePayload(card);
    assert.equal(definition.header?.template, 'Hello {{0:variable}}');
    assert.deepEqual(definition.header?.variables?.map((v) => v.name), ['a']);
    assert.equal(definition.body.rcs.template, 'Hi {{0:variable}} and {{1:variable}} and {{0:variable}} again');
  });

  test('ids follow the order of first use in each text', () => {
    const card = defineCard({ name: 'v', title: 'T', description: 'Hi {{b}} then {{a}} then {{b}}', actions: [], variables: { a: 'A1', b: 'B1' } });
    const body = toTemplatePayload(card).definition.body.rcs;
    assert.equal(body.template, 'Hi {{0:variable}} then {{1:variable}} then {{0:variable}}');
    assert.deepEqual(body.variables, [
      { id: 0, name: 'b', type: 'variable', props: { variableType: 'text', sample: 'B1' } },
      { id: 1, name: 'a', type: 'variable', props: { variableType: 'text', sample: 'A1' } },
    ]);
  });

  test('a variable without a declared sample gets an empty sample', () => {
    const card = defineCard({ name: 'v', title: 'T', description: 'Hi {{who}} there', actions: [] });
    assert.equal(toTemplatePayload(card).definition.body.rcs.variables?.[0]?.props.sample, '');
  });

  test('compose lists every variable of the four texts in order of first use', () => {
    const card = defineCard({ name: 'v', title: 'T {{t}}', description: 'D {{d}}', footer: 'F', actions: [], variables: { t: 'x', d: 'y' } });
    assert.deepEqual(compose(card).variables, ['t', 'd']);
  });

  test('valuesFor takes the sample unless a value is given, and ignores names the card does not declare', () => {
    assert.deepEqual(valuesFor(shippedCard), { firstName: 'Maya', orderNumber: '#4821', arrivalDate: 'Thursday' });
    assert.deepEqual(valuesFor(shippedCard, { firstName: 'Sam', other: 'x' }), { firstName: 'Sam', orderNumber: '#4821', arrivalDate: 'Thursday' });
    assert.deepEqual(valuesFor(defineCard({ name: 'n', title: 't', description: 'd', actions: [] })), {});
  });
});

describe('keywords', () => {
  test('deriveKeyword takes the first word, upper case, letters and digits only, at most 20', () => {
    assert.equal(deriveKeyword('Order Ethiopia'), 'ORDER');
    assert.equal(deriveKeyword("  it's me "), 'ITS');
    assert.equal(deriveKeyword('Confirm!'), 'CONFIRM');
    assert.equal(deriveKeyword('abcdefghijklmnopqrstuvwxyz'), 'ABCDEFGHIJKLMNOPQRST');
    assert.equal(deriveKeyword('!!!'), '');
    assert.equal(deriveKeyword(''), '');
  });

  test('an explicit keyword is used in upper case', () => {
    const [first] = resolveActions(defineCard({ name: 'k', title: 't', description: 'd', actions: [{ type: 'reply', label: 'Yes please', keyword: ' yes ' }] }));
    assert.equal(first?.keyword, 'YES');
  });

  test('a missing keyword is derived from the label', () => {
    const [first] = resolveActions(defineCard({ name: 'k', title: 't', description: 'd', actions: [{ type: 'reply', label: 'Reschedule visit' }] }));
    assert.equal(first?.keyword, 'RESCHEDULE');
  });

  test('derived keywords that collide get a number', () => {
    const actions = resolveActions(
      defineCard({
        name: 'k',
        title: 't',
        description: 'd',
        actions: [
          { type: 'reply', label: 'Order Ethiopia' },
          { type: 'reply', label: 'Order Colombia' },
          { type: 'reply', label: 'Order Sumatra' },
        ],
      }),
    );
    assert.deepEqual(actions.map((a) => a.keyword), ['ORDER', 'ORDER2', 'ORDER3']);
  });

  test('an explicit keyword that collides is left alone, for the validator to report', () => {
    const actions = resolveActions(
      defineCard({
        name: 'k',
        title: 't',
        description: 'd',
        actions: [
          { type: 'reply', label: 'One', keyword: 'GO' },
          { type: 'reply', label: 'Two', keyword: 'GO' },
        ],
      }),
    );
    assert.deepEqual(actions.map((a) => a.keyword), ['GO', 'GO']);
  });

  test('a label with no letters or digits falls back to REPLY and its position', () => {
    const [first, second] = resolveActions(
      defineCard({
        name: 'k',
        title: 't',
        description: 'd',
        actions: [
          { type: 'reply', label: '?' },
          { type: 'reply', label: '!' },
        ],
      }),
    );
    assert.equal(first?.keyword, 'REPLY1');
    assert.equal(second?.keyword, 'REPLY2');
  });

  test('a url or call action has no keyword', () => {
    const actions = resolveActions(shippedCard);
    assert.deepEqual(actions.map((a) => a.keyword), [null, 'RESCHEDULE', null]);
  });
});

describe('the SMS text', () => {
  test('a card with a picture puts the picture line under the description', () => {
    const composed = compose(reminderCard);
    assert.match(composed.smsBody, /Please confirm that you can come\.\nPhoto \(The roastery tasting room\): https:\/\/example\.com\/images\/roastery\.jpg\n\nConfirm: reply CONFIRM/);
  });

  test('call, url and reply actions are written as label and what to do', () => {
    const composed = compose(shippedCard);
    assert.match(composed.smsBody, /Track order: https:\/\/example\.com\/track\nReschedule: reply RESCHEDULE\nCall support: \+12125550142/);
  });

  test('the opt out line closes the text by default, after the footer', () => {
    assert.ok(compose(shippedCard).smsBody.endsWith('Harbor Coffee Roasters\nReply STOP to opt out.'));
  });

  test('the opt out line can be changed or left out, and is never in the RCS text', () => {
    const custom = compose(shippedCard, { optOutLine: 'Text STOP to end.' });
    assert.ok(custom.smsBody.endsWith('Harbor Coffee Roasters\nText STOP to end.'));
    const off = compose(shippedCard, { optOutLine: false });
    assert.ok(off.smsBody.endsWith('Call support: +12125550142\n\nHarbor Coffee Roasters'));
    assert.doesNotMatch(off.smsBody, /STOP/);
    assert.doesNotMatch(compose(shippedCard).rcsBody, /STOP/);
    const noFooter = compose(defineCard({ name: 'n', title: 't', description: 'd', actions: [] }), { optOutLine: false });
    assert.equal(noFooter.smsBody, 't\nd');
  });

  test('without an opt out line and without a footer there is no trailing blank line', () => {
    const composed = compose(defineCard({ name: 'n', title: 'Title', description: 'Body', actions: [{ type: 'reply', label: 'Yes', keyword: 'YES' }] }), { optOutLine: false });
    assert.equal(composed.smsBody, 'Title\nBody\n\nYes: reply YES');
  });

  test('the opt out line reaches the stored SMS body of the template', () => {
    const payload = toTemplatePayload(shippedCard, { optOutLine: false });
    assert.doesNotMatch(payload.definition.body.multiChannel.template, /STOP/);
  });

  test('carriage returns become line breaks and edges are trimmed', () => {
    const composed = compose(defineCard({ name: 'n', title: ' T ', description: '  line one\r\nline two  ', actions: [] }), { optOutLine: false });
    assert.equal(composed.header, 'T');
    assert.equal(composed.rcsBody, 'line one\nline two');
  });
});

describe('carousel text', () => {
  test('RCS: the intro, then the cards numbered from 1, a card with a chip carries no action line', () => {
    const composed = compose(roastsCarousel);
    assert.equal(composed.header, 'This week at Harbor Coffee');
    assert.equal(composed.footer, 'Harbor Coffee Roasters');
    const blocks = composed.rcsBody.split('\n\n');
    assert.equal(blocks.length, 4);
    assert.ok(blocks[0]?.startsWith('Hi {{firstName}}'));
    assert.equal(blocks[1], '1. Ethiopia Yirgacheffe\nFloral and bright, with notes of jasmine and lemon. 250 g, $14.\nPhoto (A bag of Ethiopia Yirgacheffe): https://example.com/images/ethiopia.jpg');
    assert.equal(blocks[2], '2. Colombia Huila\nSweet and round, with notes of caramel and red apple. 250 g, $13.');
    assert.equal(blocks[3], '3. Sumatra Mandheling\nDeep and earthy, with notes of cocoa and cedar. 250 g, $13.');
  });

  test('SMS: title, intro, the cards with their action line, the footer and the opt out line', () => {
    const blocks = compose(roastsCarousel).smsBody.split('\n\n');
    assert.equal(blocks[0], 'This week at Harbor Coffee');
    assert.ok(blocks[1]?.startsWith('Hi {{firstName}}'));
    assert.ok(blocks[2]?.endsWith('Order Ethiopia: reply ETHIOPIA'));
    assert.ok(blocks[3]?.endsWith('Order Colombia: reply COLOMBIA'));
    assert.ok(blocks[4]?.endsWith('Order Sumatra: reply SUMATRA'));
    assert.equal(blocks[5], 'Harbor Coffee Roasters\nReply STOP to opt out.');
  });

  test('a card of a carousel without an action has no chip and no action line', () => {
    const carousel = defineCarousel({
      name: 'c',
      title: 'T',
      cards: [
        { title: 'One', description: 'First' },
        { title: 'Two', description: 'Second', action: { type: 'reply', label: 'Pick two', keyword: 'TWO' } },
      ],
    });
    const composed = compose(carousel, { optOutLine: false });
    assert.equal(composed.chips.length, 1);
    assert.equal(composed.actions[0]?.cardIndex, 1);
    assert.equal(composed.smsBody, 'T\n\n1. One\nFirst\n\n2. Two\nSecond\nPick two: reply TWO');
  });

  test('a carousel action beyond the fifth card is text on RCS', () => {
    const carousel = defineCarousel({
      name: 'c',
      title: 'T',
      cards: Array.from({ length: 6 }, (_, i) => ({ title: `Card ${i + 1}`, description: `About ${i + 1}`, action: { type: 'reply' as const, label: `Pick ${i + 1}`, keyword: `PICK${i + 1}` } })),
    });
    const composed = compose(carousel);
    assert.equal(composed.chips.length, 4);
    assert.doesNotMatch(composed.rcsBody, /Pick 4: reply/);
    assert.match(composed.rcsBody, /5\. Card 5\nAbout 5\nPick 5: reply PICK5/);
    assert.match(composed.rcsBody, /6\. Card 6\nAbout 6\nPick 6: reply PICK6/);
    assert.match(composed.smsBody, /Pick 4: reply PICK4/);
    assert.equal(toTemplatePayload(carousel).definition.buttons?.length, 4);
  });
});

describe('buildSendRequest', () => {
  const input = { to: '+12125550142', templateId: 'tpl-1', parameters: { firstName: 'Maya' } };

  test('auto leaves the channel out, so Sent falls back to SMS by itself', () => {
    const request = buildSendRequest({ ...input, mode: 'auto' });
    assert.deepEqual(request, { to: ['+12125550142'], template: { id: 'tpl-1', parameters: { firstName: 'Maya' } } });
    assert.equal('channel' in request, false);
    assert.equal('sandbox' in request, false);
  });

  test('rcs and sms pin exactly one channel', () => {
    assert.deepEqual(buildSendRequest({ ...input, mode: 'rcs' }).channel, ['rcs']);
    assert.deepEqual(buildSendRequest({ ...input, mode: 'sms' }).channel, ['sms']);
  });

  test('the sandbox flag is set only when asked for', () => {
    assert.equal(buildSendRequest({ ...input, mode: 'auto', sandbox: true }).sandbox, true);
    assert.equal(buildSendRequest({ ...input, mode: 'auto', sandbox: false }).sandbox, undefined);
  });

  test('a request never holds two channels, in any mode', () => {
    for (const mode of ['auto', 'rcs', 'sms'] as const) {
      const request = buildSendRequest({ ...input, mode });
      assert.ok((request.channel?.length ?? 0) <= 1, mode);
      assert.doesNotMatch(JSON.stringify(request), /"rcs","sms"|"sms","rcs"/);
    }
  });

  test('one recipient per request', () => {
    assert.equal(buildSendRequest({ ...input, mode: 'auto' }).to.length, 1);
  });
});

describe('a variable named like a property of every object', () => {
  const named = (name: string) => defineCard({ name: 'Names', title: 'Hello there', description: `Hi {{${name}}}, please confirm your tasting tomorrow at ten.`, actions: [] });

  test('an undeclared one gets an empty sample in the template request, and a declared one its own', () => {
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      const [variable] = toTemplatePayload(named(name)).definition.body.rcs.variables ?? [];
      assert.deepEqual(variable?.props, { variableType: 'text', sample: '' }, name);
      const declared = toTemplatePayload({ ...named(name), variables: { [name]: 'Maya' } }).definition.body.rcs.variables ?? [];
      assert.equal(declared[0]?.props.sample, 'Maya', name);
    }
  });
});
