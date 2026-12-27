import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { startDemo } from './support/demo-server';
import { PASSPHRASE } from './support/env';
import { reply, setAgent } from './support/mock';

// npm run demo:gif records docs/demo.gif: a walk through the presentation view of the offline demo, in Chromium (about 28 seconds). Run it as
// `E2E_MOCK_PORT=4413 npm run demo:gif`. Nothing leaves the machine and no secret is used. The recording has no captions. It needs ffmpeg, and the GIF
// is 800 pixels wide and kept under 2 MB.
const APP = 3413;
const MOCK = 4413;
const OUTPUT = new URL('../docs/demo.gif', import.meta.url).pathname;
const MAX_BYTES = 1_990_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function walk(page: Page) {
  const delivered = (count: number) => page.getByTestId('status').filter({ hasText: 'DELIVERED' }).nth(count - 1).waitFor();
  const make = async (name: string) => {
    await page.getByLabel('Template name').fill(name);
    await page.getByTestId('create-template').click();
    await page.getByTestId('template-state').getByText(/Approved on/).waitFor();
  };
  const send = async (phone: string) => {
    await page.getByLabel('Recipient number').fill('');
    await page.getByLabel('Recipient number').pressSequentially(phone, { delay: 40 });
    await page.getByTestId('recipient-result').waitFor();
    await pause(700);
    await page.getByTestId('send').click();
  };

  await page.goto('/sign-in');
  await page.getByLabel('Passphrase').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { level: 1, name: 'Compose once, send as RCS or SMS' }).waitFor();
  await page.goto('/?view=present');
  await page.getByTestId('rcs-state').waitFor();
  await pause(2500);

  await page.getByLabel('Title', { exact: true }).click();
  await page.getByLabel('Title', { exact: true }).press('End');
  await page.getByLabel('Title', { exact: true }).pressSequentially(' at the roastery', { delay: 60 });
  await pause(1500);
  await make('Tasting reminder');
  await pause(800);
  await send('+12125550142');
  await delivered(1);
  await page.locator('#timeline-title').scrollIntoViewIfNeeded();
  await pause(2200);
  await reply('+12125550142', 'Confirm', 'rcs');
  await page.getByTestId('reply').first().waitFor();
  await page.locator('#inbox-title').scrollIntoViewIfNeeded();
  await pause(2200);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Weekly roasts carousel' }).click();
  await pause(2500);

  await setAgent('unavailable');
  await page.getByRole('button', { name: 'Tasting reminder card' }).click();
  await page.getByRole('button', { name: 'Check again' }).click();
  await page.getByTestId('rcs-state').filter({ hasText: 'Not set up' }).waitFor();
  await page.locator('#capability-title').scrollIntoViewIfNeeded();
  await pause(2200);
  await make('Tasting reminder without an agent');
  await send('+12125550144');
  await delivered(2);
  await page.locator('#timeline-title').scrollIntoViewIfNeeded();
  await pause(3200);
}

async function main() {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) throw new Error('ffmpeg is needed to make the GIF.');
  const dir = mkdtempSync(join(tmpdir(), 'demo-gif-'));
  const stop = await startDemo(APP, MOCK);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: `http://127.0.0.1:${APP}`, recordVideo: { dir, size: { width: 1280, height: 800 } } });
    await walk(await context.newPage());
    await context.close();
    const video = readdirSync(dir).find((name) => name.endsWith('.webm'));
    if (!video) throw new Error('No video was recorded.');
    const palette = join(dir, 'palette.png');
    // The walk has long pauses, so the video is sped up to land on 28 seconds whatever the machine's speed was.
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(dir, video)], { encoding: 'utf8' }).stdout);
    const speed = Math.max(1, seconds / 28);
    for (const [width, fps] of [[800, 5], [800, 4], [800, 3], [800, 2]] as const) {
      const filters = `setpts=PTS/${speed.toFixed(3)},fps=${fps},scale=${width}:-1:flags=lanczos`;
      spawnSync('ffmpeg', ['-y', '-i', join(dir, video), '-vf', `${filters},palettegen=max_colors=32:stats_mode=diff`, palette], { stdio: 'ignore' });
      spawnSync('ffmpeg', ['-y', '-i', join(dir, video), '-i', palette, '-lavfi', `${filters} [x]; [x][1:v] paletteuse=dither=none:diff_mode=rectangle`, OUTPUT], { stdio: 'ignore' });
      const size = existsSync(OUTPUT) ? statSync(OUTPUT).size : 0;
      console.log(`${width} pixels, ${fps} frames a second: ${(size / 1024 / 1024).toFixed(2)} MB`);
      if (size > 0 && size <= MAX_BYTES) break;
    }
  } finally {
    await browser.close();
    stop();
    rmSync(dir, { recursive: true, force: true });
    await setAgent('capable').catch(() => undefined);
  }
}

await main();
