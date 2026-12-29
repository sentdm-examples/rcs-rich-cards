// The endpoint Sent posts message, contact and template events to, as a function from a Fetch `Request` to a `Response`, so any host can mount it.
//
//   1. The body is read as bytes, with a size limit, and the signature is checked over those bytes before anything else is read.
//   2. A request that fails the check, in any way, gets the same 401.
//   3. The event is applied in one transaction with the claim of its id, so a retry of Sent's is applied once and a failed write releases the claim.
//   4. An event of another account is kept in a short list and not applied.
//
// It answers 200 for what it applied, already had or chose to ignore, because an error status makes Sent retry and, on a version 1 webhook, can switch
// the webhook off. Only a failure to store an event answers 500, so that Sent delivers it again.

import { HttpError, json, readBytes } from './http.ts';
import { parseEvent } from './events.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { applyEvent } from './ingest.ts';
import { eventKey, verifySignature, webhookHeaders } from './signature.ts';
import type { Store } from './store.ts';
import type { SentEvent } from './events.ts';

const AFTER_APPLIED_MS = 5000;

// Waits for the work, but not longer than `ms`, and swallows what it throws.
async function bounded(work: Promise<unknown>, ms: number): Promise<void> {
  const stop = new AbortController();
  try {
    await Promise.race([work, delay(ms, undefined, { signal: stop.signal }).catch(() => undefined)]);
  } catch {
    // The event is stored. A failure here is the business of the next read.
  } finally {
    stop.abort();
  }
}

export interface WebhookDeps {
  store: Store;
  // The id the events of this app carry as `payload.account_id`.
  accountId: () => Promise<string>;
  // Every secret that may sign a delivery. More than one while a secret is rotated.
  secrets: () => readonly string[];
  now?: () => number;
  // Called after an event was stored, with that event, unless it was a duplicate.
  afterApplied?: (event: SentEvent) => Promise<unknown>;
}

export function createWebhook(deps: WebhookDeps): (request: Request) => Promise<Response> {
  const now = deps.now ?? Date.now;

  return async (request) => {
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405, { allow: 'POST' });
    const secrets = deps.secrets();
    if (secrets.length === 0) return json({ error: 'The webhook secret is not configured.' }, 503);
    let raw: Buffer;
    try {
      raw = await readBytes(request);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      throw error;
    }
    const headers = webhookHeaders(request.headers);
    if (!headers || !verifySignature(raw, headers, secrets, now() / 1000)) return json({ error: 'Invalid signature' }, 401);

    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return json({ ok: true, ignored: 'not json' });
    }
    const at = new Date(now());
    const event = parseEvent(body, at);
    if (!event) return json({ ok: true, ignored: 'not an event this app uses' });

    // The account id names whose event it is. Nothing else in the body does.
    const own = await deps.accountId();
    if (event.accountId !== own) {
      await deps.store.recordUnattributed({
        eventId: eventKey(headers, raw),
        accountId: event.accountId,
        event: event.kind,
        receivedAt: at.toISOString(),
        reason: event.accountId ? 'the event belongs to another account' : 'the event names no account',
        body: raw.toString('utf8').slice(0, 20_000),
      });
      return json({ ok: true, ignored: 'another account' });
    }

    const outcome = await deps.store.atomically(async (ops) => {
      if (!(await ops.claimEvent(eventKey(headers, raw), at.toISOString()))) return 'duplicate' as const;
      return applyEvent(ops, event, at);
    });
    // After the event is stored: what the app wants to do about it, such as reading a price that no charge event carried. It runs for every event that is not a
    // duplicate, also for one that changed nothing because a read had already moved the message there. It never changes the answer, and it is cut off after a
    // few seconds, so that a slow Sent does not make Sent retry an event that is already stored.
    if (outcome !== 'duplicate' && deps.afterApplied) await bounded(deps.afterApplied(event), AFTER_APPLIED_MS);
    return json(outcome === 'duplicate' ? { ok: true, duplicate: true } : { ok: true, [outcome]: true });
  };
}

// The id of the account behind the key, read once from GET /v3/me and kept. A read that fails is not kept, and the webhook answers 500 so Sent retries.
export function createAccountId(read: () => Promise<{ id: string }>, fixed = ''): () => Promise<string> {
  let known = fixed.toLowerCase();
  let pending: Promise<string> | null = null;
  return async () => {
    if (known) return known;
    pending ??= read()
      .then((me) => {
        if (!me.id) throw new Error('Sent did not say which account the API key belongs to.');
        known = me.id.toLowerCase();
        return known;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
}
