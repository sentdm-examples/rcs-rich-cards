import { expect, test } from '../support/test';
import { within } from '../support/env';
import { reply } from '../support/mock';
import { entryFor, loadExample, openConsole, readyTemplate, sendTo } from '../support/ui';

// The smoke subset that runs on Firefox, WebKit and WebKit with an iPhone profile. The full suite stays on Chrome.
test('the console loads signed in and previews both channels', async ({ page }) => {
  await openConsole(page);
  await expect(page.getByTestId('chip')).toHaveCount(3);
  await expect(page.getByTestId('sms-text')).toContainText('Reply STOP to opt out.');
});

test('a card is created, approved, sent and delivered on RCS', async ({ page, phone }) => {
  await readyTemplate(page, 'Tasting reminder card', `Smoke ${phone}`);
  await sendTo(page, phone);
  await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(20_000));
  await expect(entryFor(page, phone).getByTestId('route')).toHaveText('RCS');
});

test('a reply with the text of a chip reaches the inbox with its action', async ({ page, phone }) => {
  await readyTemplate(page, 'Tasting reminder card', `Smoke reply ${phone}`);
  await sendTo(page, phone);
  await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', within(20_000));
  await reply(phone, 'Confirm', 'rcs');
  await expect(page.getByTestId('reply').filter({ hasText: phone.slice(-4) }).getByTestId('reply-match')).toHaveText('Matched Confirm by chip text', within(20_000));
});

test('the carousel type switches and previews numbered cards', async ({ page }) => {
  await openConsole(page);
  await loadExample(page, 'Weekly roasts carousel');
  await expect(page.getByTestId('rcs-text')).toContainText('2. Colombia Huila');
});

test('the presentation view loads', async ({ page }) => {
  await openConsole(page, 'present');
  await expect(page.getByTestId('devtools')).toHaveCount(0);
});

test('the two previews keep the height of their own text when the window gets narrower', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no window to resize');
  await page.setViewportSize({ width: 1280, height: 800 });
  await openConsole(page);
  const heights = () => page.locator('.phone-screen').evaluateAll((screens) => screens.map((screen) => Math.round(screen.getBoundingClientRect().height)));
  const [rcs, sms] = await heights();
  expect(rcs).toBe(sms);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await heights())[0]).toBeLessThan(sms as number);
});

test('a select that has the focus shows an outline, in Safari too, where a native select takes no box shadow', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no Tab key');
  await openConsole(page);
  const category = page.getByLabel('Category');
  await category.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const outline = await category.evaluate((select) => ({ style: getComputedStyle(select).outlineStyle, width: parseFloat(getComputedStyle(select).outlineWidth) }));
  expect(outline.style).not.toBe('none');
  expect(outline.width).toBeGreaterThan(0);
});
