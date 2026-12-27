import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { PASSPHRASE } from '../support/env';
import { expect, test } from '../support/test';

// The send limit is a setting, so this test starts a demo of its own with SENDS_PER_MINUTE=3 on free ports, and no other test shares its counter. It needs
// the production build that the suite has made.
const ROOT = new URL('../../', import.meta.url).pathname;
const free = () =>
  new Promise<number>((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => resolve(port));
    });
  });

let child: ChildProcess | undefined;
let app = '';

test.beforeAll(async () => {
  const [appPort, mockPort] = [await free(), await free()];
  app = `http://127.0.0.1:${appPort}`;
  child = spawn(process.execPath, ['--import', 'tsx', 'scripts/demo.ts', '--production', '--no-seed'], {
    cwd: ROOT,
    env: { ...process.env, DEMO_APP_PORT: String(appPort), DEMO_MOCK_PORT: String(mockPort), DEMO_SENDS_PER_MINUTE: '3' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the demo did not start')), 90_000);
    child?.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('The demo is running.')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child?.once('exit', () => reject(new Error('the demo stopped')));
  });
});
test.afterAll(() => {
  child?.kill('SIGTERM');
});

test('the fourth send of a minute is refused in plain words, nothing is posted for it, and the button works again', async ({ browser, phone, problems }) => {
  problems.allow(/429/);
  const context = await browser.newContext({ baseURL: app, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Passphrase').fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('rcs-state')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Tasting reminder card' }).click();
  await page.getByLabel('Template name').fill(`Limit ${phone}`);
  await page.getByTestId('create-template').click();
  await expect(page.getByTestId('template-state').getByText(/Approved on/)).toBeVisible({ timeout: 60_000 });
  const numbers = [0, 1, 2, 3].map((n) => `${phone.slice(0, -1)}${(Number(phone.slice(-1)) + n) % 10}`);
  const state = async () => (await (await page.request.get('/api/state')).json()) as { timeline: { to: string }[] };
  for (const [i, number] of numbers.entries()) {
    await page.getByLabel('Recipient number').fill(number);
    await expect(page.getByTestId('recipient-result')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('send').click();
    if (i < 3) await expect.poll(async () => (await state()).timeline.some((item) => item.to === number)).toBe(true);
  }
  await expect(page.getByRole('alert').filter({ hasText: 'Too many requests. Try again in a minute.' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('send')).toBeEnabled();
  expect((await state()).timeline.filter((item) => numbers.includes(item.to)).length).toBe(3);
  await context.close();
});
