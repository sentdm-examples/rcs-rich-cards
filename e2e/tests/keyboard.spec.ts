import { expect, test } from '../support/test';
import { within } from '../support/env';
import { entryFor, openConsole } from '../support/ui';

// Safari on a Mac does not Tab to links and buttons unless the person turns that setting on, so WebKit on macOS cannot run the two Tab order tests.
const noTabToLinks = (browserName: string) => browserName === 'webkit' && process.platform === 'darwin';

test('the skip link is the first stop, it is visible when it has focus, and it moves focus to the main content', async ({ page, browserName }) => {
  test.skip(noTabToLinks(browserName), 'WebKit on macOS does not Tab to links by default');
  await openConsole(page);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect.poll(async () => (await skip.boundingBox())?.y ?? -100).toBeGreaterThanOrEqual(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});

test('every control shows a focus ring when it is reached with the keyboard', async ({ page, browserName }) => {
  test.skip(noTabToLinks(browserName), 'WebKit on macOS does not Tab to links by default');
  await openConsole(page);
  await page.getByRole('button', { name: 'Tasting reminder card' }).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement as Element);
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBeGreaterThanOrEqual(2);
});

test('a card can be composed, its template created and a message sent with the keyboard alone', async ({ page, phone }) => {
  await openConsole(page);
  await page.getByLabel('Template name').focus();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(`Keyboard ${phone}`);
  await page.getByLabel('Title', { exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Keyboard only title');
  await expect(page.getByTestId('rcs-header')).toHaveText('Keyboard only title');

  await page.getByTestId('create-template').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('template-state').getByText(/Approved on/)).toBeVisible(within(15_000));

  await page.getByLabel('Recipient number').focus();
  await page.keyboard.type(phone);
  await expect(page.getByTestId('recipient-result')).toBeVisible(within(10_000));
  // The delivery options are one radio group: the arrow keys move inside it.
  await page.getByRole('radio', { name: /^Automatic/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: /^RCS only/ })).toBeChecked();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('radio', { name: /^Automatic/ })).toBeChecked();
  await page.getByTestId('send').focus();
  await page.keyboard.press('Enter');
  await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(15_000));
});

test('the type switch is a radio group that the arrow keys move through', async ({ page }) => {
  await openConsole(page);
  await page.getByRole('radio', { name: /^Card/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: /^Carousel/ })).toBeChecked();
  await expect(page.getByTestId('card-row').first()).toBeVisible();
});

test('the details blocks open and close with the keyboard', async ({ page }) => {
  await openConsole(page);
  const summary = page.getByText('Template request body');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('payload')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('payload')).toBeHidden();
});
