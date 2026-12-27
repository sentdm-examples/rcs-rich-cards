import { spawnSync } from 'node:child_process';
import { mkdirSync, renameSync, statSync } from 'node:fs';
import { chromium, type Page } from '@playwright/test';
import { PASSPHRASE } from './support/env';
import { reply, setAgent } from './support/mock';
import { startDemo } from './support/demo-server';

// npm run screenshots writes docs/screenshots/*.png from the presentation view of the console against the offline demo, with its fictional data.
// Every image is the 1280 by 800 viewport and never a full page, so the images in the README table have one size. A PNG over 200 KB is reduced to a
// palette of 128 colours with ffmpeg.
const APP = 3412;
const MOCK = 4412;
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
process.env.E2E_MOCK_URL = `http://127.0.0.1:${MOCK}`;

async function main() {
  mkdirSync(OUT, { recursive: true });
  const stop = await startDemo(APP, MOCK);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, baseURL: `http://127.0.0.1:${APP}` });
    const shot = async (name: string, focus?: string) => {
      if (focus) await page.locator(focus).scrollIntoViewIfNeeded();
      else await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const file = `${OUT}${name}.png`;
      await page.screenshot({ path: file });
      if (statSync(file).size > 200 * 1024) {
        spawnSync('ffmpeg', ['-y', '-i', file, '-vf', 'palettegen=max_colors=128[p];[0][p]paletteuse', `${file}.tmp.png`], { stdio: 'ignore' });
        renameSync(`${file}.tmp.png`, file);
      }
    };
    const ready = async (name: string) => {
      await page.getByLabel('Template name').fill(name);
      await page.getByTestId('create-template').click();
      await page.getByTestId('template-state').getByText(/Approved on/).waitFor();
    };
    const send = async (phone: string) => {
      await page.getByLabel('Recipient number').fill(phone);
      await page.getByTestId('recipient-result').waitFor();
      await page.getByTestId('send').click();
    };
    const delivered = (count: number) => page.getByTestId('status').filter({ hasText: 'DELIVERED' }).nth(count - 1).waitFor();
    const settle = (ms = 700) => page.waitForTimeout(ms);

    await page.goto('/sign-in');
    await page.getByLabel('Passphrase').fill(PASSPHRASE);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { level: 1, name: 'Compose once, send as RCS or SMS' }).waitFor();
    await page.goto('/?view=present');
    await page.getByTestId('rcs-state').waitFor();
    await settle();
    await shot('compose-card');

    await ready('Tasting reminder');
    await send('+12125550142');
    await delivered(1);
    await settle();
    await shot('timeline-rcs', '#timeline-title');

    await reply('+12125550142', 'Confirm', 'rcs');
    await page.getByTestId('reply').first().waitFor();
    await settle();
    await shot('reply-inbox', '#inbox-title');

    await page.getByRole('button', { name: 'Weekly roasts carousel' }).click();
    await settle();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('carousel');

    await setAgent('unavailable');
    await page.getByRole('button', { name: 'Tasting reminder card' }).click();
    await page.getByRole('button', { name: 'Check again' }).click();
    await page.getByTestId('rcs-state').filter({ hasText: 'Not set up' }).waitFor();
    await ready('Tasting reminder without an agent');
    await send('+12125550144');
    await delivered(2);
    await settle();
    await shot('agent-not-set-up', '#capability-title');
  } finally {
    await browser.close();
    stop();
    await setAgent('capable').catch(() => undefined);
  }
}

await main();
void (null as unknown as Page);
