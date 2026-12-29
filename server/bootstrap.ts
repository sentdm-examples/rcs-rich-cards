import SentDm from '@sentdm/sentdm';
import { errorMessage } from '../src/errors.ts';
import { createSender, readMissingPrice, type Sender } from '../src/send.ts';
import { createSent, type Sent } from '../src/sent.ts';
import type { Store } from '../src/store.ts';
import { createAccountId, createWebhook } from '../src/webhook.ts';
import { type Api, createApi } from './api';
import { type Config, ConfigError, configWarnings, loadConfig, VERCEL_DATABASE_MESSAGE } from './config';
import { openStore } from './open-store';
import { createPassphrase } from './passwords';
import { createSessionCodec, type SessionCodec } from './sessions';

// A request to Sent waits at most this long. The SDK retries nothing: the sender owns the retries, so that a retry always reuses the key and the
// bytes of the first try (https://docs.sent.dm/start/guides/message-best-practices#make-critical-sends-idempotent).
export const SENT_TIMEOUT_MS = 15_000;

export class StartupError extends Error {}

export interface Runtime {
  config: Config;
  store: Store;
  sent: Sent;
  sender: Sender;
  sessions: SessionCodec;
  api: Api;
  webhook: (req: Request) => Promise<Response>;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  try {
    return loadConfig(env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const problems = error.problems.map((problem) => `  - ${problem}`).join('\n');
    throw new StartupError(`Cannot start, fix the configuration:\n${problems}\n\nSee .env.example for every setting.`);
  }
}

export function startupNotices(config: Config): string[] {
  const notices = configWarnings(config).map((warning) => `Warning: ${warning}`);
  if (config.sandbox) notices.push('Sandbox mode is on: sends are checked by Sent and nothing is delivered. Set SENT_SANDBOX=false to send real messages.');
  return notices;
}

export async function createRuntime(env: NodeJS.ProcessEnv = process.env): Promise<Runtime> {
  const config = readConfig(env);
  if (env.VERCEL && !config.databaseUrl) throw new StartupError(VERCEL_DATABASE_MESSAGE);

  let store: Store;
  try {
    store = await openStore(config);
  } catch (error) {
    const target = config.databaseUrl ? 'DATABASE_URL' : config.databasePath;
    throw new StartupError(`Cannot open the database at ${target}: ${errorMessage(error)}. Check the setting and that the database is reachable and writable.`);
  }
  for (const notice of startupNotices(config)) console.warn(notice);

  const client = new SentDm({ apiKey: config.sentApiKey, ...(config.sentBaseUrl && { baseURL: config.sentBaseUrl }), timeout: SENT_TIMEOUT_MS, maxRetries: 0 });
  const sent = createSent(client, config.profileId ? { profileId: config.profileId } : {});
  const sender = createSender({ sent, store, sandbox: config.sandbox });
  const sessions = createSessionCodec(config.sessionSecret);
  const passphrase = await createPassphrase(config.consolePassword);
  const now = Date.now;
  return {
    config,
    store,
    sent,
    sender,
    sessions,
    api: createApi({ config, store, sent, sender, sessions, passphrase, now }),
    webhook: createWebhook({ store, accountId: createAccountId(() => sent.me(), config.profileId), secrets: () => config.webhookSecrets, now, afterApplied: readMissingPrice(store, sender) }),
  };
}
