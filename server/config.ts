const PLACEHOLDER_PREFIX = 'change-me';

export interface Config {
  port: number;
  sentApiKey: string;
  // Every signing secret that may sign a webhook. More than one while a secret is being rotated.
  webhookSecrets: string[];
  // How many values of SENT_DM_WEBHOOK_SECRET were left out because they are not signing secrets, such as a placeholder.
  ignoredWebhookSecrets: number;
  sandbox: boolean;
  // Another API address, such as the offline mock. Empty means the real API.
  sentBaseUrl: string;
  // The developer tools of the console, which drive the offline mock. Only with SENT_BASE_URL set.
  demoControls: boolean;
  // Sends the console accepts from one address in a minute.
  sendsPerMinute: number;
  // When set, every read and send is made as this sender profile (the x-profile-id header) and only its events are applied.
  profileId: string;
  consolePassword: string;
  sessionSecret: string;
  brandName: string;
  databasePath: string;
  databaseUrl: string;
  databasePoolMax: number;
  // The number of reverse proxies in front of the app, or false for none.
  trustProxy: false | number;
  publicBaseUrl: string;
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('\n'));
  }
}

export const VERCEL_DATABASE_MESSAGE =
  'Cannot start: Vercel does not keep files between requests, so set DATABASE_URL to a Postgres database, for example one from the Vercel Storage tab.';

const MAX_NAME = 60;
const MAX_PASSPHRASE = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// What Sent shows as a signing secret: `whsec_` and base64 text of at least 16 bytes. A shorter or other value would be a key that is empty or guessed.
const SIGNING_SECRET = /^(?:whsec_)?[A-Za-z0-9+/]{22,}={0,2}$/;

// Problems that do not stop the app but are worth showing at startup.
export function configWarnings(config: Pick<Config, 'webhookSecrets' | 'ignoredWebhookSecrets' | 'consolePassword' | 'publicBaseUrl'>): string[] {
  const warnings: string[] = [];
  if (config.ignoredWebhookSecrets > 0) warnings.push('SENT_DM_WEBHOOK_SECRET holds a value that is not a signing secret from Sent (whsec_ and at least 22 letters, digits, + or /), so it is ignored.');
  if (config.webhookSecrets.length === 0) warnings.push('SENT_DM_WEBHOOK_SECRET is not set, so webhooks are rejected with 503 until it is. Statuses and replies arrive through webhooks.');
  if (!config.publicBaseUrl) warnings.push('PUBLIC_BASE_URL is not set, so the page cannot show the webhook address that Sent should post to.');
  if (config.consolePassword.length < 12) warnings.push('CONSOLE_PASSWORD is shorter than 12 characters. A longer passphrase is safer.');
  return warnings;
}

const PUBLIC_BASE_URL_HINT =
  'PUBLIC_BASE_URL must be an https:// address such as https://cards.example.com, without credentials, query or fragment. http:// is accepted only for localhost';

const WEBHOOK_PATH = '/webhooks/sent';

function parsePublicBaseUrl(raw: string | undefined, problems: string[]): string {
  if (raw === undefined) return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    problems.push(PUBLIC_BASE_URL_HINT);
    return '';
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const schemeOk = url.protocol === 'https:' || (url.protocol === 'http:' && local);
  if (!schemeOk || url.username || url.password || url.search || url.hash) {
    problems.push(PUBLIC_BASE_URL_HINT);
    return '';
  }
  const path = url.pathname.replace(/\/+$/, '');
  const base = path.endsWith(WEBHOOK_PATH) ? path.slice(0, -WEBHOOK_PATH.length) : path;
  return `${url.origin}${base}`;
}

export const webhookUrlFor = (publicBaseUrl: string): string => `${publicBaseUrl}${WEBHOOK_PATH}`;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const value = (name: string) => env[name]?.trim() || undefined;

  const required = (name: string, hint: string) => {
    const found = value(name) ?? '';
    if (!found) problems.push(`${name} is not set. ${hint}`);
    return found;
  };

  const integer = (name: string, fallback: number, min: number, max: number) => {
    const raw = value(name);
    if (raw === undefined) return fallback;
    const parsed = Number(raw);
    if (!/^\d+$/.test(raw) || parsed < min || parsed > max) {
      problems.push(`${name} must be a whole number between ${min} and ${max}, got "${raw}"`);
      return fallback;
    }
    return parsed;
  };

  const sentApiKey = required('SENT_DM_API_KEY', 'Create an organization key at https://app.sent.dm/dashboard/api-keys');
  const consolePassword = required('CONSOLE_PASSWORD', 'It is the passphrase for the console, at least 10 characters');
  if (consolePassword && consolePassword.length < 10) problems.push('CONSOLE_PASSWORD must be at least 10 characters');
  if (consolePassword.length > MAX_PASSPHRASE) problems.push(`CONSOLE_PASSWORD must be ${MAX_PASSPHRASE} characters or fewer, because the sign in form sends no more than that`);
  if (consolePassword.toLowerCase().startsWith(PLACEHOLDER_PREFIX)) problems.push('CONSOLE_PASSWORD is still the example value from .env.example. Choose your own passphrase');

  const sessionSecret = required('SESSION_SECRET', 'Generate one with: openssl rand -base64 48');
  if (sessionSecret && sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters, for example the output of: openssl rand -base64 48');
  if (sessionSecret.toLowerCase().startsWith(PLACEHOLDER_PREFIX)) problems.push('SESSION_SECRET is still the example value from .env.example. Generate one with: openssl rand -base64 48');

  const profileId = value('SENT_PROFILE_ID') ?? '';
  if (profileId && !UUID.test(profileId)) problems.push('SENT_PROFILE_ID must be the id (a UUID) of a sender profile of your organization');

  const brandName = value('BRAND_NAME') ?? 'Harbor Coffee Roasters';
  if (brandName.length > MAX_NAME) problems.push(`BRAND_NAME must be ${MAX_NAME} characters or fewer`);

  const sentBaseUrl = value('SENT_BASE_URL') ?? '';
  if (sentBaseUrl && !/^https?:\/\//.test(sentBaseUrl)) problems.push('SENT_BASE_URL must start with http:// or https://');
  const flag = (name: string): boolean => {
    const raw = value(name);
    if (raw === undefined) return false;
    if (['true', '1', 'yes', 'on'].includes(raw.toLowerCase())) return true;
    if (!['false', '0', 'no', 'off'].includes(raw.toLowerCase())) problems.push(`${name} must be true or false, got "${raw}"`);
    return false;
  };
  const demoControls = flag('DEMO_CONTROLS');
  const sandbox = flag('SENT_SANDBOX');
  if (demoControls && !sentBaseUrl) problems.push('DEMO_CONTROLS=true drives the offline mock, so SENT_BASE_URL has to name it');
  const sendsPerMinute = integer('SENDS_PER_MINUTE', 20, 1, 1000);

  const port = integer('PORT', 3000, 1, 65535);

  const databaseUrl = value('DATABASE_URL') ?? value('POSTGRES_URL') ?? '';
  if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push('DATABASE_URL must be a Postgres connection string that starts with postgres:// or postgresql://');
  if (env.VERCEL && !databaseUrl) problems.push(VERCEL_DATABASE_MESSAGE);

  // Vercel gives the production domain of the project and Render the onrender.com address of the service. A setting of PUBLIC_BASE_URL wins over
  // both, which is how a custom domain is used.
  const vercelAddress = value('VERCEL_PROJECT_PRODUCTION_URL');
  const hostAddress = vercelAddress ? `https://${vercelAddress}` : value('RENDER_EXTERNAL_URL');
  const publicBaseUrl = parsePublicBaseUrl(value('PUBLIC_BASE_URL') ?? hostAddress, problems);
  const databasePoolMax = integer('DATABASE_POOL_MAX', env.VERCEL ? 3 : 5, 1, 50);

  // Behind Vercel the address is the one Vercel wrote into X-Forwarded-For. Without a count every visitor would share one rate limit, and eleven wrong
  // passphrases from anyone would lock the owner out.
  const proxy = value('TRUST_PROXY') ?? '';
  let trustProxy: false | number = proxy === '' && env.VERCEL ? 1 : false;
  if (proxy !== '' && proxy.toLowerCase() !== 'false') {
    if (/^\d+$/.test(proxy)) trustProxy = Number(proxy) > 0 ? Number(proxy) : false;
    else problems.push(`TRUST_PROXY must be the number of reverse proxies in front of the app (1 or more), or empty for none, got "${proxy}"`);
  }

  const listed = (value('SENT_DM_WEBHOOK_SECRET') ?? '')
    .split(',')
    .map((secret) => secret.trim())
    .filter((secret) => secret !== '');
  const webhookSecrets = listed.filter((secret) => SIGNING_SECRET.test(secret));

  if (problems.length > 0) throw new ConfigError(problems);

  return {
    port,
    sentApiKey,
    webhookSecrets,
    ignoredWebhookSecrets: listed.length - webhookSecrets.length,
    sandbox,
    sentBaseUrl,
    demoControls,
    sendsPerMinute,
    profileId: profileId.toLowerCase(),
    consolePassword,
    sessionSecret,
    brandName,
    databasePath: value('DATABASE_PATH') ?? './data/rcs-cards.db',
    databaseUrl,
    databasePoolMax,
    trustProxy,
    publicBaseUrl,
  };
}
