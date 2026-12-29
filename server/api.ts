import type { ApiErrorBody, PublicConfig, RecipientView } from '../lib/client/types';
import type { Capability, Recipient } from '../src/capability.ts';
import { ApiError, errorMessage, SentApiError } from '../src/errors.ts';
import { clientAddress, HttpError, json, readJson, sameOrigin } from '../src/http.ts';
import { parseDefinition } from '../src/parse.ts';
import { normalizePhone } from '../src/phone.ts';
import { type Sender, ValidationFailed } from '../src/send.ts';
import type { Sent } from '../src/sent.ts';
import type { ChannelMode } from '../src/compose.ts';
import type { Store } from '../src/store.ts';
import { capabilityView, recipientView, stateView, templateRow } from './views';
import { type Config, webhookUrlFor } from './config';
import type { Passphrase } from './passwords';
import { createLimiter, type Limiter } from './rate-limiter';
import type { SessionCodec } from './sessions';

export type Api = (req: Request) => Promise<Response>;

export interface ApiDeps {
  config: Config;
  store: Store;
  sent: Sent;
  sender: Sender;
  sessions: SessionCodec;
  passphrase: Passphrase;
  now: () => number;
}

interface Ctx {
  req: Request;
  url: URL;
  params: Record<string, string>;
  body: Record<string, unknown>;
}

interface Route {
  method: 'GET' | 'POST';
  pattern: string;
  access: 'public' | 'session';
  // The limiter that counts this route, or none.
  limit?: 'sends' | 'reads' | 'writes';
  handle: (ctx: Ctx) => Promise<Response> | Response;
}

const CAPABILITY_TTL_MS = 5_000;
const MAX_VALUES = 20;

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split('/');
  const have = path.split('/');
  if (want.length !== have.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i += 1) {
    const expected = want[i] as string;
    const given = have[i] as string;
    if (expected.startsWith(':')) {
      if (!/^[0-9A-Za-z-]{1,64}$/.test(given)) return null;
      params[expected.slice(1)] = given;
    } else if (expected !== given) return null;
  }
  return params;
}

const MODES: readonly ChannelMode[] = ['auto', 'rcs', 'sms'];
// A missing mode is automatic. A mode that is present and not one of the three is refused: guessing would turn an intended RCS only send into one that falls back to SMS.
function modeOf(value: unknown): ChannelMode {
  if (value === undefined || value === null || value === '') return 'auto';
  if (!MODES.includes(value as ChannelMode)) throw new ApiError(400, `mode must be one of ${MODES.join(', ')}.`, { code: 'invalid_mode' });
  return value as ChannelMode;
}

function valuesOf(input: unknown): Record<string, string> {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'values must be an object of text values.', { code: 'invalid_values' });
  const entries = Object.entries(input);
  if (entries.length > MAX_VALUES) throw new ApiError(400, 'Too many values.', { code: 'invalid_values' });
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (typeof value !== 'string' || value.length > 500 || name.length > 60) throw new ApiError(400, 'A value must be text of 500 characters or fewer.', { code: 'invalid_values' });
    out[name] = value;
  }
  return out;
}

export function publicConfig(config: Config): PublicConfig {
  return {
    brandName: config.brandName,
    sandbox: config.sandbox,
    standIn: config.sentBaseUrl !== '' && !/^https:\/\/api\.sent\.dm\/?$/.test(config.sentBaseUrl),
    webhookUrl: config.publicBaseUrl ? webhookUrlFor(config.publicBaseUrl) : null,
    webhookSecretSet: config.webhookSecrets.length > 0,
    demo: config.demoControls && config.sentBaseUrl !== '',
  };
}

export function createApi(deps: ApiDeps): Api {
  const { config, store, sent, sender, sessions, passphrase, now } = deps;
  const limiters: Record<'login' | 'sends' | 'reads' | 'writes', Limiter> = {
    login: createLimiter(10, 10 * 60_000, now),
    sends: createLimiter(config.sendsPerMinute, 60_000, now),
    // The page reads the state every two seconds, so a read limit has to leave room for a few open tabs behind one address.
    reads: createLimiter(300, 60_000, now),
    writes: createLimiter(60, 60_000, now),
  };
  let cached: { at: number; capability: Capability; error: string | null } | null = null;

  async function capability(force: boolean): Promise<{ capability: Capability; checkedAt: Date; error: string | null }> {
    if (!force && cached && now() - cached.at < CAPABILITY_TTL_MS) return { capability: cached.capability, checkedAt: new Date(cached.at), error: cached.error };
    try {
      const fresh = await sent.channels();
      cached = { at: now(), capability: fresh, error: null };
    } catch (error) {
      const unknown: Capability = { rcs: { state: 'unknown', status: null, reasonCode: null, reason: null, displayName: null, agentId: null }, sms: { active: 0, total: 0 }, whatsapp: null };
      cached = { at: now(), capability: unknown, error: error instanceof SentApiError ? error.message : errorMessage(error) };
    }
    return { capability: cached.capability, checkedAt: new Date(cached.at), error: cached.error };
  }

  const routes: Route[] = [
    { method: 'GET', pattern: '/api/config', access: 'public', handle: () => json(publicConfig(config)) },

    {
      method: 'POST',
      pattern: '/api/session/login',
      access: 'public',
      async handle({ req, body }) {
        const key = clientAddress(req, config.trustProxy);
        if (limiters.login.blocked(key)) return json({ error: 'Too many attempts. Wait ten minutes and try again.', code: 'rate_limited' } satisfies ApiErrorBody, 429, { 'retry-after': '600' });
        const attempt = typeof body.passphrase === 'string' ? body.passphrase.slice(0, 200) : '';
        limiters.login.hit(key);
        if (!(await passphrase.matches(attempt))) return json({ error: 'That passphrase is not right.', code: 'invalid_credentials' } satisfies ApiErrorBody, 401);
        limiters.login.reset(key);
        return json({ ok: true }, 200, { 'set-cookie': sessions.issue(req, now()) });
      },
    },
    { method: 'POST', pattern: '/api/session/logout', access: 'public', handle: ({ req }) => json({ ok: true }, 200, { 'set-cookie': sessions.clear(req) }) },
    { method: 'GET', pattern: '/api/session', access: 'public', handle: ({ req }) => json({ signedIn: sessions.valid(req.headers.get('cookie'), now()) }) },

    {
      method: 'GET',
      pattern: '/api/channels',
      access: 'session',
      limit: 'reads',
      async handle({ url }) {
        const { capability: found, checkedAt, error } = await capability(url.searchParams.get('refresh') === '1');
        return json({ ...capabilityView(found, checkedAt), error });
      },
    },

    {
      method: 'GET',
      pattern: '/api/recipient',
      access: 'session',
      limit: 'reads',
      async handle({ url }) {
        const phone = normalizePhone(url.searchParams.get('phone'));
        if (!phone) throw new ApiError(400, 'Enter the number in international format, such as +12125550142.', { code: 'invalid_phone' });
        const mode = modeOf(url.searchParams.get('mode'));
        const [{ capability: found }, contact, local] = await Promise.all([capability(false), sent.contact(phone), store.getOptOut(phone)]);
        // Sent's opt out flag and this app's own list both count: an opt out that arrived as a webhook may not be in the contact yet.
        const recipient: Recipient = { ...contact, optOut: contact.optOut || local?.optedOut === true };
        return json(recipientView(phone, recipient, found, mode) satisfies RecipientView);
      },
    },

    { method: 'GET', pattern: '/api/state', access: 'session', limit: 'reads', handle: async () => json(await stateView(store)) },

    {
      method: 'POST',
      pattern: '/api/templates',
      access: 'session',
      limit: 'writes',
      async handle({ body }) {
        const record = await sender.publish(parseDefinition(body.definition));
        return json(templateRow(record), 201);
      },
    },
    {
      method: 'POST',
      pattern: '/api/templates/:id/refresh',
      access: 'session',
      limit: 'writes',
      async handle({ params }) {
        return json(templateRow(await sender.refreshTemplate(params.id as string)));
      },
    },

    {
      method: 'POST',
      pattern: '/api/sends',
      access: 'session',
      limit: 'sends',
      async handle({ body }) {
        const send = await sender.send({
          requestId: typeof body.requestId === 'string' ? body.requestId : '',
          templateId: typeof body.templateId === 'string' ? body.templateId : '',
          to: typeof body.to === 'string' ? body.to : '',
          mode: modeOf(body.mode),
          values: valuesOf(body.values),
        });
        return json({ sendId: send.id, state: send.state, retryable: send.retryable, error: send.error, errorCode: send.errorCode, simulated: send.simulated });
      },
    },
    {
      method: 'POST',
      pattern: '/api/sends/:id/retry',
      access: 'session',
      limit: 'sends',
      async handle({ params }) {
        const send = await sender.retry(params.id as string);
        return json({ sendId: send.id, state: send.state, retryable: send.retryable, error: send.error, errorCode: send.errorCode, simulated: send.simulated });
      },
    },
    {
      method: 'POST',
      pattern: '/api/messages/:id/refresh',
      access: 'session',
      limit: 'writes',
      async handle({ params }) {
        const message = await sender.reconcile(params.id as string);
        return json({ id: message.id, status: message.status, channel: message.channel });
      },
    },
    ...(config.demoControls && config.sentBaseUrl !== '' ? demoRoutes(config.sentBaseUrl) : []),
  ];

  return async (req) => {
    const url = new URL(req.url);
    let found: { route: Route; params: Record<string, string> } | null = null;
    let pathMatched = false;
    for (const route of routes) {
      const params = matchPath(route.pattern, url.pathname);
      if (!params) continue;
      pathMatched = true;
      if (route.method === req.method) {
        found = { route, params };
        break;
      }
    }
    if (!found) return pathMatched ? json({ error: 'That method is not allowed here.' } satisfies ApiErrorBody, 405) : json({ error: 'Not found.' } satisfies ApiErrorBody, 404);

    try {
      // A request that changes state has to come from this site. The session cookie is SameSite=Lax as well.
      if (!sameOrigin(req, config.trustProxy)) return json({ error: 'The request came from another site.', code: 'bad_origin' } satisfies ApiErrorBody, 403);
      const { route, params } = found;
      if (route.access === 'session' && !sessions.valid(req.headers.get('cookie'), now())) return json({ error: 'Sign in first.', code: 'signed_out' } satisfies ApiErrorBody, 401);
      if (route.limit && !limiters[route.limit].hit(`${route.limit}:${clientAddress(req, config.trustProxy)}`)) {
        return json({ error: 'Too many requests. Try again in a minute.', code: 'rate_limited' } satisfies ApiErrorBody, 429, { 'retry-after': '60' });
      }
      let body: Record<string, unknown> = {};
      if (route.method === 'POST') {
        if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return json({ error: 'Send JSON.', code: 'unsupported_media_type' } satisfies ApiErrorBody, 415);
        body = await readJson(req);
      }
      return await route.handle({ req, url, params, body });
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message } satisfies ApiErrorBody, error.status);
      if (error instanceof ValidationFailed) return json({ error: error.message, code: error.details.code, issues: error.issues } satisfies ApiErrorBody, error.status);
      if (error instanceof ApiError) return json({ error: error.message, ...(error.details.code && { code: error.details.code }), ...(error.details.fix && { fix: error.details.fix }) } satisfies ApiErrorBody, error.status);
      if (error instanceof SentApiError) return json({ error: error.message, ...(error.code && { code: error.code }), ...(error.fix() && { fix: error.fix() as string }) } satisfies ApiErrorBody, error.status === 0 ? 503 : 502);
      console.error(errorMessage(error));
      return json({ error: 'The server could not handle the request.' } satisfies ApiErrorBody, 500);
    }
  };
}

// The controls of the offline mock, for the developer tools of the console. They exist only when DEMO_CONTROLS is true and SENT_BASE_URL names the
// mock, and each one forwards a few checked fields to the mock's own /__mock routes.
function demoRoutes(base: string): Route[] {
  const forward = async (path: string, body: Record<string, unknown>): Promise<Response> => {
    const answer = await fetch(`${base.replace(/\/+$/, '')}/__mock/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    return json(await answer.json().catch(() => ({})), answer.status === 200 ? 200 : 502);
  };
  return [
    {
      method: 'POST',
      pattern: '/api/demo/mode',
      access: 'session',
      limit: 'writes',
      handle({ body }) {
        if (body.rcs !== 'capable' && body.rcs !== 'unavailable') throw new ApiError(400, 'rcs must be capable or unavailable.', { code: 'invalid_mode' });
        return forward('mode', { rcs: body.rcs });
      },
    },
    { method: 'POST', pattern: '/api/demo/reroute', access: 'session', limit: 'writes', handle: () => forward('reroute', { times: 1 }) },
    {
      method: 'POST',
      pattern: '/api/demo/inbound',
      access: 'session',
      limit: 'writes',
      handle({ body }) {
        const from = normalizePhone(body.from);
        if (!from) throw new ApiError(400, 'from must be an international number.', { code: 'invalid_phone' });
        if (typeof body.text !== 'string' || body.text.length > 500) throw new ApiError(400, 'text must be text of 500 characters or fewer.', { code: 'invalid_text' });
        return forward('inbound', { from, text: body.text, channel: body.channel === 'sms' ? 'sms' : 'rcs' });
      },
    },
  ];
}
