import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { GET } from '../app/healthz/route';

// The health check is what Render and the Docker HEALTHCHECK read, so a start that failed has to be told apart from one that worked.

const KEYS = ['SENT_DM_API_KEY', 'CONSOLE_PASSWORD', 'SESSION_SECRET', 'DATABASE_PATH', 'DATABASE_URL', 'POSTGRES_URL', 'VERCEL'];
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const globals = globalThis as typeof globalThis & { __rcsRuntime?: Promise<{ store: { close(): Promise<void> } }> };

afterEach(async () => {
  const runtime = await globals.__rcsRuntime?.catch(() => undefined);
  await runtime?.store.close();
  globals.__rcsRuntime = undefined;
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe('GET /healthz', () => {
  test('answers 503 without a reason when the configuration is wrong, and 200 once it is right', async () => {
    for (const key of KEYS) delete process.env[key];
    const quiet = console.error;
    console.error = () => undefined;
    let failed: Response;
    try {
      failed = await GET();
    } finally {
      console.error = quiet;
    }
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { ok: false });

    Object.assign(process.env, { SENT_DM_API_KEY: 'a-key-for-the-health-test', CONSOLE_PASSWORD: 'health-test-passphrase', SESSION_SECRET: 'health-test-session-secret-0123456789-abcdef', DATABASE_PATH: ':memory:' });
    const ok = await GET();
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true });
  });
});
