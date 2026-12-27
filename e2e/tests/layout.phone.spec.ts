import { expect, test } from '../support/test';
import { within } from '../support/env';
import { entryFor, openConsole, readyTemplate, sendTo } from '../support/ui';

// Chromium at 390 by 844 with touch.
test('the page does not scroll sideways, and the controls are large enough to tap', async ({ page }) => {
  await openConsole(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('button, a.nav-link, input:not([type="radio"]), select, textarea, summary')]
      .filter((element) => (element as HTMLElement).offsetParent !== null && !element.closest('.sr-only'))
      .map((element) => ({ name: (element.textContent || element.getAttribute('aria-label') || element.tagName).trim().slice(0, 30), height: element.getBoundingClientRect().height }))
      .filter((entry) => entry.height < 40),
  );
  expect(small, `controls under 40 pixels high: ${JSON.stringify(small)}`).toEqual([]);
});

test('a card is composed, created and sent from a phone', async ({ page, phone }) => {
  await readyTemplate(page, 'Order shipped card', `Phone ${phone}`);
  await sendTo(page, phone);
  const entry = entryFor(page, phone);
  await expect(entry.getByTestId('status')).toHaveText('DELIVERED', within(15_000));
  expect(await entry.getByTestId('route').innerText(), await entry.innerText()).toBe('RCS');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the previews stack and the chips wrap inside the screen', async ({ page }) => {
  await openConsole(page);
  const boxes = await page.getByTestId('chip').evaluateAll((chips) => chips.map((chip) => chip.getBoundingClientRect().right));
  for (const right of boxes) expect(right).toBeLessThanOrEqual(390);
  const rcs = await page.getByTestId('rcs-preview').boundingBox();
  const sms = await page.getByTestId('sms-preview').boundingBox();
  expect(sms?.y ?? 0).toBeGreaterThan((rcs?.y ?? 0) + (rcs?.height ?? 0) - 1);
});
