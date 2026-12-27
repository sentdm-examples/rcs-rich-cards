import { createHmac } from 'node:crypto';
import { request as playwrightRequest } from '@playwright/test';
import { BASE_URL, MOCK_URL } from '../support/env';
import { reply } from '../support/mock';
import { expect, test } from '../support/test';
import { entryFor, openConsole, readyTemplate, sendTo } from '../support/ui';

// The webhook and the API as an attacker or a broken client meets them. The webhook secret of the demo is made at start and known only to the app and
// the mock, so these tests cannot sign a request: every signed request here is made with a secret of the test's own and must be refused.

const body = JSON.stringify({ field: 'message', event: 'message.received', timestamp: '2026-01-01T00:00:00Z', payload: { message_id: 'forged', account_id: '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10', inbound_number: '+12125550199', text: 'forged', channel: 'rcs', received_at: '2026-01-01T00:00:00Z' } });
const own = `whsec_${Buffer.from('a-secret-of-the-test-that-the-app-does-not-know').toString('base64')}`;

function sign(id: string, timestamp: string, raw: string, secret: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${raw}`).digest('base64')}`;
}

test.describe('the webhook', () => {
  const post = async (headers: Record<string, string>, raw = body) => {
    const api = await playwrightRequest.newContext({ baseURL: BASE_URL });
    const response = await api.post('/webhooks/sent', { headers: { 'content-type': 'application/json', ...headers }, data: raw });
    const result = { status: response.status(), text: await response.text() };
    await api.dispose();
    return result;
  };
  const now = () => String(Math.floor(Date.now() / 1000));

  test('an unsigned request, a forged signature and a signature with another secret all get the same 401', async () => {
    const unsigned = await post({});
    const forged = await post({ 'webhook-id': 'evt_1', 'webhook-timestamp': now(), 'webhook-signature': 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' });
    const t = now();
    const wrong = await post({ 'webhook-id': 'evt_2', 'webhook-timestamp': t, 'webhook-signature': sign('evt_2', t, body, own) });
    for (const answer of [unsigned, forged, wrong]) expect(answer.status).toBe(401);
    expect(forged.text).toBe(unsigned.text);
    expect(wrong.text).toBe(unsigned.text);
  });

  test('an old timestamp is refused even with a signature that matches', async () => {
    const old = String(Math.floor(Date.now() / 1000) - 600);
    expect((await post({ 'webhook-id': 'evt_3', 'webhook-timestamp': old, 'webhook-signature': sign('evt_3', old, body, own) })).status).toBe(401);
  });

  test('a forged event is not stored: the reply inbox does not show it', async ({ page }) => {
    await openConsole(page);
    await expect(page.getByTestId('reply').filter({ hasText: 'forged' })).toHaveCount(0);
  });

  test('a GET answers 405, and an oversized body is refused before it is read', async () => {
    const api = await playwrightRequest.newContext({ baseURL: BASE_URL });
    expect((await api.get('/webhooks/sent')).status()).toBe(405);
    const huge = await api.post('/webhooks/sent', { headers: { 'content-type': 'application/json' }, data: 'x'.repeat(200_000) });
    expect([401, 413]).toContain(huge.status());
    await api.dispose();
  });

  test('a duplicate delivery of one reply makes one entry in the inbox', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Duplicate ${phone}`);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', { timeout: 15_000 });
    await reply(phone, 'Confirm', 'rcs', { duplicate: true });
    await expect(page.getByTestId('reply').filter({ hasText: phone.slice(-4) })).toHaveCount(1, { timeout: 15_000 });
    await page.waitForTimeout(800);
    await expect(page.getByTestId('reply').filter({ hasText: phone.slice(-4) })).toHaveCount(1);
  });
});

test.describe('the API', () => {
  test('every route except the sign in and the public settings needs the session', async () => {
    const api = await playwrightRequest.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
    for (const path of ['/api/state', '/api/channels', '/api/recipient?phone=%2B12125550177']) expect((await api.get(path)).status(), path).toBe(401);
    for (const path of ['/api/templates', '/api/sends']) expect((await api.post(path, { data: {}, headers: { origin: BASE_URL } })).status(), path).toBe(401);
    expect((await api.get('/api/config')).status()).toBe(200);
    await api.dispose();
  });

  test('a request from another site is refused, and so is a body that is not JSON', async ({ request }) => {
    const cross = await request.post('/api/sends', { data: {}, headers: { origin: 'https://evil.example.com' } });
    expect(cross.status()).toBe(403);
    const text = await request.post('/api/sends', { data: 'requestId=1', headers: { 'content-type': 'text/plain', origin: BASE_URL } });
    expect(text.status()).toBe(415);
  });

  test('the public settings carry no key and no secret', async ({ request }) => {
    const text = await (await request.get('/api/config')).text();
    expect(text).not.toMatch(/whsec_|mock-api-key|passphrase|session/i);
  });

  test('input that is the wrong shape is a 400 and never a 500', async ({ request }) => {
    for (const data of [{ definition: 'x' }, { definition: { kind: 'poster' } }, { definition: { kind: 'card', name: 5 } }, {}]) {
      const answer = await request.post('/api/templates', { data, headers: { origin: BASE_URL } });
      expect(answer.status(), JSON.stringify(data)).toBe(400);
    }
    const send = await request.post('/api/sends', { data: { requestId: 'x', templateId: 'y', to: 'not a number' }, headers: { origin: BASE_URL } });
    expect(send.status()).toBe(400);
  });
});

test.describe('the pages', () => {
  test('every page carries a Content Security Policy with a nonce, no framing and no sniffing', async ({ page }) => {
    const response = await page.goto('/');
    const headers = response?.headers() ?? {};
    const policy = headers['content-security-policy'] ?? '';
    expect(policy).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
  });

  test('the session cookie is HttpOnly and SameSite Lax, and the page cannot read it', async ({ signedOut }) => {
    const page = await signedOut();
    await page.goto('/sign-in');
    await page.getByLabel('Passphrase').fill('harbor-demo-passphrase');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Compose once, send as RCS or SMS');
    const cookie = (await page.context().cookies()).find((entry) => entry.name === 'rcs_console_session');
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Lax');
    expect(await page.evaluate(() => document.cookie)).not.toContain('rcs_console_session');
  });

  test('a signed out visitor is sent to the sign in page, and a wrong passphrase is refused without a hint', async ({ signedOut }) => {
    const page = await signedOut();
    await page.goto('/');
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.getByLabel('Passphrase').fill('not the passphrase');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'That passphrase is not right.' })).toBeVisible();
  });

  test('the not found page runs its scripts under the Content Security Policy, with no console error', async ({ page, problems }) => {
    problems.allow(/HTTP 404 \/no-such-page/);
    const answer = await page.goto('/no-such-page');
    expect(answer?.status()).toBe(404);
    const nonce = /'nonce-([^']+)'/.exec(answer?.headers()['content-security-policy'] ?? '')?.[1];
    expect(nonce, 'the policy of the 404 carries a nonce').toBeTruthy();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
    const unnonced = await page.evaluate((expected) => [...document.querySelectorAll('script')].filter((script) => script.nonce !== expected && script.nonce !== '').length, nonce);
    expect(unnonced).toBe(0);
    await page.getByRole('link', { name: 'Back to the console' }).click();
    await expect(page).toHaveURL('/');
  });

  test('text from a recipient is shown as text and never as markup', async ({ page, phone }) => {
    await readyTemplate(page, 'Tasting reminder card', `Markup ${phone}`);
    await sendTo(page, phone);
    await expect(entryFor(page, phone).getByTestId('status')).toHaveText('DELIVERED', { timeout: 15_000 });
    const hostile = '<img src=x onerror="window.__owned=1"> <b>bold</b> {{firstName}}';
    await reply(phone, hostile, 'sms');
    const row = page.getByTestId('reply').filter({ hasText: phone.slice(-4) });
    await expect(row.getByTestId('reply-text')).toHaveText(hostile, { timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __owned?: number }).__owned)).toBeUndefined();
    await expect(row.locator('img, b')).toHaveCount(0);
  });
});

test('the mock of Sent is not reachable through the console', async ({ request }) => {
  const answer = await request.get(`${BASE_URL}/__mock/state`);
  expect(answer.status()).toBe(404);
  expect(MOCK_URL).not.toBe(BASE_URL);
});
