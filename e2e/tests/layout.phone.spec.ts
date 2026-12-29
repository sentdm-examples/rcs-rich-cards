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

test('the radio buttons of a group have one size and line up, although the hints wrap', async ({ page }) => {
  await openConsole(page);
  const groups = await page.locator('fieldset.radios').evaluateAll((sets) =>
    sets.map((set) => ({
      legend: set.querySelector('legend')?.textContent ?? '',
      boxes: [...set.querySelectorAll('input[type="radio"]')].map((input) => {
        const box = input.getBoundingClientRect();
        return { width: Math.round(box.width), height: Math.round(box.height), left: Math.round(box.left) };
      }),
    })),
  );
  expect(groups.length).toBeGreaterThanOrEqual(2);
  for (const group of groups) {
    expect(new Set(group.boxes.map((box) => `${box.width}x${box.height}`)).size, `${group.legend}: the radio buttons differ in size ${JSON.stringify(group.boxes)}`).toBe(1);
    expect(new Set(group.boxes.map((box) => box.left)).size, `${group.legend}: the radio buttons do not line up ${JSON.stringify(group.boxes)}`).toBe(1);
  }
});

test('a chip label of wide letters wraps inside the developer tools and does not widen the page', async ({ page }) => {
  await openConsole(page);
  await page.getByLabel('Action 1 label', { exact: true }).fill('W'.repeat(24));
  const tap = page.getByRole('button', { name: `Tap ${'W'.repeat(24)}` });
  await expect(tap).toBeVisible();
  const right = await tap.evaluate((button) => button.getBoundingClientRect().right);
  expect(right).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
