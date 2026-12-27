import { reply } from '../support/mock';
import { expect, test } from '../support/test';
import { auditBoth } from '../support/axe';
import { within } from '../support/env';
import { entryFor, loadExample, openConsole, readyTemplate, sendTo } from '../support/ui';

// An axe scan with the WCAG 2.0 to 2.2 A and AA rules and the best practice rules at 1280 and at 390 pixels, with no rule switched off. It is an
// automated scan and not a session with a screen reader.

test('the sign in page', async ({ signedOut }, info) => {
  const page = await signedOut();
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await auditBoth(page, 'the sign in page', info);
});

test('the sign in page with an error', async ({ signedOut }, info) => {
  const page = await signedOut();
  await page.goto('/sign-in');
  await page.getByLabel('Passphrase').fill('wrong passphrase here');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'That passphrase is not right.' })).toBeVisible();
  await auditBoth(page, 'the sign in page with an error', info);
});

test('the console with the reminder card', async ({ page }, info) => {
  await openConsole(page);
  await auditBoth(page, 'the console with a card', info);
});

test('the console with the carousel and its checks', async ({ page }, info) => {
  await openConsole(page);
  await loadExample(page, 'Weekly roasts carousel');
  await page.getByLabel('Card 1 title').fill('');
  await expect(page.getByTestId('issues-summary')).toHaveText(/^1 error/);
  await auditBoth(page, 'the console with a carousel and an error', info);
});

test('the console with a message in the timeline and a reply in the inbox', async ({ page, phone }, info) => {
  await readyTemplate(page, 'Tasting reminder card', `Accessibility ${phone}`);
  await sendTo(page, phone);
  await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
  await reply(phone, 'Confirm', 'rcs');
  await expect(page.getByTestId('reply').filter({ hasText: phone.slice(-4) })).toBeVisible(within(15_000));
  await entryFor(page, phone).getByText('Text delivered').click();
  await auditBoth(page, 'the console with a timeline and an inbox', info);
});

test('the presentation view', async ({ page }, info) => {
  await openConsole(page, 'present');
  await auditBoth(page, 'the presentation view', info);
});

test('the template request body and the fields of an action are labelled', async ({ page }, info) => {
  await openConsole(page);
  await page.getByText('Template request body').click();
  await page.getByRole('button', { name: 'Add an action' }).click();
  await expect(page.getByLabel('Action 4 label')).toBeVisible();
  await auditBoth(page, 'the console with the request body open', info);
});
