import { accessSync, constants, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import SentDm from '@sentdm/sentdm';
import { setEnvValue } from './env-file';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export const WEBHOOK_PATH = '/webhooks/sent';
export const WEBHOOK_NAME = 'RCS rich cards';
// Messages carry the statuses and the replies, contacts carry the opt outs, and templates carry the review of each channel.
export const EVENT_TYPES = ['message', 'contact', 'templates'];
// `message.charged` carries the price and is opt in: a webhook that subscribes to `message` with no filter never receives it (https://docs.sent.dm/start/webhooks/event-types).
// Naming a filter delivers only the sub-types named, so every sub-type of the three types is named, `charged` among them, and none is left to what Sent does with a
// type that has no filter. The names are the bare suffixes of the docs' lists of sub-type filters.
export const MESSAGE_EVENTS = ['queued', 'routed', 'sent', 'delivered', 'read', 'failed', 'scheduled', 'cancelled', 'filtered', 'blocked', 'received', 'charged'];
export const CONTACT_EVENTS = ['opt_in', 'opt_out', 'help', 'custom_keyword'];
export const TEMPLATE_EVENTS = ['pending', 'approved', 'rejected', 'paused', 'disabled', 'deleted', 'category_updated', 'quality_updated'];
export const EVENT_FILTERS = { message: MESSAGE_EVENTS, contact: CONTACT_EVENTS, templates: TEMPLATE_EVENTS };

type WebhookCreateParams = Parameters<SentDm['webhooks']['create']>[0];
interface WebhookRecord {
  id?: string;
  endpoint_url?: string;
  signing_secret?: string | null;
}

export interface WebhookClient {
  webhooks: {
    create(params: WebhookCreateParams): PromiseLike<{ data?: WebhookRecord | null }>;
    list(): AsyncIterable<WebhookRecord>;
  };
}

export class SetupError extends Error {}

export interface Registration {
  id: string;
  endpointUrl: string;
  signingSecret: string;
}

const LOCAL_HOSTS: Record<string, true> = { localhost: true, '127.0.0.1': true, '[::1]': true };

export function webhookEndpoint(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new SetupError(`"${input}" is not a valid URL. Use the public address of this app, for example https://cards.example.com`);
  }
  const local = LOCAL_HOSTS[url.hostname] === true;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new SetupError('The webhook URL must start with https://. Plain http is accepted only for localhost.');
  }
  if (url.username || url.password) throw new SetupError('The webhook URL must not contain credentials.');
  if (url.search || url.hash) throw new SetupError('Give the base address only, without a query string or fragment.');
  const base = url.pathname.replace(/\/+$/, '').replace(new RegExp(`${WEBHOOK_PATH}$`), '');
  return `${url.origin}${base}${WEBHOOK_PATH}`;
}

// Sent shows a signing secret only when a webhook is created, so an existing webhook for the address is never replaced here: its secret could not be
// read again and a second one would deliver every event twice.
export async function registerWebhook(client: WebhookClient, publicUrl: string, options: { inheritable?: boolean } = {}): Promise<Registration> {
  const endpointUrl = webhookEndpoint(publicUrl);

  for await (const webhook of client.webhooks.list()) {
    if (webhook.endpoint_url === endpointUrl) {
      throw new SetupError(
        `A webhook for ${endpointUrl} already exists${webhook.id ? ` (${webhook.id})` : ''}, so no second one was created. ` +
          'Sent shows a signing secret only when a webhook is created. Delete the old webhook in the Sent dashboard and run this command again, or rotate its secret there.',
      );
    }
  }

  let response: { data?: WebhookRecord | null };
  try {
    response = await client.webhooks.create({
      display_name: WEBHOOK_NAME,
      endpoint_url: endpointUrl,
      event_types: EVENT_TYPES,
      event_filters: EVENT_FILTERS,
      ...(options.inheritable ? { is_inheritable: true } : {}),
    });
  } catch (err) {
    const status = err instanceof SentDm.APIError ? err.status : undefined;
    // No answer, or a server error: the webhook may exist. Its secret was never shown, so it has to be deleted and made again.
    if (err instanceof SentDm.APIError && (status === undefined || status >= 500)) {
      throw new SetupError(`${err.message} The request may have reached Sent. Run this command again: if the webhook exists it says so, and then it has to be deleted in the Sent dashboard, because its secret was not shown.`);
    }
    throw err;
  }
  const created = response.data;
  if (!created?.id || !created.signing_secret) throw new SetupError('Sent created the webhook but did not return a signing secret. Delete it in the Sent dashboard and run this command again.');
  return { id: created.id, endpointUrl: created.endpoint_url ?? endpointUrl, signingSecret: created.signing_secret };
}

export interface Args {
  command: string | undefined;
  url: string | undefined;
  writeEnv: boolean;
  inheritable: boolean;
}

const FLAGS = ['--write-env', '--inheritable'];

export function parseArgs(argv: string[]): Args & { unknown: string[] } {
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  return {
    command: positional[0],
    url: positional[1],
    writeEnv: argv.includes('--write-env'),
    inheritable: argv.includes('--inheritable'),
    unknown: argv.filter((arg) => arg.startsWith('--') && !FLAGS.includes(arg)),
  };
}

// With --write-env the file has to be writable before the webhook is created, because Sent shows the signing secret once and a webhook whose secret was lost
// has to be deleted and made again.
function checkWritable(file: string): void {
  accessSync(existsSync(file) ? file : dirname(file), constants.W_OK);
}

export const USAGE = `Usage:
  npm run setup:webhook -- <public-url> [--write-env] [--inheritable]

  <public-url>   The public address of this app, for example https://cards.example.com
  --write-env    Also save the signing secret to .env as SENT_DM_WEBHOOK_SECRET
  --inheritable  Also deliver the events of every sender profile of the organization to this webhook

The webhook posts message, contact and template events to <public-url>/webhooks/sent. When a webhook for that address
already exists nothing is created: Sent shows the signing secret only once, at creation.`;

export interface RunDeps {
  createClient?: (apiKey: string) => WebhookClient;
  log?: (line: string) => void;
  error?: (line: string) => void;
  envFile?: string;
}

export async function run(argv: string[], env: Record<string, string | undefined>, deps: RunDeps = {}): Promise<number> {
  const log = deps.log ?? console.log;
  const error = deps.error ?? console.error;
  // The SDK retries a failed request by itself, and a retried creation can make a second webhook, so it retries nothing here.
  const createClient = deps.createClient ?? ((apiKey: string) => new SentDm({ apiKey, maxRetries: 0 }) as unknown as WebhookClient);
  // npm passes the command word "webhook" first; the address is the first argument that is not a flag.
  const args = parseArgs(argv);
  const url = args.command === 'webhook' ? args.url : args.command;

  if (args.unknown.length > 0) {
    error(`Unknown option: ${args.unknown.join(' ')}\n\n${USAGE}`);
    return 1;
  }
  if (!url) {
    error(USAGE);
    return 1;
  }
  const apiKey = env.SENT_DM_API_KEY;
  if (!apiKey) {
    error('SENT_DM_API_KEY is not set. Add the organization key to .env first.');
    return 1;
  }

  const envFile = deps.envFile ?? join(ROOT, '.env');
  try {
    if (args.writeEnv) {
      try {
        checkWritable(envFile);
      } catch {
        throw new SetupError(`${envFile} cannot be written, so no webhook was created. Make it writable or run this command without --write-env and copy the secret by hand.`);
      }
    }
    const result = await registerWebhook(createClient(apiKey), url, { inheritable: args.inheritable });
    // The secret is saved before anything else is done with it, and printed whatever happens to the file.
    let saved = false;
    let saveError = '';
    if (args.writeEnv) {
      try {
        setEnvValue(envFile, 'SENT_DM_WEBHOOK_SECRET', result.signingSecret);
        saved = true;
      } catch (err) {
        saveError = err instanceof Error ? err.message : String(err);
      }
    }
    log(`Webhook registered: ${result.endpointUrl}`);
    log(`It receives message, contact and template events for the organization${args.inheritable ? ' and for every sender profile' : ''}.`);
    if (saved) log('The signing secret was saved to .env as SENT_DM_WEBHOOK_SECRET.');
    if (saveError) error(`The signing secret could not be saved to ${envFile}: ${saveError}. Copy it from below, because Sent does not show it again.`);
    log('');
    log('Signing secret (shown once, Sent does not show it again):');
    log(`  ${result.signingSecret}`);
    log('');
    log('Put it in .env, or in your host settings, as:');
    log('  SENT_DM_WEBHOOK_SECRET=<the secret above>');
    log('Then restart the app. Without it, POST /webhooks/sent answers 503.');
    return saveError ? 1 : 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    error(message.split(apiKey).join('[redacted]'));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await run(process.argv.slice(2), process.env));
}
