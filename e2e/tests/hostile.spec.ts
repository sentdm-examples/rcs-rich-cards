import type { Page } from '@playwright/test';
import { within } from '../support/env';
import { reply } from '../support/mock';
import { expect, test } from '../support/test';
import { createApprovedTemplate, entryFor, fillRecipient, loadExample, openConsole } from '../support/ui';

// Markup typed into every field of a card is text everywhere it comes back: the previews, the request body, the timeline, the delivered text and the page
// after a reload. Nothing runs, and no element is made from it.
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const tag = (n: string) => `<img src=x onerror=window.xss${n}=1>`;

test('markup in every field of a card is text in the previews, the request body, the timeline and after a reload', async ({ page, phone }) => {
  await openConsole(page);
  await loadExample(page, 'Tasting reminder card');
  const name = `Markup ${phone} ${tag('name')}`;
  await field(page, 'Template name').fill(name);
  await field(page, 'Title').fill('<b onmouseover=xss1=1>hi</b>');
  await field(page, 'Description').fill(`Hi {{firstName}}, ${tag('desc')}</script><script>window.xssd=1</script> please confirm the tasting tomorrow.`);
  await field(page, 'Footer').fill('<i onclick=xss2=1>foot</i>');
  await field(page, 'Action 1 label').fill('<u onclick=xss3=1>');
  await field(page, 'Action 3 link').fill('https://example.com/"><img src=x onerror=window.xssurl=1>');
  await field(page, 'Card picture description').fill(tag('alt'));
  await field(page, 'Sample for firstName').fill(tag('sample'));
  await expect(page.getByTestId('rcs-text')).toContainText(tag('desc'));
  await expect(page.getByTestId('rcs-header')).toHaveText('<b onmouseover=xss1=1>hi</b>');
  await expect(page.locator('main img, main b, main u, main i')).toHaveCount(0);
  await page.getByText('Template request body').click();
  await expect(page.getByTestId('payload')).toContainText('onerror=window.xssdesc=1');
  await expect(page.locator('pre img')).toHaveCount(0);
  // Fix the fields that Sent refuses markup characters in, and send.
  await field(page, 'Title').fill('Tasting tomorrow');
  await field(page, 'Footer').fill('Harbor Coffee');
  await field(page, 'Action 1 label').fill('Confirm');
  await field(page, 'Action 3 link').fill('https://example.com/directions');
  await expect(page.getByTestId('issues-summary')).toHaveText(/^0 errors/);
  await createApprovedTemplate(page);
  await fillRecipient(page, phone);
  await page.getByTestId('send').click();
  const row = entryFor(page, phone);
  await expect(row.getByTestId('status')).toHaveText('DELIVERED', within(20_000));
  await expect(row.locator('strong').first()).toHaveText(name);
  await row.getByText('Text delivered').click();
  await expect(row.getByTestId('delivered-text')).toContainText(tag('desc'));
  await page.reload();
  await expect(entryFor(page, phone).locator('strong').first()).toHaveText(name, within(15_000));
  await expect(page.locator('main img')).toHaveCount(0);
  const ran = await page.evaluate(() => Object.keys(window).filter((key) => /^xss/.test(key)));
  expect(ran).toEqual([]);
});

test('markup in the query string and the hash is not reflected', async ({ page }) => {
  for (const query of ['?view="><img src=x onerror=window.xssq=1>', '?expired=1"><svg onload=window.xssq=1>', '?x=<script>window.xssq=1</script>#<img src=x onerror=window.xssq=1>']) {
    await page.goto(`/${query}`);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => (window as unknown as { xssq?: number }).xssq)).toBeUndefined();
    expect(await page.locator('body').innerHTML()).not.toContain('onerror=window.xssq');
  }
});

test('a bad number is shown as text, and a reply of markup in the inbox stays text', async ({ page, phone }) => {
  await openConsole(page);
  await page.getByLabel('Recipient number').fill('<img src=x onerror=window.xssn=1>');
  await expect(page.getByText('Write the number in international format')).toBeVisible();
  await reply(phone, '<img src=x onerror=window.xssr=1><script>window.xssr=2</script>', 'sms');
  await expect(page.getByTestId('reply').filter({ hasText: phone.slice(-4) })).toHaveCount(1, within(20_000));
  expect(await page.evaluate(() => ['xssn', 'xssr'].map((key) => (window as unknown as Record<string, unknown>)[key]))).toEqual([undefined, undefined]);
});
