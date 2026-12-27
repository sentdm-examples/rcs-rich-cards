import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { FACTOR, within } from './env';

// Helpers that drive the console the way a person does.

export async function openConsole(page: Page, view: 'dev' | 'present' = 'dev') {
  await page.goto(view === 'present' ? '/?view=present' : '/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compose once, send as RCS or SMS');
  await expect(page.getByTestId('rcs-state')).toBeVisible(within(15_000));
}

export type Example = 'Order shipped card' | 'Tasting reminder card' | 'Weekly roasts carousel';

export async function loadExample(page: Page, name: Example) {
  await page.getByRole('button', { name }).click();
}

// Gives the draft a name of its own, so each test creates its own template and no test waits for another's.
export async function renameTemplate(page: Page, name: string) {
  await page.getByLabel('Template name').fill(name);
}

// Creates the template of what is in the composer and waits until Sent has approved it on a channel. The wait polls for the approval webhook. When it is
// late, a round asks Sent for the status through "Check status", now and then, because that call counts against the write limit of the console. No fixed
// timer decides.
export async function createApprovedTemplate(page: Page) {
  await page.getByTestId('create-template').click();
  const approved = page.getByTestId('template-state').getByText(/Approved on/);
  const started = Date.now();
  let lastAsked = started;
  await expect
    .poll(
      async () => {
        if (await approved.isVisible()) return true;
        const check = page.getByRole('button', { name: 'Check status' });
        if (Date.now() - started > 8_000 && Date.now() - lastAsked > 5_000 && (await check.isVisible())) {
          lastAsked = Date.now();
          await check.click().catch(() => undefined);
        }
        return approved.isVisible();
      },
      { timeout: 80_000 * FACTOR, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
}

const MODES = { auto: /^Automatic/, rcs: /^RCS only/, sms: /^SMS only/ } as const;

export async function fillRecipient(page: Page, phone: string, mode: keyof typeof MODES = 'auto') {
  await page.getByLabel('Recipient number').fill(phone);
  await page.getByRole('radio', { name: MODES[mode] }).check();
  await expect(page.getByTestId('recipient-result')).toBeVisible(within(10_000));
}

export async function sendTo(page: Page, phone: string, mode: keyof typeof MODES = 'auto') {
  await fillRecipient(page, phone, mode);
  await page.getByTestId('send').click();
}

export function formatForDisplay(phone: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  return match ? `+1 ${match[1]} ${match[2]} ${match[3]}` : phone;
}

// The timeline entry of a number.
export const entryFor = (page: Page, phone: string) => page.getByTestId('timeline-item').filter({ hasText: formatForDisplay(phone) });

// A template made from an example under a name of its own, approved, ready to send.
export async function readyTemplate(page: Page, example: Example, name: string) {
  await openConsole(page);
  await loadExample(page, example);
  await renameTemplate(page, name);
  await createApprovedTemplate(page);
}
