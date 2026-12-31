import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type Config, ConfigError, configWarnings, loadConfig, VERCEL_DATABASE_MESSAGE, webhookUrlFor } from '../server/config';
import { CONSOLE_PASSWORD, fakeSecret, SESSION_SECRET } from './helpers';

const VALID: NodeJS.ProcessEnv = { SENT_DM_API_KEY: 'a-test-key-for-the-config-tests', CONSOLE_PASSWORD, SESSION_SECRET };

const load = (extra: NodeJS.ProcessEnv = {}, base: NodeJS.ProcessEnv = VALID): Config => loadConfig({ ...base, ...extra });

function problemsOf(extra: NodeJS.ProcessEnv = {}, base: NodeJS.ProcessEnv = VALID): string[] {
  try {
    loadConfig({ ...base, ...extra });
  } catch (error) {
    assert.ok(error instanceof ConfigError, `expected a ConfigError, got ${String(error)}`);
    return error.problems;
  }
  return [];
}

const mentions = (problems: string[], text: string | RegExp) => problems.some((problem) => (typeof text === 'string' ? problem.includes(text) : text.test(problem)));

describe('defaults', () => {
  test('a minimal environment loads with the documented defaults', () => {
    assert.deepEqual(load(), {
      port: 3000,
      sentApiKey: 'a-test-key-for-the-config-tests',
      webhookSecrets: [],
      ignoredWebhookSecrets: 0,
      sandbox: false,
      sentBaseUrl: '',
      demoControls: false,
      sendsPerMinute: 20,
      profileId: '',
      consolePassword: CONSOLE_PASSWORD,
      sessionSecret: SESSION_SECRET,
      brandName: 'Harbor Coffee Roasters',
      databasePath: './data/rcs-cards.db',
      databaseUrl: '',
      databasePoolMax: 5,
      trustProxy: false,
      publicBaseUrl: '',
    });
  });

  test('values are trimmed and an empty value is the same as an unset one', () => {
    const config = load({ SENT_DM_API_KEY: '  spaced-key  ', BRAND_NAME: '   ', PORT: '', SENT_BASE_URL: ' ', DATABASE_PATH: '' });
    assert.equal(config.sentApiKey, 'spaced-key');
    assert.equal(config.brandName, 'Harbor Coffee Roasters');
    assert.equal(config.port, 3000);
    assert.equal(config.sentBaseUrl, '');
    assert.equal(config.databasePath, './data/rcs-cards.db');
  });

  test('settings that are given are used', () => {
    const config = load({ PORT: '8080', BRAND_NAME: 'Harbor Test', DATABASE_PATH: '/tmp/cards.db', SENT_BASE_URL: 'http://127.0.0.1:4010', SENT_SANDBOX: 'true' });
    assert.equal(config.port, 8080);
    assert.equal(config.brandName, 'Harbor Test');
    assert.equal(config.databasePath, '/tmp/cards.db');
    assert.equal(config.sentBaseUrl, 'http://127.0.0.1:4010');
    assert.equal(config.sandbox, true);
  });

  test('DEMO_CONTROLS drives the offline mock, so it needs SENT_BASE_URL', () => {
    assert.ok(mentions(problemsOf({ DEMO_CONTROLS: 'true' }), 'DEMO_CONTROLS=true drives the offline mock'));
    assert.equal(load({ DEMO_CONTROLS: 'true', SENT_BASE_URL: 'http://127.0.0.1:4010' }).demoControls, true);
    for (const off of ['false', 'FALSE', '0', 'no', 'off']) assert.equal(load({ DEMO_CONTROLS: off }).demoControls, false, off);
    assert.equal(load({ DEMO_CONTROLS: 'TRUE', SENT_BASE_URL: 'http://127.0.0.1:4010' }).demoControls, true);
    assert.ok(mentions(problemsOf({ DEMO_CONTROLS: 'maybe' }), 'DEMO_CONTROLS must be true or false, got "maybe"'));
  });

  test('the sandbox follows true or false in any case, and any other word is refused, because a misspelled word must not mean live sends', () => {
    for (const on of ['true', 'TRUE', 'True', '1', 'yes', 'on']) assert.equal(load({ SENT_SANDBOX: on }).sandbox, true, on);
    for (const off of ['false', 'False', '0', 'no', 'off', '', undefined]) assert.equal(load({ SENT_SANDBOX: off }).sandbox, false, String(off));
    for (const wrong of ['ture', 'enabled', 'tru', '2']) assert.ok(mentions(problemsOf({ SENT_SANDBOX: wrong }), `SENT_SANDBOX must be true or false, got "${wrong}"`), wrong);
  });
});

describe('required settings', () => {
  test('a missing key', () => {
    const problems = problemsOf({ SENT_DM_API_KEY: undefined });
    assert.equal(problems.length, 1);
    assert.match(problems[0] as string, /^SENT_DM_API_KEY is not set\./);
    assert.match(problems[0] as string, /api-keys/);
  });

  test('a blank key is missing', () => {
    assert.ok(mentions(problemsOf({ SENT_DM_API_KEY: '   ' }), 'SENT_DM_API_KEY is not set'));
  });

  test('nothing set lists the three at once, and the error message holds them all', () => {
    let caught: unknown;
    try {
      loadConfig({});
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof ConfigError);
    assert.equal(caught.problems.length, 3);
    for (const name of ['SENT_DM_API_KEY', 'CONSOLE_PASSWORD', 'SESSION_SECRET']) {
      assert.ok(mentions(caught.problems, `${name} is not set`), name);
      assert.ok(caught.message.includes(`${name} is not set`));
    }
    assert.equal(caught.message.split('\n').length, 3);
  });

  test('CONSOLE_PASSWORD of 201 characters is refused, because the sign in cuts the attempt at 200, and 200 is fine', () => {
    assert.ok(mentions(problemsOf({ CONSOLE_PASSWORD: 'x'.repeat(201) }), 'CONSOLE_PASSWORD must be 200 characters or fewer'));
    assert.deepEqual(problemsOf({ CONSOLE_PASSWORD: 'x'.repeat(200) }), []);
  });

  test('CONSOLE_PASSWORD of 9 characters is refused and 10 is fine', () => {
    assert.ok(mentions(problemsOf({ CONSOLE_PASSWORD: 'x'.repeat(9) }), 'CONSOLE_PASSWORD must be at least 10 characters'));
    assert.deepEqual(problemsOf({ CONSOLE_PASSWORD: 'x'.repeat(10) }), []);
  });

  test('CONSOLE_PASSWORD that is still the example value', () => {
    for (const value of ['change-me-please-now', 'CHANGE-ME-too-please', 'change-me']) assert.ok(mentions(problemsOf({ CONSOLE_PASSWORD: value }), /CONSOLE_PASSWORD is still the example value/), value);
  });

  test('SESSION_SECRET of 31 characters is refused and 32 is fine', () => {
    assert.ok(mentions(problemsOf({ SESSION_SECRET: 's'.repeat(31) }), 'SESSION_SECRET must be at least 32 characters'));
    assert.deepEqual(problemsOf({ SESSION_SECRET: 's'.repeat(32) }), []);
  });

  test('SESSION_SECRET that is still the example value', () => {
    assert.ok(mentions(problemsOf({ SESSION_SECRET: 'change-me-with-a-long-random-string-0123456789' }), /SESSION_SECRET is still the example value/));
  });

  test('a short placeholder is reported for both reasons', () => {
    const problems = problemsOf({ SESSION_SECRET: 'change-me' });
    assert.ok(mentions(problems, 'at least 32 characters'));
    assert.ok(mentions(problems, 'still the example value'));
  });
});

describe('other settings that are checked', () => {
  test('SENT_PROFILE_ID has to be a UUID, and is lower cased', () => {
    assert.ok(mentions(problemsOf({ SENT_PROFILE_ID: 'not-a-uuid' }), 'SENT_PROFILE_ID must be the id (a UUID)'));
    assert.ok(mentions(problemsOf({ SENT_PROFILE_ID: '0d6b1f3e-5a2c-4e8b-9c47' }), 'SENT_PROFILE_ID'));
    assert.equal(load({ SENT_PROFILE_ID: '0D6B1F3E-5A2C-4E8B-9C47-3F1A2B6D8E10' }).profileId, '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10');
    assert.equal(load({ SENT_PROFILE_ID: undefined }).profileId, '');
  });

  test('BRAND_NAME of 61 characters is refused and 60 is fine', () => {
    assert.ok(mentions(problemsOf({ BRAND_NAME: 'b'.repeat(61) }), 'BRAND_NAME must be 60 characters or fewer'));
    assert.deepEqual(problemsOf({ BRAND_NAME: 'b'.repeat(60) }), []);
  });

  test('SENT_BASE_URL has to be http or https', () => {
    assert.ok(mentions(problemsOf({ SENT_BASE_URL: 'ftp://example.com' }), 'SENT_BASE_URL must start with http:// or https://'));
    assert.ok(mentions(problemsOf({ SENT_BASE_URL: 'api.sent.dm' }), 'SENT_BASE_URL'));
    assert.deepEqual(problemsOf({ SENT_BASE_URL: 'https://api.sent.dm' }), []);
  });

  test('PORT has to be a whole number from 1 to 65535', () => {
    for (const bad of ['abc', '0', '65536', '-1', '80.5', '1e3', '0x50']) assert.ok(mentions(problemsOf({ PORT: bad }), 'PORT must be a whole number between 1 and 65535'), bad);
    assert.equal(load({ PORT: '65535' }).port, 65535);
    assert.equal(load({ PORT: '1' }).port, 1);
  });

  test('DATABASE_POOL_MAX has to be 1 to 50', () => {
    for (const bad of ['0', '51', 'many']) assert.ok(mentions(problemsOf({ DATABASE_POOL_MAX: bad }), 'DATABASE_POOL_MAX must be a whole number between 1 and 50'), bad);
    assert.equal(load({ DATABASE_POOL_MAX: '50' }).databasePoolMax, 50);
  });
});

describe('PUBLIC_BASE_URL', () => {
  const hint = 'PUBLIC_BASE_URL must be an https:// address';

  test('an https address is kept without a trailing slash', () => {
    assert.equal(load({ PUBLIC_BASE_URL: 'https://cards.example.com' }).publicBaseUrl, 'https://cards.example.com');
    assert.equal(load({ PUBLIC_BASE_URL: 'https://cards.example.com/' }).publicBaseUrl, 'https://cards.example.com');
    assert.equal(load({ PUBLIC_BASE_URL: 'https://cards.example.com/app//' }).publicBaseUrl, 'https://cards.example.com/app');
    assert.equal(load({ PUBLIC_BASE_URL: 'https://CARDS.example.com:8443' }).publicBaseUrl, 'https://cards.example.com:8443');
    assert.equal(load({ PUBLIC_BASE_URL: 'https://cards.example.com/webhooks/sent' }).publicBaseUrl, 'https://cards.example.com');
    assert.equal(load({ PUBLIC_BASE_URL: 'https://cards.example.com/app/webhooks/sent/' }).publicBaseUrl, 'https://cards.example.com/app');
    assert.equal(webhookUrlFor(load({ PUBLIC_BASE_URL: 'https://cards.example.com/webhooks/sent' }).publicBaseUrl), 'https://cards.example.com/webhooks/sent');
  });

  test('http is accepted for localhost only', () => {
    for (const local of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) assert.equal(load({ PUBLIC_BASE_URL: local }).publicBaseUrl, local, local);
    assert.ok(mentions(problemsOf({ PUBLIC_BASE_URL: 'http://cards.example.com' }), hint));
  });

  test('refused: another scheme, credentials, a query, a fragment, and text that is not an address', () => {
    for (const bad of ['ftp://cards.example.com', 'https://user:pass@cards.example.com', 'https://user@cards.example.com', 'https://cards.example.com/?a=1', 'https://cards.example.com/#top', 'cards.example.com', 'not a url', 'javascript:alert(1)']) {
      assert.ok(mentions(problemsOf({ PUBLIC_BASE_URL: bad }), hint), bad);
    }
  });

  test('the webhook address is the base and /webhooks/sent', () => {
    assert.equal(webhookUrlFor(load({ PUBLIC_BASE_URL: 'https://cards.example.com/' }).publicBaseUrl), 'https://cards.example.com/webhooks/sent');
  });

  test('RENDER_EXTERNAL_URL is used when PUBLIC_BASE_URL is not set', () => {
    assert.equal(load({ RENDER_EXTERNAL_URL: 'https://rcs-cards.onrender.com' }).publicBaseUrl, 'https://rcs-cards.onrender.com');
  });

  test('VERCEL_PROJECT_PRODUCTION_URL is a host name, and gets https://', () => {
    assert.equal(load({ VERCEL_PROJECT_PRODUCTION_URL: 'rcs-cards.vercel.app' }, { ...VALID, DATABASE_URL: 'postgres://db.example.com/cards' }).publicBaseUrl, 'https://rcs-cards.vercel.app');
  });

  test('PUBLIC_BASE_URL wins over both, which is how a custom domain is used, and Vercel wins over Render', () => {
    assert.equal(load({ PUBLIC_BASE_URL: 'https://cards.example.com', RENDER_EXTERNAL_URL: 'https://rcs-cards.onrender.com', VERCEL_PROJECT_PRODUCTION_URL: 'rcs-cards.vercel.app' }).publicBaseUrl, 'https://cards.example.com');
    assert.equal(load({ RENDER_EXTERNAL_URL: 'https://rcs-cards.onrender.com', VERCEL_PROJECT_PRODUCTION_URL: 'rcs-cards.vercel.app' }).publicBaseUrl, 'https://rcs-cards.vercel.app');
  });

  test('a bad RENDER_EXTERNAL_URL is reported as a PUBLIC_BASE_URL problem', () => {
    assert.ok(mentions(problemsOf({ RENDER_EXTERNAL_URL: 'http://rcs-cards.onrender.com' }), hint));
  });
});

describe('the database', () => {
  test('DATABASE_URL must be a Postgres connection string', () => {
    for (const bad of ['mysql://db.example.com/cards', 'db.example.com', 'sqlite:///tmp/x.db']) assert.ok(mentions(problemsOf({ DATABASE_URL: bad }), 'DATABASE_URL must be a Postgres connection string'), bad);
    assert.equal(load({ DATABASE_URL: 'postgres://db.example.com/cards' }).databaseUrl, 'postgres://db.example.com/cards');
    assert.equal(load({ DATABASE_URL: 'postgresql://db.example.com/cards' }).databaseUrl, 'postgresql://db.example.com/cards');
  });

  test('POSTGRES_URL is read when DATABASE_URL is not set, and DATABASE_URL wins', () => {
    assert.equal(load({ POSTGRES_URL: 'postgres://vercel.example.com/cards' }).databaseUrl, 'postgres://vercel.example.com/cards');
    assert.equal(load({ POSTGRES_URL: 'postgres://vercel.example.com/cards', DATABASE_URL: 'postgres://own.example.com/cards' }).databaseUrl, 'postgres://own.example.com/cards');
    assert.ok(mentions(problemsOf({ POSTGRES_URL: 'mysql://x/y' }), 'DATABASE_URL must be a Postgres connection string'));
  });

  test('on Vercel there has to be a database, with the message that says what to do', () => {
    const problems = problemsOf({ VERCEL: '1' });
    assert.deepEqual(problems, [VERCEL_DATABASE_MESSAGE]);
    assert.match(VERCEL_DATABASE_MESSAGE, /Vercel does not keep files between requests/);
    assert.deepEqual(problemsOf({ VERCEL: '1', DATABASE_URL: 'postgres://db.example.com/cards' }), []);
    assert.deepEqual(problemsOf({ VERCEL: '1', POSTGRES_URL: 'postgres://db.example.com/cards' }), []);
  });

  test('the pool is 5, and 3 on Vercel, unless it is set', () => {
    assert.equal(load().databasePoolMax, 5);
    assert.equal(load({ VERCEL: '1', DATABASE_URL: 'postgres://db.example.com/cards' }).databasePoolMax, 3);
    assert.equal(load({ VERCEL: '1', DATABASE_URL: 'postgres://db.example.com/cards', DATABASE_POOL_MAX: '10' }).databasePoolMax, 10);
  });
});

describe('webhook secrets', () => {
  const one = fakeSecret('first-signing-secret-0123456789');
  const two = fakeSecret('second-signing-secret-9876543210');
  const three = fakeSecret('third-signing-secret-abcdefghij');

  test('one secret', () => {
    assert.deepEqual(load({ SENT_DM_WEBHOOK_SECRET: one }).webhookSecrets, [one]);
  });

  test('several, split by comma, trimmed, with empty items dropped', () => {
    assert.deepEqual(load({ SENT_DM_WEBHOOK_SECRET: `${one}, ${two} ,, ${three},` }).webhookSecrets, [one, two, three]);
  });

  test('none, empty, or only commas', () => {
    for (const value of [undefined, '', '  ', ',', ' , ,']) assert.deepEqual(load({ SENT_DM_WEBHOOK_SECRET: value }).webhookSecrets, [], String(value));
  });

  test('a value that is not a signing secret is left out and counted, because its key would be empty or guessed', () => {
    for (const weak of ['x', 'whsec_', 'whsec_x', '!!!', 'placeholder', 'change-me', 'pending', 'whsec_short', `${'a'.repeat(21)}`]) {
      const config = load({ SENT_DM_WEBHOOK_SECRET: weak });
      assert.deepEqual(config.webhookSecrets, [], weak);
      assert.equal(config.ignoredWebhookSecrets, 1, weak);
    }
    const mixed = load({ SENT_DM_WEBHOOK_SECRET: `placeholder,${one}` });
    assert.deepEqual(mixed.webhookSecrets, [one]);
    assert.equal(mixed.ignoredWebhookSecrets, 1);
    assert.equal(load({ SENT_DM_WEBHOOK_SECRET: 'a'.repeat(22) }).webhookSecrets.length, 1);
  });
});

describe('TRUST_PROXY', () => {
  test('unset, empty and false are false', () => {
    for (const value of [undefined, '', 'false']) assert.equal(load({ TRUST_PROXY: value }).trustProxy, false, String(value));
  });

  test('a whole number of 1 or more is a number of proxies, and 0 is none', () => {
    assert.equal(load({ TRUST_PROXY: '1' }).trustProxy, 1);
    assert.equal(load({ TRUST_PROXY: '2' }).trustProxy, 2);
    assert.equal(load({ TRUST_PROXY: '0' }).trustProxy, false);
  });

  test('anything else is refused, because the limits would silently count one address for everybody', () => {
    for (const value of ['true', 'TRUE', 'loopback', '10.0.0.0/8', '-1', '1,2', 'abc', '1.5']) assert.ok(mentions(problemsOf({ TRUST_PROXY: value }), `TRUST_PROXY must be the number of reverse proxies`), value);
  });

  test('on Vercel, where the address is written by the host, it is 1 unless it is set', () => {
    const on = { VERCEL: '1', DATABASE_URL: 'postgres://db.example.com/cards' };
    assert.equal(load(on).trustProxy, 1);
    assert.equal(load({ ...on, TRUST_PROXY: '2' }).trustProxy, 2);
    assert.equal(load({ ...on, TRUST_PROXY: 'false' }).trustProxy, false);
  });
});

describe('everything wrong at once', () => {
  test('reports each problem, in the order of the settings', () => {
    const problems = problemsOf({ SENT_DM_API_KEY: undefined, CONSOLE_PASSWORD: 'short', SESSION_SECRET: 'short', SENT_PROFILE_ID: 'x', SENT_BASE_URL: 'x', PORT: 'x', DATABASE_URL: 'x', PUBLIC_BASE_URL: 'x' });
    assert.equal(problems.length, 8);
    assert.match(problems[0] as string, /SENT_DM_API_KEY/);
    assert.match(problems[7] as string, /PUBLIC_BASE_URL/);
  });
});

describe('configWarnings', () => {
  test('a configuration with everything set has none', () => {
    assert.deepEqual(configWarnings({ webhookSecrets: [fakeSecret('x'.repeat(20))], ignoredWebhookSecrets: 0, consolePassword: 'a-long-enough-passphrase', publicBaseUrl: 'https://cards.example.com' }), []);
  });

  test('one for each: no webhook secret, no public address, a short passphrase', () => {
    const warnings = configWarnings({ webhookSecrets: [], ignoredWebhookSecrets: 0, consolePassword: 'elevenchars', publicBaseUrl: '' });
    assert.equal(warnings.length, 3);
    assert.match(warnings[0] as string, /SENT_DM_WEBHOOK_SECRET is not set, so webhooks are rejected with 503/);
    assert.match(warnings[1] as string, /PUBLIC_BASE_URL is not set/);
    assert.match(warnings[2] as string, /shorter than 12 characters/);
  });

  test('a value of SENT_DM_WEBHOOK_SECRET that was left out is named', () => {
    const warnings = configWarnings({ webhookSecrets: [], ignoredWebhookSecrets: 1, consolePassword: 'a-long-enough-passphrase', publicBaseUrl: 'https://cards.example.com' });
    assert.match(warnings[0] as string, /is not a signing secret from Sent/);
  });
});
