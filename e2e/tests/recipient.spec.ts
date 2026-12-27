import { within } from '../support/env';
import { mockRequests, reply, setNumber } from '../support/mock';
import { expect, test } from '../support/test';
import { createApprovedTemplate, entryFor, fillRecipient, formatForDisplay, loadExample, openConsole, readyTemplate, renameTemplate, sendTo } from '../support/ui';

test.describe('the recipient number', () => {
  for (const value of ['abc', '+0'.concat('123456789'), '+1', '+1212555014200000000', '+1 212 555', '++12125550142', '+1212555014x']) {
    test(`${JSON.stringify(value)} is refused in the field, and the send stays off`, async ({ page, phone }) => {
      await readyTemplate(page, 'Tasting reminder card', `Bad number ${phone}`);
      await page.getByLabel('Recipient number').fill(value);
      await expect(page.getByText('Write the number in international format, such as +12125550142.')).toBeVisible();
      await expect(page.getByTestId('send')).toBeDisabled();
      await expect(page.getByLabel('Recipient number')).toHaveAttribute('aria-invalid', 'true');
    });
  }

  for (const [typed, e164] of [['+1 (212) 555-0199', '+12125550199'], ['  +12125550198 ', '+12125550198'], ['+44 20 7946 0123', '+44'.concat('2079460123')], ['+1-212-555-0197', '+12125550197']] as const) {
    test(`${JSON.stringify(typed)} is sent as ${e164}`, async ({ page, phone }) => {
      await readyTemplate(page, 'Order shipped card', `Format ${phone}`);
      await page.getByLabel('Recipient number').fill(typed);
      await expect(page.getByTestId('recipient-result')).toBeVisible(within(10_000));
      await page.getByTestId('send').click();
      await expect(page.getByTestId('send-outcome')).toContainText('Sent accepted');
      const posts = (await mockRequests()).filter((request) => request.method === 'POST' && request.path === '/v3/messages');
      expect(posts.some((request) => JSON.stringify((request.body as { to: string[] }).to) === JSON.stringify([e164]))).toBe(true);
    });
  }

  test('a number the mock lists without RCS is predicted as SMS after its first send, and a send pinned to RCS fails', async ({ page, phone }) => {
    await setNumber(phone, false);
    const name = `No RCS ${phone}`;
    await readyTemplate(page, 'Tasting reminder card', name);
    await fillRecipient(page, phone);
    await expect(page.getByTestId('route-prediction')).toContainText('tries RCS and falls back to SMS');
    await page.getByTestId('send').click();
    const row = entryFor(page, phone).filter({ hasText: name });
    await expect(row.getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await expect(row.getByTestId('route')).toHaveText('SMS fallback');
    await page.getByLabel('Recipient number').fill('');
    await fillRecipient(page, phone);
    await expect(page.getByTestId('recipient-result')).toContainText('Sent lists SMS for this number');
    await expect(page.getByTestId('route-prediction')).toContainText('does not list RCS for this number');
    await page.getByRole('radio', { name: /^RCS only/ }).check();
    await expect(page.getByTestId('route-prediction')).toContainText('pinned to RCS and Sent does not list RCS');
    await expect(page.getByTestId('recipient-result')).toHaveClass(/bad/);
    await page.getByTestId('send').click();
    await expect(entryFor(page, phone).filter({ hasText: name }).first().getByTestId('status')).toHaveText('FAILED', within(20_000));
  });
});

test.describe('the values of a send', () => {
  test('an empty value and a value with five spaces are refused with the reason, and a value with an emoji is sent as Unicode', async ({ page, phone }) => {
    const name = `Values ${phone}`;
    await readyTemplate(page, 'Tasting reminder card', name);
    await fillRecipient(page, phone);
    await page.getByLabel('Value for firstName', { exact: true }).fill('');
    await page.getByTestId('send').click();
    await expect(page.getByRole('alert').filter({ hasText: 'Give a value for firstName.' })).toBeVisible();
    await page.getByLabel('Value for firstName', { exact: true }).fill('a     b');
    await page.getByTestId('send').click();
    await expect(page.getByRole('alert').filter({ hasText: 'cannot hold a line break, a tab or more than four spaces' })).toBeVisible();
    await page.getByLabel('Value for firstName', { exact: true }).fill('Zoë \u{1F600}');
    await expect(page.getByTestId('sms-counter')).toHaveText(/^UCS-2/);
    await page.getByTestId('send').click();
    await expect(entryFor(page, phone).filter({ hasText: name }).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    expect((await mockRequests()).filter((request) => request.method === 'POST' && request.path === '/v3/messages').length).toBeGreaterThan(0);
  });

  test('a value of 501 characters is refused before it reaches Sent', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Long value ${phone}`);
    await fillRecipient(page, phone);
    await page.getByLabel('Value for firstName', { exact: true }).fill('x'.repeat(501));
    await page.getByTestId('send').click();
    await expect(page.getByRole('alert').filter({ hasText: 'A value must be text of 500 characters or fewer.' })).toBeVisible();
  });
});

test.describe('replies', () => {
  test('chip taps, typed words, free text, case, punctuation and a duplicate delivery', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Replies ${phone}`);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await reply(phone, 'Confirm');
    await reply(phone, 'RESCHEDULE', 'sms');
    await reply(phone, '  reschedule.  ', 'sms');
    await reply(phone, 'Tapped: Confirm');
    await reply(phone, 'Get directions');
    await reply(phone, 'Is there parking?', 'sms');
    await reply(phone, 'Confirm', 'rcs', { duplicate: true });
    const rows = page.getByTestId('reply').filter({ hasText: formatForDisplay(phone) });
    await expect(rows).toHaveCount(7, within(20_000));
    const seen = await rows.evaluateAll((items) => items.map((item) => ({ text: item.querySelector('[data-testid=reply-text]')?.textContent, match: item.querySelector('[data-testid=reply-match]')?.textContent })));
    const find = (text: string) => seen.filter((item) => item.text === text);
    expect(find('Confirm')).toHaveLength(2);
    expect(find('Confirm').every((item) => item.match === 'Matched Confirm by chip text')).toBe(true);
    expect(find('Is there parking?')[0]?.match).toBe('Free text');
    expect(find('Get directions')[0]?.match).toBe('Free text');
    expect(find('RESCHEDULE')[0]?.match).toMatch(/^Matched Reschedule by /);
  });

  test('a reply is matched to the card sent last to the number, by label or by reply word', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `First ${phone}`);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await loadExample(page, 'Weekly roasts carousel');
    await renameTemplate(page, `Second ${phone}`);
    await createApprovedTemplate(page);
    await page.getByTestId('send').click();
    await expect(entryFor(page, phone)).toHaveCount(2, within(15_000));
    await reply(phone, 'Order Colombia');
    await reply(phone, 'sumatra', 'sms');
    const rows = page.getByTestId('reply').filter({ hasText: formatForDisplay(phone) });
    await expect(rows).toHaveCount(2, within(15_000));
    await expect(rows.filter({ hasText: 'Order Colombia' }).getByTestId('reply-match')).toHaveText('Matched Order Colombia by chip text');
    await expect(rows.filter({ hasText: 'sumatra' }).getByTestId('reply-match')).toHaveText('Matched Order Sumatra by reply word');
    await expect(rows.filter({ hasText: 'Order Colombia' })).toContainText(`Answer to Second ${phone}`);
  });

  test('STOP words opt a number out, and other words around STOP are free text', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Stop words ${phone}`);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
    await reply(phone, 'please stop texting me', 'sms');
    const rows = page.getByTestId('reply').filter({ hasText: formatForDisplay(phone) });
    await expect(rows.getByTestId('reply-match')).toHaveText('Free text', within(15_000));
    await reply(phone, ' Unsubscribe ', 'sms');
    await expect(rows.filter({ hasText: 'Unsubscribe' }).getByTestId('reply-match')).toHaveText('Opted out', within(15_000));
  });

  test('a reply from a number that was never messaged is free text', async ({ page, phone }) => {
    await openConsole(page);
    await reply(phone, 'hello out of the blue', 'sms');
    const rows = page.getByTestId('reply').filter({ hasText: formatForDisplay(phone) });
    await expect(rows).toHaveCount(1, within(15_000));
    await expect(rows.getByTestId('reply-match')).toHaveText('Free text');
  });
});
