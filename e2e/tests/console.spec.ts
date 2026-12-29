import { expect, test } from '../support/test';
import { within } from '../support/env';
import { NO_RCS_NUMBER } from '../support/env';
import { decide, reply, templateIdOf } from '../support/mock';
import { createApprovedTemplate, entryFor, fillRecipient, loadExample, openConsole, readyTemplate, renameTemplate, sendTo } from '../support/ui';

test.describe('the composer and the previews', () => {
  test.beforeEach(async ({ page }) => {
    await openConsole(page);
  });

  test('the reminder card previews as RCS with its header, text, footer and chips, and as the SMS fallback with every action written out', async ({ page }) => {
    await expect(page.getByTestId('rcs-header')).toHaveText('Tasting tomorrow at 10:00');
    await expect(page.getByTestId('rcs-text')).toContainText('Hi Maya, this is a reminder of your coffee tasting');
    await expect(page.getByTestId('rcs-footer')).toHaveText('Harbor Coffee Roasters');
    await expect(page.getByTestId('chip')).toHaveText(['Confirm', 'Reschedule', /^Get directions/]);
    await expect(page.getByTestId('stop-chip')).toHaveText('STOP');
    const sms = page.getByTestId('sms-text');
    await expect(sms).toContainText('Tasting tomorrow at 10:00');
    await expect(sms).toContainText('Confirm: reply CONFIRM');
    await expect(sms).toContainText('Get directions: https://example.com/directions');
    await expect(sms).toContainText('Reply STOP to opt out.');
    await expect(page.getByTestId('sms-counter')).toHaveText(/^GSM-7, \d+ characters, \d segments$/);
  });

  test('each preview label sits right above its screen, whatever the height of the other preview', async ({ page }) => {
    await expect(page.getByTestId('rcs-preview')).toBeVisible();
    for (const id of ['rcs-preview', 'sms-preview']) {
      const gap = await page.getByTestId(id).evaluate((section) => {
        const label = section.querySelector('h3')?.getBoundingClientRect();
        const screen = section.querySelector('.phone-screen')?.getBoundingClientRect();
        return label && screen ? screen.top - label.bottom : Number.NaN;
      });
      expect(gap, `${id}: space between the label and the screen`).toBeLessThanOrEqual(16);
    }
    const tops = await page.locator('.phone-screen').evaluateAll((screens) => screens.map((screen) => Math.round(screen.getBoundingClientRect().top)));
    // Side by side on a wide screen they start at one height. On a phone they are stacked.
    if ((page.viewportSize()?.width ?? 0) >= 800) expect(new Set(tops).size, 'both screens start at the same height').toBe(1);
  });

  test('the RCS text carries no title, no footer and no opt out line, because Sent adds them or the chip does', async ({ page }) => {
    const text = page.getByTestId('rcs-text');
    await expect(text).not.toContainText('Tasting tomorrow');
    await expect(text).not.toContainText('Reply STOP');
  });

  test('typing in a field changes both previews at once, and a value of the send changes them too', async ({ page }) => {
    await page.getByLabel('Title', { exact: true }).fill('Your tasting is booked');
    await expect(page.getByTestId('rcs-header')).toHaveText('Your tasting is booked');
    await expect(page.getByTestId('sms-text')).toContainText('Your tasting is booked');
    await page.getByLabel('Value for firstName').fill('Ana');
    await expect(page.getByTestId('rcs-text')).toContainText('Hi Ana, this is a reminder');
    await expect(page.getByTestId('sms-text')).toContainText('Hi Ana, this is a reminder');
  });

  test('a limit that Sent enforces shows as an error and holds back the template, and the fix clears it', async ({ page }) => {
    const label = page.getByLabel('Action 1 label');
    await label.fill('A label that is far too long for a chip');
    await expect(page.getByTestId('issues-summary')).toHaveText(/^1 error/);
    await expect(page.getByTestId('issue').first()).toHaveAttribute('data-rule', 'label-too-long');
    await expect(page.getByTestId('create-template')).toBeDisabled();
    await label.fill('Confirm');
    await expect(page.getByTestId('issues-summary')).toHaveText(/^0 errors/);
    await expect(page.getByTestId('create-template')).toBeEnabled();
  });

  test('a fifth action is written into the text and flagged, because Sent shows four chips', async ({ page }) => {
    await page.getByRole('button', { name: 'Add an action' }).click();
    await page.getByLabel('Action 4 label').fill('Join the list');
    await page.getByLabel('Action 4 reply word for SMS').fill('JOIN');
    await page.getByRole('button', { name: 'Add an action' }).click();
    await page.getByLabel('Action 5 label').fill('Ask a question');
    await page.getByLabel('Action 5 reply word for SMS').fill('ASK');
    await expect(page.getByTestId('chip')).toHaveCount(4);
    await expect(page.getByTestId('rcs-text')).toContainText('Ask a question: reply ASK');
    await expect(page.getByTestId('issue').filter({ hasText: 'appear only as text' })).toBeVisible();
  });

  test('a reply word that Sent answers itself is refused', async ({ page }) => {
    await page.getByLabel('Action 1 reply word for SMS').fill('STOP');
    await expect(page.getByTestId('issue').filter({ hasText: 'keyword that Sent answers itself' })).toBeVisible();
  });

  test('the carousel composes numbered cards with the action of each card as a chip', async ({ page }) => {
    await loadExample(page, 'Weekly roasts carousel');
    await expect(page.getByRole('radio', { name: /^Carousel/ })).toBeChecked();
    await expect(page.getByTestId('card-row')).toHaveCount(3);
    await expect(page.getByTestId('rcs-text')).toContainText('1. Ethiopia Yirgacheffe');
    await expect(page.getByTestId('rcs-text')).toContainText('3. Sumatra Mandheling');
    await expect(page.getByTestId('chip')).toHaveText(['Order Ethiopia', 'Order Colombia', 'Order Sumatra']);
    await expect(page.getByTestId('sms-text')).toContainText('Order Sumatra: reply SUMATRA');
  });

  test('a carousel needs at least two cards, and cards can be added and removed', async ({ page }) => {
    await loadExample(page, 'Weekly roasts carousel');
    await page.getByRole('button', { name: 'Remove card 3', exact: true }).click();
    await page.getByRole('button', { name: 'Remove card 2', exact: true }).click();
    await expect(page.getByTestId('issue').filter({ hasText: 'A carousel holds 2 to 10 cards' })).toBeVisible();
    await page.getByRole('button', { name: 'Add a card' }).click();
    await expect(page.getByTestId('card-row')).toHaveCount(2);
    await expect(page.getByTestId('issue').filter({ hasText: 'A carousel holds 2 to 10 cards' })).toHaveCount(0);
  });

  test('the request body opens inside the preview panel and scrolls on its own, at desktop and phone width', async ({ page }) => {
    await page.getByText('Template request body').click();
    const body = page.getByTestId('payload');
    await expect(body).toBeVisible();
    for (const [width, height] of [[1280, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      const wider = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(wider, `the page is wider than the screen at ${width} pixels`).toBeLessThanOrEqual(0);
      const box = await body.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(await body.evaluate((pre) => pre.scrollWidth > pre.clientWidth), 'a long line scrolls inside the block').toBe(true);
    }
  });

  test('a variable written in the text gets a sample field, and the request body shows the numbered placeholder Sent stores', async ({ page }) => {
    await page.getByLabel('Description', { exact: true }).fill('Hi {{nickname}}, your tasting is tomorrow at ten. Please confirm that you can come.');
    await expect(page.getByLabel('Sample for nickname')).toBeVisible();
    await page.getByLabel('Sample for nickname').fill('Maya');
    await page.getByText('Template request body').click();
    const body = page.getByTestId('payload');
    await expect(body).toContainText('{{0:variable}}');
    await expect(body).toContainText('"multiChannel"');
    await expect(body).toContainText('"rcs"');
    await expect(body).toContainText('"QUICK_REPLY"');
  });
});

test.describe('sending a card', () => {
  test('automatic routing delivers the card on RCS, and the timeline shows the channel, the status and the price', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Tasting reminder ${phone}`);
    await sendTo(page, phone);
    const entry = entryFor(page, phone);
    await expect(entry.getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await expect(entry.getByTestId('route')).toHaveText('RCS');
    await expect(entry.getByTestId('price')).toBeVisible(within(10_000));
    await entry.getByText('Text delivered').click();
    await expect(entry.getByTestId('delivered-text')).toContainText('Please confirm that you can come');
    await expect(page.getByTestId('send-outcome')).toContainText('Sent accepted the send');
  });

  test('a number without an RCS handset gets the SMS text, and the timeline says it was a fallback', async ({ page }) => {
    const name = 'Order shipped for a number without RCS';
    await readyTemplate(page, 'Order shipped card', name);
    await sendTo(page, NO_RCS_NUMBER);
    const entry = page.getByTestId('timeline-item').filter({ hasText: name }).filter({ hasText: '+1 212 555 0143' }).first();
    await expect(entry.getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await expect(entry.getByTestId('route')).toHaveText('SMS fallback');
    await entry.getByText('Text delivered').click();
    await expect(entry.getByTestId('delivered-text')).toContainText('Reschedule: reply RESCHEDULE');
    await expect(entry.getByTestId('delivered-text')).toContainText('Reply STOP to opt out.');
  });

  test('the number check says what Sent knows and what the send will probably do, and it learns the number from the first send', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Number check ${phone}`);
    await fillRecipient(page, phone);
    await expect(page.getByTestId('recipient-result')).toContainText('Sent has not met this number yet');
    await expect(page.getByTestId('route-prediction')).toContainText('tries RCS and falls back to SMS');
    await page.getByTestId('send').click();
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await page.getByLabel('Recipient number').fill('');
    await page.getByLabel('Recipient number').fill(phone);
    await expect(page.getByTestId('recipient-result')).toContainText('Sent lists SMS and RCS for this number');
  });

  test('a send pinned to RCS for a number without an RCS handset fails with the reason, and does not fall back', async ({ page }) => {
    const name = 'Reminder pinned to RCS for a number without RCS';
    await readyTemplate(page, 'Tasting reminder card', name);
    await fillRecipient(page, NO_RCS_NUMBER, 'rcs');
    await page.getByTestId('send').click();
    const entry = page.getByTestId('timeline-item').filter({ hasText: name }).first();
    await expect(entry.getByTestId('status')).toHaveText('FAILED', within(15_000));
    await expect(entry).toContainText('DELIVERY_007');
    await expect(entry).toContainText('no RCS capable handset');
    expect(((await entry.textContent()) ?? '').match(/no RCS.capable handset/g), 'the reason is shown once, not again in the help').toHaveLength(1);
  });

  test('pressing the send button twice makes one send', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Double click ${phone}`);
    await fillRecipient(page, phone);
    await page.getByTestId('send').dblclick();
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await expect(entryFor(page, phone)).toHaveCount(1);
  });

  test('a card that changed since its template was created asks for a new template', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Changed card ${phone}`);
    await page.getByLabel('Footer', { exact: true }).fill('Harbor Coffee, open every day');
    await expect(page.getByTestId('create-template')).toBeVisible();
    await expect(page.getByTestId('send')).toBeDisabled();
    await page.getByLabel('Footer', { exact: true }).fill('Harbor Coffee Roasters');
    await expect(page.getByTestId('template-state').getByText(/Approved on/)).toBeVisible();
  });

  test('a carousel is sent as one message', async ({ page, phone }) => {
    await openConsole(page);
    await loadExample(page, 'Weekly roasts carousel');
    await renameTemplate(page, `Roasts ${phone}`);
    await createApprovedTemplate(page);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await expect(entryFor(page, phone)).toHaveCount(1);
  });
});

test.describe('replies', () => {
  test('a chip tap, a typed reply word and a free text answer arrive in the inbox with the action they match', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Replies ${phone}`);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await reply(phone, 'Confirm', 'rcs');
    await reply(phone, 'reschedule', 'sms');
    await reply(phone, 'Is there parking?', 'sms');
    const rows = page.getByTestId('reply').filter({ hasText: phone.slice(-4) });
    await expect(rows).toHaveCount(3, within(15_000));
    await expect(rows.filter({ hasText: 'Is there parking?' }).getByTestId('reply-match')).toHaveText('Free text');
    await expect(rows.filter({ hasText: 'Confirm' }).getByTestId('reply-match')).toHaveText('Matched Confirm by chip text');
    await expect(rows.filter({ hasText: 'reschedule' }).getByTestId('reply-match')).toHaveText('Matched Reschedule by chip text');
  });

  test('STOP on the chip opts the number out, and the next send to it is refused with the reason', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Stop ${phone}`);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await reply(phone, 'STOP', 'rcs');
    await expect(page.getByTestId('reply').filter({ hasText: phone.slice(-4) }).getByTestId('reply-match')).toHaveText('Opted out', within(15_000));
    await page.getByLabel('Recipient number').fill('');
    await page.getByLabel('Recipient number').fill(phone);
    await expect(page.getByTestId('recipient-result')).toContainText('opted out', within(10_000));
    await expect(page.getByTestId('send')).toBeEnabled();
    await page.getByTestId('send').click();
    await expect(page.getByRole('alert').filter({ hasText: 'opted out' })).toBeVisible();
    await expect(entryFor(page, phone)).toHaveCount(1);
  });
});

test('START opts a number back in, the inbox says so, and the console sends to it again', async ({ page, phone }) => {
  await readyTemplate(page, 'Tasting reminder card', `Optin ${phone}`);
  await sendTo(page, phone);
  await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
  await reply(phone, 'STOP', 'rcs');
  const rows = page.getByTestId('reply').filter({ hasText: phone.slice(-4) });
  await expect(rows.getByTestId('reply-match')).toHaveText('Opted out', within(15_000));
  await reply(phone, 'START', 'sms');
  await expect(rows.filter({ hasText: 'START' }).getByTestId('reply-match')).toHaveText('Opted back in', within(15_000));
  await page.getByLabel('Recipient number').fill('');
  await page.getByLabel('Recipient number').fill(phone);
  await expect(page.getByTestId('recipient-result')).not.toContainText('opted out', within(10_000));
  await page.getByTestId('send').click();
  await expect(entryFor(page, phone)).toHaveCount(2, within(15_000));
});

test('the timeline shows the price exactly as Sent reported it', async ({ page, phone }) => {
  await readyTemplate(page, 'Tasting reminder card', `Price ${phone}`);
  await sendTo(page, phone);
  const entry = entryFor(page, phone);
  await expect(entry.getByTestId('status')).toHaveText('DELIVERED', within(15_000));
  await expect(entry.getByTestId('price')).toHaveText('$0.0125', within(10_000));
});

test('the font is fetched once and Firefox has no warning about an unused preload', async ({ page }) => {
  const fonts: string[] = [];
  const warnings: string[] = [];
  page.on('request', (request) => void (request.url().endsWith('.woff2') && fonts.push(request.url())));
  page.on('console', (message) => void (message.type() === 'warning' && warnings.push(message.text())));
  await openConsole(page);
  // A font preload made Firefox fetch the font twice and warn about it after about ten seconds.
  await page.waitForTimeout(11_000);
  expect(fonts, 'the font is requested once per page').toHaveLength(1);
  expect(warnings).toEqual([]);
});

test('a review decision that is not an approval shows its status and reason, and holds the send back when no channel is left', async ({ page, phone }) => {
  const name = `Decision ${phone}`;
  await readyTemplate(page, 'Tasting reminder card', name);
  const state = page.getByTestId('template-state');
  const id = await templateIdOf(name);
  await fillRecipient(page, phone);
  await decide(id, 'rcs', 'REJECTED', 'The text does not match the category');
  await expect(page.getByTestId('template-declined')).toContainText('RCS: rejected. The text does not match the category.', within(15_000));
  await expect(state).toContainText('Approved on SMS');
  await expect(page.getByTestId('send')).toBeEnabled();
  await decide(id, 'sms', 'PAUSED', 'Low quality');
  await decide(id, 'mms', 'REJECTED');
  await expect(state.getByTestId('status')).toHaveText('REJECTED', within(15_000));
  await expect(state).toContainText('Sent does not send this template while it is rejected.');
  await expect(page.getByTestId('send')).toBeDisabled();
  await decide(id, 'sms', 'APPROVED');
  await expect(state).toContainText('Approved on SMS', within(15_000));
  await expect(page.getByTestId('send')).toBeEnabled();
});
