import type { Page } from '@playwright/test';
import { expect, test } from '../support/test';
import { loadExample, openConsole } from '../support/ui';

// Every limit and rule of the validator, reached through the composer: the rule code shows in the list of checks, the summary counts it, and an error holds
// back the template while a warning does not.
const long = (n: number, c = 'a') => c.repeat(n);
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const rules = async (page: Page) => (await page.getByTestId('issue').evaluateAll((items) => items.map((item) => item.getAttribute('data-rule')))) as string[];

type Case = { name: string; start: 'Order shipped card' | 'Tasting reminder card'; act: (page: Page) => Promise<void>; rule: string; severity: 'error' | 'warning' };
const withoutPicture = async (page: Page) => {
  await field(page, 'Card picture address').fill('');
  await field(page, 'Card picture description').fill('');
};
const R = 'Tasting reminder card';
const cases: Case[] = [
  { name: 'an empty template name', start: R, act: (p) => field(p, 'Template name').fill(''), rule: 'name-required', severity: 'error' },
  { name: 'a name that starts with sent_', start: R, act: (p) => field(p, 'Template name').fill('Sent_hello'), rule: 'name-reserved', severity: 'error' },
  { name: 'a name of 256 characters', start: R, act: (p) => field(p, 'Template name').fill(long(256)), rule: 'name-too-long', severity: 'error' },
  { name: 'an empty title', start: R, act: (p) => field(p, 'Title').fill(''), rule: 'title-required', severity: 'error' },
  { name: 'a title of 61 characters', start: R, act: (p) => field(p, 'Title').fill(long(61)), rule: 'header-too-long', severity: 'error' },
  { name: 'an emoji in the title', start: R, act: (p) => field(p, 'Title').fill('Hello \u{1F600} there'), rule: 'header-emoji', severity: 'error' },
  { name: 'markup characters in the title', start: R, act: (p) => field(p, 'Title').fill('Hello *there*'), rule: 'header-markup', severity: 'error' },
  { name: 'two variables in the title', start: R, act: (p) => field(p, 'Title').fill('Hi {{a}} and {{b}}'), rule: 'header-variables', severity: 'error' },
  { name: 'an empty description', start: R, act: (p) => field(p, 'Description').fill(''), rule: 'description-required', severity: 'error' },
  { name: 'an SMS text over 1024 characters', start: R, act: (p) => field(p, 'Description').fill('word '.repeat(220).trim()), rule: 'sms-body-too-long', severity: 'error' },
  { name: 'five spaces in a row', start: R, act: (p) => field(p, 'Description').fill('Hello    there   here    and      more words please confirm now'), rule: 'rcs-spaces', severity: 'error' },
  { name: 'a footer of 61 characters', start: R, act: (p) => field(p, 'Footer').fill(long(61)), rule: 'footer-too-long', severity: 'error' },
  { name: 'a variable in the footer', start: R, act: (p) => field(p, 'Footer').fill('Hi {{x}} bye'), rule: 'footer-variables', severity: 'error' },
  { name: 'an empty action label', start: R, act: (p) => field(p, 'Action 1 label').fill(''), rule: 'label-required', severity: 'error' },
  { name: 'an action label of 26 characters', start: R, act: (p) => field(p, 'Action 1 label').fill(long(26)), rule: 'label-too-long', severity: 'error' },
  { name: 'an emoji in an action label', start: R, act: (p) => field(p, 'Action 1 label').fill('Yes \u{1F44D}'), rule: 'label-emoji', severity: 'error' },
  { name: 'a variable in an action label', start: R, act: (p) => field(p, 'Action 1 label').fill('Hi {{who}}'), rule: 'label-variables', severity: 'error' },
  { name: 'two actions with one label', start: R, act: (p) => field(p, 'Action 2 label').fill('confirm'), rule: 'label-duplicate', severity: 'error' },
  { name: 'a reply word that Sent answers itself', start: R, act: (p) => field(p, 'Action 1 reply word for SMS').fill('help'), rule: 'keyword-reserved', severity: 'error' },
  { name: 'two actions with one reply word', start: R, act: (p) => field(p, 'Action 2 reply word for SMS').fill('confirm'), rule: 'keyword-duplicate', severity: 'error' },
  { name: 'punctuation in a reply word', start: R, act: (p) => field(p, 'Action 1 reply word for SMS').fill('yes!'), rule: 'keyword-invalid', severity: 'error' },
  { name: 'a link without a scheme', start: R, act: (p) => field(p, 'Action 3 link').fill('example.com/directions'), rule: 'url-invalid', severity: 'error' },
  { name: 'a javascript: link', start: R, act: (p) => field(p, 'Action 3 link').fill('javascript:alert(1)'), rule: 'url-invalid', severity: 'error' },
  { name: 'an ftp link', start: R, act: (p) => field(p, 'Action 3 link').fill('ftp://example.com/x'), rule: 'url-invalid', severity: 'error' },
  { name: 'a link whose host has no dot', start: R, act: (p) => field(p, 'Action 3 link').fill('https://localhost/x'), rule: 'url-invalid', severity: 'error' },
  { name: 'a link of 2001 characters', start: R, act: (p) => field(p, 'Action 3 link').fill(`https://example.com/${long(1981)}`), rule: 'url-too-long', severity: 'error' },
  { name: 'a variable in a link', start: R, act: (p) => field(p, 'Action 3 link').fill('https://example.com/{{id}}'), rule: 'placeholder-not-allowed', severity: 'error' },
  { name: 'a picture address that is not an address', start: R, act: (p) => field(p, 'Card picture address').fill('not a url'), rule: 'picture-url', severity: 'error' },
  { name: 'a picture without a description', start: R, act: (p) => field(p, 'Card picture description').fill(''), rule: 'picture-alt', severity: 'error' },
  { name: 'an empty sample value', start: R, act: (p) => field(p, 'Sample for firstName').fill(''), rule: 'variable-sample', severity: 'error' },
  { name: 'a variable named like a property of every object', start: R, act: (p) => field(p, 'Description').fill('Hi {{constructor}} please confirm your tasting tomorrow morning at ten'), rule: 'variable-sample', severity: 'error' },
  { name: 'a variable name that starts with a digit', start: R, act: (p) => field(p, 'Description').fill('Hi {{1abc}} please confirm your tasting tomorrow morning at ten'), rule: 'variable-name', severity: 'error' },
  { name: 'two variables next to each other', start: R, act: (p) => field(p, 'Description').fill('Hi {{a}}{{b}} please confirm your tasting tomorrow morning at ten'), rule: 'rcs-adjacent', severity: 'error' },
  { name: 'a variable with no letter before it', start: R, act: (p) => field(p, 'Description').fill('{{a}} please confirm your tasting tomorrow at ten'), rule: 'rcs-letter-before', severity: 'error' },
  {
    name: 'a variable with no letter after it',
    start: R,
    act: async (p) => {
      await withoutPicture(p);
      await field(p, 'Description').fill('Please confirm your tasting tomorrow at ten {{a}}');
    },
    rule: 'rcs-letter-after',
    severity: 'error',
  },
  { name: 'a character outside GSM-7', start: R, act: (p) => field(p, 'Description').fill('Hi {{firstName}}, this is a reminder of your tasting \u{1F600} tomorrow. Please confirm that you can come.'), rule: 'sms-unicode', severity: 'warning' },
  { name: 'an SMS text of several segments', start: 'Order shipped card', act: (p) => field(p, 'Description').fill('Your order is on its way and will arrive soon. '.repeat(4).trim()), rule: 'sms-segments', severity: 'warning' },
];

test.describe('the composer shows the rule that a limit breaks, and holds the template back for an error only', () => {
  for (const entry of cases) {
    test(entry.name, async ({ page }) => {
      await openConsole(page);
      await loadExample(page, entry.start);
      await expect(page.getByTestId('issues-summary')).toHaveText(/^0 errors/);
      await entry.act(page);
      await expect.poll(() => rules(page)).toContain(entry.rule);
      if (entry.severity === 'error') {
        await expect(page.getByTestId('create-template')).toBeDisabled();
        await expect(page.getByTestId('issues-summary')).toHaveText(/^[1-9]\d* errors?/);
      } else {
        await expect(page.getByTestId('create-template')).toBeEnabled();
        await expect(page.getByTestId('issues-summary')).toHaveText(/^0 errors/);
      }
    });
  }
});

test('actions past the fourth are text only with a warning, and the eleventh is an error', async ({ page }) => {
  await openConsole(page);
  await loadExample(page, 'Tasting reminder card');
  for (let i = 4; i <= 11; i += 1) {
    await page.getByRole('button', { name: 'Add an action' }).click();
    await field(page, `Action ${i} label`).fill(`Option ${i}`);
    await field(page, `Action ${i} reply word for SMS`).fill(`OPT${i}`);
    if (i === 4) {
      await expect(page.getByTestId('chip')).toHaveCount(4);
      expect(await rules(page)).not.toContain('actions-beyond-chips');
    }
    if (i === 5) {
      await expect(page.getByTestId('chip')).toHaveCount(4);
      expect(await rules(page)).toContain('actions-beyond-chips');
      await expect(page.getByTestId('rcs-text')).toContainText('Option 5: reply OPT5');
      await expect(page.getByTestId('rcs-text')).not.toContainText('Option 4: reply');
    }
  }
  expect(await rules(page)).toContain('too-many-actions');
  await expect(page.getByText('Text only')).toHaveCount(7);
});

test('only the first four actions count for the limits of two links and one call', async ({ page }) => {
  await openConsole(page);
  await loadExample(page, 'Tasting reminder card');
  for (const i of [4, 5]) {
    await page.getByRole('button', { name: 'Add an action' }).click();
    await page.getByLabel(`Action ${i} type`).selectOption('url');
    await field(page, `Action ${i} label`).fill(`Link ${i}`);
    await field(page, `Action ${i} link`).fill(`https://example.com/${i}`);
  }
  expect(await rules(page)).not.toContain('too-many-url-buttons');
  await page.getByLabel('Action 2 type').selectOption('url');
  await field(page, 'Action 2 link').fill('https://example.com/two');
  await expect.poll(() => rules(page)).toContain('too-many-url-buttons');
  await page.getByLabel('Action 2 type').selectOption('call');
  await field(page, 'Action 2 number').fill('+12125550142');
  await page.getByLabel('Action 1 type').selectOption('call');
  await field(page, 'Action 1 number').fill('+12125550143');
  await expect.poll(() => rules(page)).toContain('too-many-phone-buttons');
  await field(page, 'Action 1 number').fill('12125550143');
  await expect.poll(() => rules(page)).toContain('phone-invalid');
});

test('a carousel holds 2 to 10 cards, the add button stops at ten, and only the first four actions are chips', async ({ page }) => {
  await openConsole(page);
  await loadExample(page, 'Weekly roasts carousel');
  await page.getByRole('button', { name: 'Remove card 3', exact: true }).click();
  await page.getByRole('button', { name: 'Remove card 2', exact: true }).click();
  await expect.poll(() => rules(page)).toContain('cards-count');
  await expect(page.getByTestId('create-template')).toBeDisabled();
  for (let i = 0; i < 9; i += 1) await page.getByRole('button', { name: 'Add a card' }).click();
  await expect(page.getByTestId('card-row')).toHaveCount(10);
  await expect(page.getByRole('button', { name: 'Add a card' })).toBeDisabled();
  const found = await rules(page);
  expect(found).toContain('card-title-required');
  expect(found).toContain('card-description-required');
  expect(found).not.toContain('cards-count');
  for (let i = 2; i <= 10; i += 1) {
    await field(page, `Card ${i} title`).fill(`Roast ${i}`);
    await field(page, `Card ${i} description`).fill(`Description of roast number ${i}`);
  }
  await expect(page.getByTestId('issues-summary')).toHaveText(/^0 errors/);
  for (let i = 4; i <= 10; i += 1) {
    await page.getByRole('button', { name: `Add an action to card ${i}` }).click();
    await field(page, `Card ${i} action label`).fill(`Order ${i}`);
    await field(page, `Card ${i} action reply word for SMS`).fill(`ORDER${i}`);
  }
  // Card 1 and cards 4 to 6 hold the first four actions. Card 7 on is text only.
  await expect(page.getByTestId('chip')).toHaveText(['Order Ethiopia', 'Order 4', 'Order 5', 'Order 6']);
  await expect(page.getByTestId('rcs-text')).toContainText('Order 7: reply ORDER7');
  await expect(page.getByTestId('rcs-text')).not.toContainText('Order 6: reply ORDER6');
  expect(await rules(page)).toContain('actions-beyond-chips');
});

test('a card without an action has no chip and no reply line, and the type switch keeps what was typed', async ({ page }) => {
  await openConsole(page);
  await loadExample(page, 'Weekly roasts carousel');
  await page.getByRole('button', { name: 'Remove card 2 action' }).click();
  await expect(page.getByTestId('chip')).toHaveCount(2);
  await expect(page.getByTestId('sms-text')).toContainText('2. Colombia');
  await expect(page.getByTestId('sms-text')).not.toContainText('Order Colombia');
  await loadExample(page, 'Tasting reminder card');
  await field(page, 'Title').fill('Kept title');
  await page.getByRole('radio', { name: /^Carousel/ }).check();
  await expect(field(page, 'Title')).toHaveValue('Kept title');
  await page.getByRole('radio', { name: /^Card/ }).check();
  await expect(field(page, 'Description')).toHaveValue(/reminder of your coffee tasting/);
});
