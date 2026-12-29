import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import SentDm from '@sentdm/sentdm';
import { createApi } from '../server/api';
import type { Config } from '../server/config';
import { createPassphrase } from '../server/passwords';
import { createSessionCodec } from '../server/sessions';
import { createSender, type Sender } from '../src/send.ts';
import { createSent, type Sent } from '../src/sent.ts';
import { createMemoryStore, type Store } from '../src/store.ts';
import { createAccountId, createWebhook } from '../src/webhook.ts';
import { type MockOptions, type MockSent, startMock } from '../scripts/mock-sent';

// A secret that is made at run time, so that no source line holds a literal that looks like a real signing secret.
export const fakeSecret = (name: string) => `whsec_${Buffer.from(name).toString('base64')}`;
export const WEBHOOK_SECRET = fakeSecret('webhook-secret-for-tests-0123456789');
export const CONSOLE_PASSWORD = 'console-test-passphrase';
export const SESSION_SECRET = 'test-session-secret-0123456789-abcdefghijklmnop';
export const MOCK_KEY = 'mock-api-key-for-the-offline-demo';

export const RCS_PHONE = '+12125550142';
export const SMS_ONLY_PHONE = '+12125550143';
export const OTHER_PHONE = '+12125550144';

export function testConfig(overrides: Partial<Config> = {}): Config {
  // demoControls is false in every test, so a test that wants the developer tools says so.
  return {
    port: 3000,
    sentApiKey: MOCK_KEY,
    webhookSecrets: [WEBHOOK_SECRET],
    ignoredWebhookSecrets: 0,
    sandbox: false,
    sentBaseUrl: '',
    demoControls: false,
    sendsPerMinute: 20,
    profileId: '',
    consolePassword: CONSOLE_PASSWORD,
    sessionSecret: SESSION_SECRET,
    brandName: 'Harbor Coffee Roasters',
    databasePath: ':memory:',
    databaseUrl: '',
    databasePoolMax: 5,
    trustProxy: false,
    publicBaseUrl: 'https://cards.example.com',
    ...overrides,
  };
}

// Serves a Fetch style handler on a local port, so the mock of Sent can post to it.
export async function serve(handler: (request: Request) => Promise<Response>): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req: IncomingMessage, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const init: RequestInit = { method: req.method ?? 'GET', headers: req.headers as Record<string, string> };
      if (req.method !== 'GET' && req.method !== 'HEAD') init.body = Buffer.concat(chunks);
      const response = await handler(new Request(`http://127.0.0.1${req.url ?? '/'}`, init));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export interface Stack {
  mock: MockSent;
  store: Store;
  sent: Sent;
  sender: Sender;
  webhookUrl: string;
  mockUrl: string;
  control(path: string, body?: unknown): Promise<unknown>;
  api: (request: Request) => Promise<Response>;
  sessionCookie: string;
  stop(): Promise<void>;
}

export async function stack(options: { rcs?: MockOptions['rcs']; sandbox?: boolean; secret?: string; store?: Store } = {}): Promise<Stack> {
  const store = options.store ?? createMemoryStore();
  const secret = options.secret ?? WEBHOOK_SECRET;
  const config = testConfig({ sandbox: options.sandbox === true, webhookSecrets: [secret] });
  // The mock posts to this server, and this server is the webhook handler of the app, so the events travel over real HTTP and are really signed.
  let webhook: (request: Request) => Promise<Response> = async () => new Response('not ready', { status: 503 });
  const receiver = await serve((request) => webhook(request));
  const mock = await startMock({ port: 0, webhookUrl: `${receiver.url}/webhooks/sent`, webhookSecret: secret, deliveryDelayMs: 10, ...(options.rcs && { rcs: options.rcs }) });
  const client = new SentDm({ apiKey: MOCK_KEY, baseURL: mock.url, maxRetries: 0, timeout: 5000 });
  const sent = createSent(client);
  const sender = createSender({ sent, store, sandbox: config.sandbox, sleep: async () => undefined });
  webhook = createWebhook({ store, accountId: createAccountId(() => sent.me()), secrets: () => config.webhookSecrets });
  const sessions = createSessionCodec(SESSION_SECRET);
  const api = createApi({ config, store, sent, sender, sessions, passphrase: await createPassphrase(CONSOLE_PASSWORD), now: Date.now });
  const control = async (path: string, body: unknown = {}) => (await fetch(`${mock.url}/__mock/${path}`, { method: 'POST', body: JSON.stringify(body) })).json();
  return {
    mock,
    store,
    sent,
    sender,
    webhookUrl: `${receiver.url}/webhooks/sent`,
    mockUrl: mock.url,
    control,
    api,
    sessionCookie: sessions.issue(new Request('http://localhost/'), Date.now()).split(';')[0] as string,
    async stop() {
      await mock.close();
      await receiver.close();
      await store.close();
    },
  };
}

// Waits until the check passes, or fails the test with what it last saw.
export async function until<T>(check: () => Promise<T | null | undefined | false>, what: string, timeoutMs = 4000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await delay(15);
  }
}
