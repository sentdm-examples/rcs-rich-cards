import { expect, test } from '../support/test';
import { within } from '../support/env';
import { failNextRcs, setAgent } from '../support/mock';
import { entryFor, fillRecipient, openConsole, readyTemplate } from '../support/ui';

// These tests switch the RCS agent of the mock or make its next RCS attempt fail. Every other test would see that, so this project runs after them.
test.describe.configure({ mode: 'serial' });

test.afterEach(async () => {
  await setAgent('capable');
});

test('with no RCS agent the channels panel says so, and an automatic send goes out as SMS', async ({ page, phone }) => {
  await setAgent('unavailable');
  await readyTemplate(page, 'Tasting reminder card', `No agent ${phone}`);
  await expect(page.getByTestId('rcs-state')).toHaveText('Not set up', within(20_000));
  await expect(page.getByTestId('rcs-headline')).toContainText('This account has no RCS agent. Every card goes out as its SMS text.');
  await fillRecipient(page, phone);
  await expect(page.getByTestId('route-prediction')).toContainText('no active RCS agent');
  await page.getByTestId('send').click();
  const entry = entryFor(page, phone);
  await expect(entry.getByTestId('status')).toHaveText('DELIVERED', within(15_000));
  await expect(entry.getByTestId('route')).toHaveText('SMS fallback');
});

test('with no RCS agent a send pinned to RCS fails because no route exists', async ({ page, phone }) => {
  await setAgent('unavailable');
  await readyTemplate(page, 'Tasting reminder card', `Pinned no agent ${phone}`);
  await expect(page.getByTestId('rcs-state')).toHaveText('Not set up', within(20_000));
  await fillRecipient(page, phone, 'rcs');
  await expect(page.getByTestId('route-prediction')).toContainText('never falls back');
  await page.getByTestId('send').click();
  const entry = entryFor(page, phone);
  await expect(entry.getByTestId('status')).toHaveText('FAILED', within(15_000));
  await expect(entry).toContainText('DELIVERY_003');
});

test('the channels panel follows the agent when it becomes active, and the developer tools switch it', async ({ page }) => {
  await setAgent('unavailable');
  await openConsole(page);
  await expect(page.getByTestId('rcs-state')).toHaveText('Not set up', within(20_000));
  // The developer tools show the mode the account is really in, also after a reload.
  await expect(page.getByRole('radio', { name: /^Not set up/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Active/ })).not.toBeChecked();
  await page.getByRole('radio', { name: /^Active/ }).check();
  await expect(page.getByTestId('rcs-state')).toHaveText('ACTIVE', within(20_000));
  await expect(page.getByTestId('rcs-headline')).toContainText('The RCS agent is active');
});

test('when RCS fails after Sent chose it, the message is rerouted to SMS under the same id and the timeline shows both attempts', async ({ page, phone }) => {
  await readyTemplate(page, 'Tasting reminder card', `Reroute ${phone}`);
  await failNextRcs();
  await fillRecipient(page, phone);
  await page.getByTestId('send').click();
  const entry = entryFor(page, phone);
  await expect(entry.getByTestId('status')).toHaveText('DELIVERED', within(20_000));
  await expect(entry.getByTestId('route')).toHaveText('SMS fallback');
  await expect(entry.getByTestId('attempts')).toHaveText('Tried RCS then SMS');
  await expect(entryFor(page, phone)).toHaveCount(1);
});
