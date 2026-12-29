import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import SentDm from '@sentdm/sentdm';
import { replaceEnvValue } from '../scripts/env-file';
import { run, type WebhookClient } from '../scripts/setup';
import { fakeSecret } from './helpers';

// `npm run setup:webhook` creates the one object whose secret Sent shows once, so the order of what it does is what these tests pin.

const SECRET = fakeSecret('signing-secret-from-sent-0123456789');
const URL_OF_APP = 'https://cards.example.com';
const KEY = 'key-for-the-setup-test';

function fakeClient(options: { existing?: string[]; fail?: unknown } = {}) {
  const calls = { list: 0, create: 0 };
  const created: Parameters<WebhookClient['webhooks']['create']>[0][] = [];
  const client: WebhookClient = {
    webhooks: {
      async *list() {
        calls.list += 1;
        for (const endpoint_url of options.existing ?? []) yield { id: 'wh-old', endpoint_url };
      },
      async create(params) {
        calls.create += 1;
        created.push(params);
        if (options.fail) throw options.fail;
        return { data: { id: 'wh-new', endpoint_url: params.endpoint_url, signing_secret: SECRET } };
      },
    },
  };
  return { client, calls, created };
}

function harness(extra: { existing?: string[]; fail?: unknown } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'setup-test-'));
  const envFile = join(dir, '.env');
  const out: string[] = [];
  const err: string[] = [];
  const { client, calls, created } = fakeClient(extra);
  const go = (argv: string[], onLog?: (line: string) => void, file = envFile) =>
    run(argv, { SENT_DM_API_KEY: KEY }, { createClient: () => client, envFile: file, log: (line) => (onLog?.(line), void out.push(line)), error: (line) => void err.push(line) });
  return { dir, envFile, out, err, calls, created, go };
}

describe('setup:webhook', () => {
  test('an option it does not know is refused before anything is created, so --write-env=true is not taken for no flag', async () => {
    const h = harness();
    assert.equal(await h.go(['webhook', URL_OF_APP, '--write-env=true']), 1);
    assert.match(h.err.join('\n'), /Unknown option: --write-env=true/);
    assert.deepEqual(h.calls, { list: 0, create: 0 });
  });

  test('the secret is in the env file before the first line is printed, with mode 600', async () => {
    const h = harness();
    writeFileSync(h.envFile, 'SENT_DM_API_KEY=abc\n');
    let atFirstLine = '';
    assert.equal(await h.go(['webhook', URL_OF_APP, '--write-env'], () => (atFirstLine ||= readFileSync(h.envFile, 'utf8'))), 0);
    assert.match(atFirstLine, new RegExp(`SENT_DM_WEBHOOK_SECRET=${SECRET}\\n`));
    assert.ok(h.out.join('\n').includes(SECRET));
    assert.equal(statSync(h.envFile).mode & 0o777, 0o600);
  });

  test('a file that cannot be written stops the command before a webhook is created', async () => {
    const h = harness();
    const locked = join(h.dir, 'locked.env');
    writeFileSync(locked, '');
    chmodSync(locked, 0o400);
    const code = await h.go(['webhook', URL_OF_APP, '--write-env'], undefined, locked);
    // A user that can write anything, such as root, passes the check, and the test cannot tell that from a writable file.
    if (process.getuid?.() === 0) return;
    assert.equal(code, 1);
    assert.match(h.err.join('\n'), /cannot be written, so no webhook was created/);
    assert.equal(h.calls.create, 0);
  });

  test('when the file fails after the webhook was created, the secret is still printed and the exit code says it was not saved', async () => {
    const h = harness();
    mkdirSync(h.envFile);
    assert.equal(await h.go(['webhook', URL_OF_APP, '--write-env']), 1);
    assert.ok(h.out.join('\n').includes(SECRET));
    assert.match(h.err.join('\n'), /could not be saved/);
  });

  test('a webhook that exists for the address is never replaced and no second one is created', async () => {
    const h = harness({ existing: [`${URL_OF_APP}/webhooks/sent`] });
    assert.equal(await h.go(['webhook', URL_OF_APP, '--write-env']), 1);
    assert.equal(h.calls.create, 0);
    assert.match(h.err.join('\n'), /already exists/);
    assert.equal(existsSync(h.envFile), false);
  });

  test('the webhook names message.charged, which is opt in, and every other event of its three types, because a filter delivers only what it names', async () => {
    const h = harness();
    assert.equal(await h.go(['webhook', URL_OF_APP]), 0);
    const body = h.created[0];
    assert.deepEqual(body?.event_types, ['message', 'contact', 'templates']);
    const filters = (body?.event_filters ?? {}) as Record<string, string[]>;
    const message = filters.message ?? [];
    for (const name of ['queued', 'routed', 'sent', 'delivered', 'read', 'failed', 'received', 'charged']) assert.ok(message.includes(name), name);
    assert.deepEqual(Object.keys(filters).sort(), ['contact', 'message', 'templates'], 'a type with no filter is not left to a default');
    for (const name of ['opt_in', 'opt_out']) assert.ok((filters.contact ?? []).includes(name), name);
    for (const name of ['pending', 'approved', 'rejected', 'paused', 'disabled', 'deleted']) assert.ok((filters.templates ?? []).includes(name), name);
    assert.ok(Object.values(filters).flat().every((name) => !name.includes('.')), 'bare suffixes, as the docs ask');
  });

  test('a creation that may have reached Sent says to look for the webhook', async () => {
    const h = harness({ fail: new SentDm.APIConnectionError({ message: 'Connection error.' }) });
    assert.equal(await h.go(['webhook', URL_OF_APP]), 1);
    assert.equal(h.calls.create, 1);
    assert.match(h.err.join('\n'), /may have reached Sent/);
  });
});

describe('replaceEnvValue', () => {
  test('adds a line, replaces the line of the key, and drops a stale second line of the same key', () => {
    assert.equal(replaceEnvValue('A=1\n', 'B', '2'), 'A=1\nB=2\n');
    assert.equal(replaceEnvValue('A=1', 'B', '2'), 'A=1\nB=2\n');
    assert.equal(replaceEnvValue('B=old\nA=1\nB=older\n', 'B', 'new'), 'B=new\nA=1\n');
    assert.equal(replaceEnvValue('A=1\r\nB=old\r\n', 'B', 'new'), 'A=1\r\nB=new\r\n');
    assert.equal(replaceEnvValue('BB=keep\n', 'B', '2'), 'BB=keep\nB=2\n');
  });
});
