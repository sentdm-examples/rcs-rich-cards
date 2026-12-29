// Applies one parsed event to the store. The caller runs it in the same transaction as the claim of the event id, so a failed write releases the
// claim and Sent's retry is applied.

import { resolveActions } from './compose.ts';
import type { ChargedEvent, ConsentEvent, ReceivedEvent, SentEvent, StatusEvent, TemplateEvent } from './events.ts';
import { matchReply as match, isOptInText, isOptOutText, type ReplyMatch } from './replies.ts';
import { advanceStatus, type MessageRecord, type StoreOps } from './store.ts';

const REAL_CHANNELS = new Set(['sms', 'mms', 'whatsapp', 'rcs']);
export const isRealChannel = (channel: string): boolean => REAL_CHANNELS.has(channel);

export type Outcome = 'applied' | 'ignored';

// A message nobody asked this app to send is kept as a stub, so that an event that beats the answer to POST /v3/messages is not lost. The send
// fills the stub in. A stub has an empty `sendId` and is never listed.
export function stubMessage(id: string, to: string, at: string): MessageRecord {
  return { id, sendId: '', to, requestedChannel: null, channel: 'auto', attempts: [], status: 'QUEUED', statusAt: at, body: null, reasonCode: null, reason: null, price: null, charges: [], createdAt: at, updatedAt: at };
}

interface Observation {
  status: string;
  channel: string;
  body: string | null;
  reasonCode: string | null;
  reason: string | null;
  at: string;
}

// The later of two ISO timestamps, which sort as text.
const later = (first: string, second: string): string => [first, second].sort()[1] as string;

// The one place a status moves. Two rules:
//  1. On the same route the status only moves forward (see advanceStatus).
//  2. A report from another real channel that is not older than the stored one is a new attempt: Sent rerouted the message under the same id, for
//     example from RCS to SMS. A failure on the first channel is not the end of the message then, so the new attempt replaces it.
export function observe(message: MessageRecord, seen: Observation): MessageRecord {
  const next = { ...message, attempts: [...message.attempts] };
  const real = isRealChannel(seen.channel);
  const reroute = real && next.channel !== seen.channel && isRealChannel(next.channel) && seen.at >= next.statusAt;
  const firstRoute = real && !isRealChannel(next.channel);
  if (real && !next.attempts.includes(seen.channel)) next.attempts.push(seen.channel);
  if (reroute || firstRoute) {
    next.channel = seen.channel;
    next.status = seen.status;
    next.statusAt = seen.at;
    next.reasonCode = seen.reasonCode;
    next.reason = seen.reason;
    if (seen.body !== null) next.body = seen.body;
  } else if (advanceStatus(next.status, seen.status) && (!real || seen.channel === next.channel || !isRealChannel(next.channel))) {
    next.status = seen.status;
    next.statusAt = seen.at;
    if (seen.reasonCode) next.reasonCode = seen.reasonCode;
    if (seen.reason) next.reason = seen.reason;
    if (seen.body !== null) next.body = seen.body;
  } else if (seen.body !== null && next.body === null && (seen.channel === next.channel || !real)) {
    next.body = seen.body;
  }
  next.updatedAt = later(seen.at, next.updatedAt);
  return next;
}

async function applyStatus(ops: StoreOps, event: StatusEvent): Promise<Outcome> {
  const current = (await ops.getMessage(event.messageId)) ?? stubMessage(event.messageId, event.to ?? '', event.at);
  const next = observe(current, event);
  if (JSON.stringify(next) === JSON.stringify(current) && (await ops.getMessage(event.messageId))) return 'ignored';
  await ops.saveMessage(next);
  return 'applied';
}

// A charge that beats the first status or the answer to the send is kept on a stub, as a status is, and the send fills the stub in.
//
// A price that was read from GET /v3/messages/{id} (see `reconcile`) is the total of every charge so far and carries the marker READ_PRICE in `charges`. The
// first charge event that arrives after such a read replaces that total instead of being added to it, because the total already holds the charge. The next
// events add up as usual, so a message ends at the sum of its charges whichever of the two came first.
export const READ_PRICE = 'price-read-from-sent';

async function applyCharge(ops: StoreOps, event: ChargedEvent): Promise<Outcome> {
  const current = (await ops.getMessage(event.messageId)) ?? stubMessage(event.messageId, '', event.at);
  if (current.charges.includes(event.chargeId)) return 'ignored';
  const base = current.charges.includes(READ_PRICE) ? 0 : (current.price ?? 0);
  await ops.saveMessage({ ...current, charges: [...current.charges.filter((id) => id !== READ_PRICE), event.chargeId], price: Math.round((base + event.price) * 1e6) / 1e6, updatedAt: later(event.at, current.updatedAt) });
  return 'applied';
}

// A reply answers one of the cards recently sent to the number. A tap carries only the text of its chip, with no id of the card, so the newest accepted
// send whose card has an action of that text is the one it answers, and a reply that matches none belongs to the newest send as free text.
const RECENT_SENDS = 10;

async function applyReceived(ops: StoreOps, event: ReceivedEvent, now: Date): Promise<Outcome> {
  const sends = await ops.acceptedSendsTo(event.from, RECENT_SENDS);
  let send = sends[0] ?? null;
  let found: ReplyMatch | null = null;
  for (const candidate of sends) {
    const template = await ops.getTemplate(candidate.templateId);
    const hit = template ? match(event.text, resolveActions(template.definition)) : null;
    if (hit) {
      send = candidate;
      found = hit;
      break;
    }
  }
  const optOut = isOptOutText(event.text);
  const inserted = await ops.insertReply({
    id: event.messageId,
    from: event.from,
    channel: event.channel,
    text: event.text,
    receivedAt: event.receivedAt,
    sendId: send?.id ?? null,
    actionIndex: found?.actionIndex ?? null,
    actionLabel: found?.label ?? null,
    via: found?.via ?? null,
    optOut,
    createdAt: now.toISOString(),
  });
  if (!inserted) return 'ignored';
  if (optOut) await ops.setOptOut({ phone: event.from, optedOut: true, at: event.receivedAt });
  else if (isOptInText(event.text)) await ops.setOptOut({ phone: event.from, optedOut: false, at: event.receivedAt });
  return 'applied';
}

async function applyConsent(ops: StoreOps, event: ConsentEvent): Promise<Outcome> {
  await ops.setOptOut({ phone: event.phone, optedOut: event.optOut, at: event.at });
  return 'applied';
}

// A template event names one leg or the whole template. A leg that is approved joins the list of channels the template can send on, and a leg that
// is not approved leaves it. What Sent said about a decision that was not an approval is kept, by leg or for the whole template, so the console can
// show it. A template with no approved leg left takes the status of the decision that removed the last one, and an approval of a leg or of the
// whole template clears what was said about it.
const DECLINED = ['REJECTED', 'PAUSED', 'DISABLED', 'REVOKED', 'DELETED', 'PENDING_DELETION'];
// These name a change of the template, not a state it is in: the status of the template stays what it was.
const NOTICES = ['QUALITY_UPDATED', 'CATEGORY_UPDATED'];

async function applyTemplate(ops: StoreOps, event: TemplateEvent, now: Date): Promise<Outcome> {
  if (NOTICES.includes(event.status)) return 'ignored';
  const current = await ops.getTemplateBySentId(event.templateId);
  if (!current) return 'ignored';
  const channels = new Set(current.channels);
  const declined = { ...current.declined };
  const scope = event.channel ?? 'template';
  let status = current.status;
  if (event.status === 'APPROVED') {
    if (event.channel) channels.add(event.channel);
    delete declined[scope];
    status = 'APPROVED';
  } else if (DECLINED.includes(event.status)) {
    if (event.channel) channels.delete(event.channel);
    declined[scope] = { status: event.status, reason: event.reason };
    if (event.channel === null || (current.channels.length > 0 && channels.size === 0)) status = event.status;
  } else if (event.channel === null) {
    status = event.status;
  }
  await ops.saveTemplate({ ...current, status, channels: [...channels], declined, updatedAt: now.toISOString() });
  return 'applied';
}

export function applyEvent(ops: StoreOps, event: SentEvent, now: Date): Promise<Outcome> {
  switch (event.kind) {
    case 'status':
      return applyStatus(ops, event);
    case 'charged':
      return applyCharge(ops, event);
    case 'received':
      return applyReceived(ops, event, now);
    case 'consent':
      return applyConsent(ops, event);
    case 'template':
      return applyTemplate(ops, event, now);
  }
}
