// Publishing a definition as a Sent template, and sending it with an idempotency key that survives retries.
//
// The rules for a billable send come from https://docs.sent.dm/start/guides/message-best-practices#make-critical-sends-idempotent and from the
// send endpoint page:
//   - one key and the serialized request are stored per logical send BEFORE the first attempt, and both are reused on every retry;
//   - the SDK retries nothing: this module owns the retries;
//   - only a 429 with an integer Retry-After of 1 to 300 seconds is retried, after the full delay, at most three attempts in all;
//   - a timeout, a lost connection, a 409 or a 5xx leaves the outcome unknown: the send is kept as `uncertain` and only the person retries it,
//     with the same key and the same bytes.

import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { buildSendRequest, type ChannelMode, compose, type SendRequest, toTemplatePayload, valuesFor } from './compose.ts';
import { ApiError, SentApiError } from './errors.ts';
import { observe, READ_PRICE, stubMessage } from './ingest.ts';
import { LIMITS } from './limits.ts';
import type { Issue, RichMessage } from './model.ts';
import { normalizePhone } from './phone.ts';
import type { SentEvent } from './events.ts';
import type { MessageView, Sent, TemplateView } from './sent.ts';
import { isSendable, isSendingStopped, type MessageRecord, type SendRecord, type Store, type TemplateRecord } from './store.ts';
import { hasErrors, validate } from './validate.ts';

export class ValidationFailed extends ApiError {
  constructor(readonly issues: Issue[]) {
    super(400, `The definition has ${issues.filter((issue) => issue.severity === 'error').length} error(s). Fix them before it goes to Sent.`, { code: 'invalid_definition' });
  }
}

export interface SenderDeps {
  sent: Sent;
  store: Store;
  // Sandbox mode: Sent validates the request and delivers nothing.
  sandbox?: boolean;
  now?: () => number;
  newId?: () => string;
  sleep?: (milliseconds: number) => Promise<void>;
  // The longest Retry-After this process waits for inside one call. A longer one is left to the person, who is told how long to wait.
  maxWaitSeconds?: number;
  maxAttempts?: number;
}

export interface SendInput {
  // One per logical send. Sending twice with the same id is one send.
  requestId: string;
  templateId: string;
  to: string;
  mode: ChannelMode;
  values?: Record<string, string>;
}

export interface Sender {
  publish(definition: RichMessage): Promise<TemplateRecord>;
  refreshTemplate(id: string): Promise<TemplateRecord>;
  send(input: SendInput): Promise<SendRecord>;
  retry(sendId: string): Promise<SendRecord>;
  // Reads GET /v3/messages/{id} and applies it, for a message whose webhooks were missed or arrived out of order.
  reconcile(messageId: string): Promise<MessageRecord>;
}

const MODES: readonly ChannelMode[] = ['auto', 'rcs', 'sms'];
const isoAt = (ms: number) => new Date(ms).toISOString();

// What Sent refuses in a variable value: a line break, a tab, or more than four spaces in a row (VALIDATION_008).
const badValue = (value: string): boolean => /[\r\n\t]/.test(value) || / {5,}/.test(value);

export function createSender(deps: SenderDeps): Sender {
  const { sent, store } = deps;
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  const sleep = deps.sleep ?? ((ms: number) => delay(ms));
  const sandbox = deps.sandbox === true;
  const maxWait = deps.maxWaitSeconds ?? 20;
  const maxAttempts = deps.maxAttempts ?? 3;
  const inflight = new Map<string, Promise<SendRecord>>();

  async function templateOf(id: string): Promise<TemplateRecord> {
    const found = await store.getTemplate(id);
    if (!found) throw new ApiError(404, 'That template does not exist.', { code: 'template_not_found' });
    return found;
  }

  async function publish(definition: RichMessage): Promise<TemplateRecord> {
    const issues = validate(definition);
    if (hasErrors(issues)) throw new ValidationFailed(issues);
    const payload = toTemplatePayload(definition, { submitForReview: !sandbox });
    // The same definition makes the same key, so pressing the button twice creates one template: Sent replays a stored answer for 24 hours.
    const idempotencyKey = `tpl-${createHash('sha256').update(JSON.stringify([payload, sandbox])).digest('hex').slice(0, 48)}`;
    let view: TemplateView;
    try {
      view = await sent.createTemplate(payload, { idempotencyKey, sandbox });
    } catch (error) {
      if (error instanceof SentApiError) throw new ApiError(error.status === 400 || error.status === 422 ? 400 : 502, `Sent refused the template: ${error.message}`, { code: error.code ?? 'sent_error', fix: error.fix() ?? undefined } as { code: string; fix?: string });
      throw error;
    }
    // The same definition makes the same key, and Sent answers with the template it already made. The record that holds it is the one that its events
    // update, so a second record for the same template would stay in review for good.
    const known = view.id ? await store.getTemplateBySentId(view.id) : null;
    if (known && known.simulated === sandbox && JSON.stringify(known.payload) === JSON.stringify(payload)) return known;
    const stamp = isoAt(now());
    const record: TemplateRecord = {
      id: newId(),
      definition,
      payload,
      sentId: view.id || null,
      status: view.status,
      channels: view.channels,
      ...(view.declined && Object.keys(view.declined).length > 0 && { declined: view.declined }),
      simulated: sandbox,
      createdAt: stamp,
      updatedAt: stamp,
    };
    await store.saveTemplate(record);
    return record;
  }

  async function refreshTemplate(id: string): Promise<TemplateRecord> {
    const record = await templateOf(id);
    if (!record.sentId || record.simulated) return record;
    try {
      const view = await sent.getTemplate(record.sentId);
      // What Sent says now decides: a leg it lists as approved, or a whole template status it no longer reports, is no longer declined.
      const kept = Object.fromEntries(Object.entries(record.declined ?? {}).filter(([scope, entry]) => (scope === 'template' ? entry.status === view.status : !view.channels.includes(scope))));
      // When Sent reports the review of each channel, it also says which channels it declined, so those replace what the events had told.
      const declined = view.declined ? { ...Object.fromEntries(Object.entries(kept).filter(([scope]) => scope === 'template')), ...view.declined } : kept;
      const next = { ...record, status: view.status, channels: view.channels, declined, updatedAt: isoAt(now()) };
      await store.saveTemplate(next);
      return next;
    } catch (error) {
      if (error instanceof SentApiError) throw new ApiError(502, `Sent could not read the template: ${error.message}`, { code: error.code ?? 'sent_error' });
      throw error;
    }
  }

  // Stores the messages of an accepted send. An event that arrived before the answer left a stub, which the send fills in.
  async function recordAccepted(send: SendRecord, recipients: { messageId: string; to: string; channel: string | null; body: string | null }[]): Promise<void> {
    await store.atomically(async (ops) => {
      for (const recipient of recipients) {
        const stamp = isoAt(now());
        const existing = (await ops.getMessage(recipient.messageId)) ?? stubMessage(recipient.messageId, recipient.to, stamp);
        const channel = recipient.channel === null ? 'auto' : recipient.channel;
        await ops.saveMessage({
          ...existing,
          sendId: send.id,
          to: recipient.to || send.to,
          requestedChannel: recipient.channel,
          channel: existing.attempts.length > 0 ? existing.channel : channel,
          status: send.simulated ? 'SIMULATED' : existing.status,
          body: existing.body ?? recipient.body,
          createdAt: existing.sendId === '' ? existing.createdAt : stamp,
        });
      }
    });
  }

  async function attempt(first: SendRecord): Promise<SendRecord> {
    let send = first;
    const request = JSON.parse(send.requestJson) as SendRequest;
    for (let tries = 0; tries < maxAttempts; tries += 1) {
      send = { ...send, attempts: send.attempts + 1, updatedAt: isoAt(now()) };
      await store.saveSend(send);
      try {
        const answer = await sent.send(request, send.idempotencyKey);
        send = { ...send, state: 'accepted', retryable: false, errorCode: null, error: null, updatedAt: isoAt(now()) };
        await recordAccepted(send, answer.recipients);
        await store.saveSend(send);
        return send;
      } catch (error) {
        const failure = error instanceof SentApiError ? error : new SentApiError(0, error instanceof Error ? error.message : String(error), { uncertain: true });
        const wait = failure.details.retryAfterSeconds;
        if (failure.status === 429 && wait !== undefined && wait <= maxWait && tries + 1 < maxAttempts) {
          await sleep(wait * 1000);
          continue;
        }
        const rateLimited = failure.status === 429;
        send = {
          ...send,
          state: failure.uncertain ? 'uncertain' : 'rejected',
          retryable: failure.uncertain || rateLimited,
          errorCode: failure.code ?? null,
          error: rateLimited ? `Sent is rate limiting requests${wait ? `. Try again in ${wait} seconds` : ''}.` : failure.message,
          updatedAt: isoAt(now()),
        };
        await store.saveSend(send);
        return send;
      }
    }
    return send;
  }

  const once = (id: string, work: () => Promise<SendRecord>): Promise<SendRecord> => {
    const running = inflight.get(id);
    if (running) return running;
    const started = work().finally(() => inflight.delete(id));
    inflight.set(id, started);
    return started;
  };

  return {
    publish,
    refreshTemplate,

    async send(input) {
      if (!MODES.includes(input.mode)) throw new ApiError(400, 'The channel mode must be auto, rcs or sms.', { code: 'invalid_mode' });
      if (input.requestId.length < 8 || input.requestId.length > LIMITS.idempotencyKeyMax) throw new ApiError(400, 'requestId must be 8 to 255 characters.', { code: 'invalid_request_id' });
      const to = normalizePhone(input.to);
      if (!to) throw new ApiError(400, 'Enter the number in international format, such as +12125550142.', { code: 'invalid_phone' });
      const template = await templateOf(input.templateId);
      if (!isSendable(template)) {
        const stopped = isSendingStopped(template.status);
        throw new ApiError(409, stopped ? `The template is ${template.status.toLowerCase().replace(/_/g, ' ')}, and Sent does not send it.` : `The template is ${template.status}. A send waits for its approval.`, {
          code: 'BUSINESS_005',
          fix: stopped ? 'Check its status again, or make a new template.' : 'Refresh its status, or wait for the review.',
        });
      }
      const values = valuesFor(template.definition, input.values);
      for (const name of compose(template.definition).variables) {
        const value = values[name] ?? '';
        if (value.trim() === '') throw new ApiError(400, `Give a value for ${name}.`, { code: 'VALIDATION_008' });
        if (badValue(value)) throw new ApiError(400, `${name} cannot hold a line break, a tab or more than four spaces in a row.`, { code: 'VALIDATION_008' });
      }
      const optOut = await store.getOptOut(to);
      if (optOut?.optedOut) throw new ApiError(409, 'That number opted out. Sent would filter the message, so it was not sent.', { code: 'BUSINESS_004', fix: 'The number can opt back in by sending START.' });

      const parameters = Object.fromEntries(compose(template.definition).variables.map((name) => [name, values[name] ?? '']));
      const request = buildSendRequest({ to, templateId: template.sentId ?? '', parameters, mode: input.mode, sandbox });
      const stamp = isoAt(now());
      const fresh: SendRecord = {
        id: newId(),
        requestId: input.requestId,
        templateId: template.id,
        to,
        mode: input.mode,
        values,
        idempotencyKey: newId(),
        requestJson: JSON.stringify(request),
        state: 'prepared',
        attempts: 0,
        retryable: false,
        errorCode: null,
        error: null,
        simulated: sandbox,
        createdAt: stamp,
        updatedAt: stamp,
      };
      const { send, created } = await store.insertSend(fresh);
      // A requestId names one logical send. Reusing it for another recipient, channel or text must not hand back the first send as if the new one was made.
      if (!created && send.requestJson !== fresh.requestJson) throw new ApiError(409, 'That requestId was already used for a different send. Use a new requestId for a new send.', { code: 'request_id_reused' });
      if (send.state === 'accepted' || (send.state === 'rejected' && !send.retryable)) return send;
      return once(send.id, () => attempt(send));
    },

    async retry(sendId) {
      const send = await store.getSend(sendId);
      if (!send) throw new ApiError(404, 'That send does not exist.', { code: 'send_not_found' });
      if (send.state === 'accepted') return send;
      if (send.state === 'rejected' && !send.retryable) throw new ApiError(409, 'Sent refused this request, and sending it again would be refused again. Make a new send.', { code: 'not_retryable' });
      // The same key and the same bytes: if the first attempt got through, Sent answers with the message it already took.
      return once(send.id, () => attempt(send));
    },

    async reconcile(messageId) {
      const message = await store.getMessage(messageId);
      if (!message || message.sendId === '') throw new ApiError(404, 'That message does not exist.', { code: 'message_not_found' });
      let read: MessageView;
      try {
        read = await sent.getMessage(messageId);
      } catch (error) {
        if (error instanceof SentApiError) throw new ApiError(502, `Sent could not read the message: ${error.message}`, { code: error.code ?? 'sent_error' });
        throw error;
      }
      // Read again inside the transaction: a webhook may have changed the message while Sent was answering.
      return store.atomically(async (ops) => {
        const current = (await ops.getMessage(messageId)) ?? message;
        const next = observe(current, { status: read.status, channel: read.channel, body: read.body, reasonCode: read.reasonCode, reason: read.reason, at: isoAt(now()) });
        // The total Sent holds for the message: the charge and the active contact price. It is set and never added, so reading again changes nothing, and it
        // is kept only while no charge event has set the price (see READ_PRICE). A total of zero is not a price: Sent may bill a moment after the delivery.
        const total = read.price === null ? 0 : Math.round((read.price + (read.activeContactPrice ?? 0)) * 1e6) / 1e6;
        const open = current.charges.every((id) => id === READ_PRICE);
        const priced = total > 0 && open ? { ...next, price: total, charges: [READ_PRICE] } : next;
        await ops.saveMessage(priced);
        return priced;
      });
    },
  };
}

// The statuses after which Sent holds a price: it charges at the delivery, or at a failure that the carrier reported.
const PRICED_STATUSES = ['SENT', 'DELIVERED', 'READ', 'FAILED'];

// For `createWebhook({ afterApplied })`. A webhook that does not subscribe to `message.charged` (it is opt in) never carries a price, so after a status event of an
// accepted message that has none, the price is read from GET /v3/messages/{id}. A stub with no send yet is left to the read that follows the send.
export function readMissingPrice(store: Store, sender: Pick<Sender, 'reconcile'>): (event: SentEvent) => Promise<void> {
  return async (event) => {
    if (event.kind !== 'status' || !PRICED_STATUSES.includes(event.status)) return;
    const message = await store.getMessage(event.messageId);
    if (message && message.sendId !== '' && message.price === null) await sender.reconcile(event.messageId);
  };
}
