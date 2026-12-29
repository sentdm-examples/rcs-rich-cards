import { within } from '../support/env';
import { expect, test } from '../support/test';
import { createApprovedTemplate, entryFor, fillRecipient, loadExample, openConsole, renameTemplate } from '../support/ui';

// The network as a person meets it: gone, slow, and refused for too many requests. Each test has its own browser context, so going offline here changes
// nothing for another test.
test('offline: an action says it cannot reach the server, the page says it could not refresh, and it recovers', async ({ page, context, problems }) => {
  problems.allow(/request failed|ERR_INTERNET_DISCONNECTED|NS_ERROR_OFFLINE|Failed to fetch|NetworkError|net::/);
  await openConsole(page);
  await loadExample(page, 'Order shipped card');
  await context.setOffline(true);
  await renameTemplate(page, `Offline ${Date.now()}`);
  await page.getByTestId('create-template').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the server' })).toBeVisible();
  await expect(page.getByTestId('create-template')).toBeEnabled();
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByTestId('refresh-note')).toBeVisible(within(15_000));
  await context.setOffline(false);
  await expect(page.getByTestId('refresh-note')).toBeHidden(within(15_000));
  await createApprovedTemplate(page);
});

test('slow network: the send button says it is working, a double click posts once, and the result arrives', async ({ page, phone }) => {
  await openConsole(page);
  await loadExample(page, 'Tasting reminder card');
  await renameTemplate(page, `Slow ${phone}`);
  await createApprovedTemplate(page);
  await fillRecipient(page, phone);
  let posts = 0;
  await page.route('**/api/sends', async (route) => {
    posts += 1;
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.continue();
  });
  await page.getByTestId('send').dblclick();
  await expect(page.getByTestId('send')).toBeDisabled();
  await expect(page.getByTestId('send')).toHaveText('Sending');
  await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(30_000));
  expect(posts).toBe(1);
  await expect(page.getByTestId('send')).toHaveText('Send the card');
});

test('the refusal for too many requests is shown in plain words and the button works again', async ({ page, phone }) => {
  await openConsole(page);
  await loadExample(page, 'Tasting reminder card');
  await renameTemplate(page, `Refused ${phone}`);
  await createApprovedTemplate(page);
  await fillRecipient(page, phone);
  await page.route('**/api/sends', (route) => route.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '60' }, body: JSON.stringify({ error: 'Too many requests. Try again in a minute.', code: 'rate_limited' }) }));
  await page.getByTestId('send').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Too many requests' })).toBeVisible();
  await expect(page.getByTestId('send')).toBeEnabled();
});

test('a send whose answer was lost can be repeated as it was, and changed into another send', async ({ page, phone, problems }) => {
  problems.allow(/request failed|ERR_CONNECTION_RESET|NS_ERROR|Failed to fetch|NetworkError|net::/);
  await openConsole(page);
  await loadExample(page, 'Tasting reminder card');
  await renameTemplate(page, `Lost answer ${phone}`);
  await createApprovedTemplate(page);
  await fillRecipient(page, phone);
  // The request reaches the app and Sent, and the answer never reaches the page.
  await page.route('**/api/sends', async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  });
  await page.getByTestId('send').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the server' })).toBeVisible();
  await page.unroute('**/api/sends');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('send-outcome')).toBeVisible();
  await expect(entryFor(page, phone)).toHaveCount(1);
  // The same again after another lost answer, but with another value: that is another send, and it must not be refused for its request id.
  await page.route('**/api/sends', async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  });
  await page.getByLabel('Value for firstName').fill('Noor');
  await page.getByTestId('send').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cannot reach the server' })).toBeVisible();
  await page.unroute('**/api/sends');
  await page.getByLabel('Value for firstName').fill('Ravi');
  await page.getByTestId('send').click();
  await expect(page.getByTestId('send-outcome')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'requestId' })).toHaveCount(0);
  await expect(entryFor(page, phone)).toHaveCount(3);
});
