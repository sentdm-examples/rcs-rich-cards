// Webhook bodies, read once into a small set of shapes. Field names are the ones of https://docs.sent.dm/start/webhooks/event-types. The envelope
// is `{ field, event, timestamp, payload }`: route on `field` first, because `event` is optional on `templates`.

import { normalizePhone } from './phone.ts';
import { cleanText } from './text.ts';

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

export interface StatusEvent {
  kind: 'status';
  // message.queued, message.routed, message.sent, message.delivered, message.read, message.failed, message.filtered, message.blocked and the others.
  event: string;
  accountId: string | null;
  messageId: string;
  // The recipient, as `payload.outbound_number` names it.
  to: string | null;
  status: string;
  // sms, mms, whatsapp or rcs once routing chose one. `sent` and `auto` mean none was chosen yet.
  channel: string;
  body: string | null;
  reasonCode: string | null;
  reason: string | null;
  at: string;
}

export interface ChargedEvent {
  kind: 'charged';
  accountId: string | null;
  messageId: string;
  chargeId: string;
  // USD, what was taken from the balance: channel cost plus markup, for every segment.
  price: number;
  at: string;
}

export interface ReceivedEvent {
  kind: 'received';
  accountId: string | null;
  messageId: string;
  from: string;
  channel: string;
  text: string;
  receivedAt: string;
}

export interface ConsentEvent {
  kind: 'consent';
  event: 'contact.opt_out' | 'contact.opt_in';
  accountId: string | null;
  phone: string;
  optOut: boolean;
  at: string;
}

export interface TemplateEvent {
  kind: 'template';
  accountId: string | null;
  templateId: string;
  status: string;
  // The leg the decision is about, or null when it applies to the whole template.
  channel: string | null;
  reason: string | null;
}

export type SentEvent = StatusEvent | ChargedEvent | ReceivedEvent | ConsentEvent | TemplateEvent;

const OUTBOUND_STATUS = new Set(['QUEUED', 'ROUTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SCHEDULED', 'CANCELLED', 'FILTERED', 'BLOCKED']);

const account = (payload: Record<string, unknown>): string | null => text(payload.account_id)?.toLowerCase() ?? null;

export function parseEvent(body: unknown, receivedAt: Date): SentEvent | null {
  const envelope = record(body);
  const payload = record(envelope.payload);
  const event = text(envelope.event);
  const stamp = text(envelope.timestamp);
  const at = stamp && !Number.isNaN(Date.parse(stamp)) ? new Date(stamp).toISOString() : receivedAt.toISOString();

  if (envelope.field === 'message') {
    const messageId = text(payload.message_id);
    if (!messageId) return null;
    if (event === 'message.received') {
      const from = normalizePhone(payload.inbound_number);
      const received = text(payload.received_at);
      if (!from) return null;
      return {
        kind: 'received',
        accountId: account(payload),
        messageId,
        from,
        channel: (text(payload.channel) ?? 'sms').toLowerCase(),
        text: cleanText(payload.text),
        receivedAt: received && !Number.isNaN(Date.parse(received)) ? new Date(received).toISOString() : at,
      };
    }
    if (event === 'message.charged') {
      const chargeId = text(payload.charge_id);
      const price = payload.price;
      if (!chargeId || typeof price !== 'number' || !Number.isFinite(price)) return null;
      return { kind: 'charged', accountId: account(payload), messageId, chargeId, price, at };
    }
    const status = text(payload.message_status)?.toUpperCase();
    if (!status || !OUTBOUND_STATUS.has(status) || !event?.startsWith('message.')) return null;
    const updated = text(payload.updated_at);
    return {
      kind: 'status',
      event,
      accountId: account(payload),
      messageId,
      to: normalizePhone(payload.outbound_number),
      status,
      channel: (text(payload.channel) ?? 'auto').toLowerCase(),
      body: typeof payload.body === 'string' ? cleanText(payload.body) : null,
      reasonCode: text(payload.reason_code),
      reason: text(payload.reason),
      at: updated && !Number.isNaN(Date.parse(updated)) ? new Date(updated).toISOString() : at,
    };
  }

  if (envelope.field === 'contact' && (event === 'contact.opt_out' || event === 'contact.opt_in')) {
    const phone = normalizePhone(payload.from);
    if (!phone || typeof payload.opt_out !== 'boolean') return null;
    return { kind: 'consent', event, accountId: account(payload), phone, optOut: payload.opt_out, at };
  }

  if (envelope.field === 'templates') {
    const templateId = text(payload.template_id);
    const status = text(payload.status)?.toUpperCase();
    if (!templateId || !status) return null;
    return { kind: 'template', accountId: account(payload), templateId, status, channel: text(payload.channel)?.toLowerCase() ?? null, reason: text(payload.reason) };
  }
  return null;
}
